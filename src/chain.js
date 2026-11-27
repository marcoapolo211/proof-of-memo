'use strict';

/**
 * Minimal Cosmos SDK REST (LCD) client with endpoint fallback and a small time based cache.
 * Only two reads are needed: the latest block height, and transactions by sender.
 */
function assertEndpoint(raw) {
  let u;
  try { u = new URL(String(raw)); } catch { throw new Error('createChainClient: REST endpoints must be valid http or https URLs'); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('createChainClient: REST endpoints must be http or https');
  return String(raw).replace(/\/+$/, '');
}

function createChainClient({ endpoints, fetchImpl = globalThis.fetch, timeoutMs = 9000, userAgent = 'proof-of-memo/0.1' } = {}) {
  if (!Array.isArray(endpoints) || endpoints.length === 0) throw new Error('createChainClient: at least one REST endpoint is required');
  const bases = endpoints.map(assertEndpoint);
  const cache = new Map();

  async function get(pathQs, ttlMs) {
    const hit = cache.get(pathQs);
    if (hit && Date.now() - hit.t < ttlMs) return hit.v;
    let lastErr;
    for (const base of bases) {
      try {
        const r = await fetchImpl(base + pathQs, {
          headers: { accept: 'application/json', 'user-agent': userAgent },
          signal: AbortSignal.timeout(timeoutMs),
        });
        const j = await r.json().catch(() => null);
        if (!r.ok || !j) { lastErr = new Error(`REST ${r.status}`); continue; }
        cache.set(pathQs, { t: Date.now(), v: j });
        if (cache.size > 2000) cache.delete(cache.keys().next().value);
        return j;
      } catch (e) { lastErr = e; }
    }
    throw lastErr || new Error('No REST endpoint reachable');
  }

  async function latestHeight() {
    const j = await get('/cosmos/base/tendermint/v1beta1/blocks/latest', 3000);
    return Number(j.block.header.height);
  }

  /**
   * Transactions signed by the address from fromHeight on, newest first.
   * Some public gateways require a bounded height range, so the query caps it at 299000 blocks,
   * far more than any code window.
   */
  async function searchSenderTxs(address, fromHeight, limit = 50) {
    const q = `message.sender='${address}' AND tx.height>=${fromHeight} AND tx.height<=${fromHeight + 299000}`;
    const j = await get(`/cosmos/tx/v1beta1/txs?query=${encodeURIComponent(q)}&order_by=ORDER_BY_DESC&pagination.limit=${limit}`, 4000);
    return j.tx_responses || [];
  }

  return { latestHeight, searchSenderTxs };
}

module.exports = { createChainClient };
