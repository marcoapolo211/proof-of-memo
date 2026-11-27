'use strict';
const crypto = require('crypto');
const { normalizeAddress } = require('./address');
const { newCode } = require('./codes');
const { findProof } = require('./match');
const { MemoryStore } = require('./store');
const { createRateLimiter, ipBucket } = require('./ratelimit');
const { normalizeConfig, displayAmount } = require('./config');

const iso = (ms) => new Date(ms).toISOString();

/**
 * Proof of Memo verifier.
 * options.config  partial config (see config.js)
 * options.chain   { latestHeight(), searchSenderTxs(address, fromHeight) }
 * options.store   store object, defaults to MemoryStore
 * options.now     clock function, injectable for tests
 * options.onEvent optional callback(type, fields) for logging
 *
 * Every method returns a plain object. Errors carry { error, httpStatus, message }.
 */
function createVerifier({ config, chain, store = new MemoryStore(), now = () => Date.now(), onEvent = () => {}, codeGenerator } = {}) {
  if (!chain) throw new Error('createVerifier: chain client is required');
  const cfg = normalizeConfig(config);
  const limiter = createRateLimiter({ now });
  const inflight = new Map();
  const makeCode = codeGenerator || (() => newCode(cfg.codePrefix, cfg.codeLength));
  const amount = { denom: cfg.denom, base: String(cfg.proofAmount), display: `${displayAmount(cfg.proofAmount, cfg.denomDecimals)} ${cfg.denomDisplay}` };

  const fail = (httpStatus, error, message, extra = {}) => ({ error, httpStatus, message, ...extra });

  function verificationOut(address, v) {
    return { address, verifiedAt: iso(v.verifiedAt), txhash: v.txhash, height: v.height, method: v.kind, expiresAt: v.expiresAt ? iso(v.expiresAt) : null };
  }

  async function getVerification(address) {
    const a = normalizeAddress(address, cfg.addressPrefix);
    if (!a) return null;
    const v = await store.getVerified(a);
    if (!v) return null;
    if (v.expiresAt && now() >= v.expiresAt) return null;
    return verificationOut(a, v);
  }

  /** Issue a one time code for an address. */
  async function start({ address, ip = '?' } = {}) {
    const a = normalizeAddress(address, cfg.addressPrefix);
    if (!a) return fail(400, 'invalid_address', `That is not a valid ${cfg.addressPrefix}1 address.`);
    // Per visitor only (IPv6 grouped by /64), so nobody can lock out someone else's wallet.
    let wait = limiter.hit('ip:' + ipBucket(ip), cfg.limits.startPerIp, cfg.limits.startWindowMs);
    if (!wait && cfg.limits.startGlobal) wait = limiter.hit('global:start', cfg.limits.startGlobal, cfg.limits.startWindowMs);
    if (wait) return fail(429, 'rate_limited', 'Too many codes requested. Try again shortly.', { retryAfter: wait });

    let issueHeight;
    try { issueHeight = await chain.latestHeight(); }
    catch (e) { onEvent('chain_error', { where: 'start', message: String(e && e.message || e) }); return fail(503, 'chain_unreachable', 'The chain cannot be reached right now. Try again in a minute.'); }

    // A new request never cancels a code already out for this address: each code stays valid on its own (single use, own expiry).

    const t = now();
    const p = { id: crypto.randomBytes(16).toString('base64url'), address: a, code: makeCode(), issuedAt: t, expiresAt: t + cfg.codeTtlMs, issueHeight, used: false, retired: false };
    await store.putPending(p);
    onEvent('code_issued', { address: a, height: issueHeight });
    return {
      id: p.id, address: a, code: p.code, memo: p.code,
      issuedAt: iso(p.issuedAt), expiresAt: iso(p.expiresAt), ttlSeconds: Math.round(cfg.codeTtlMs / 1000),
      lateCheckUntil: iso(p.expiresAt + cfg.lateCheckMs),
      amount, sendTo: a,
      alreadyVerified: await getVerification(a),
    };
  }

  /** Check a pending code against the chain. */
  async function status({ id, ip = '?' } = {}) {
    const wait = limiter.hit('st:' + ipBucket(ip), cfg.limits.statusPerIp, cfg.limits.statusWindowMs);
    if (wait) return fail(429, 'rate_limited', 'Too many checks. Slow down.', { retryAfter: wait });
    const p = id ? await store.getPending(String(id)) : null;
    if (!p) return fail(404, 'unknown_code', 'That code is not active. Request a new one.');

    if (p.used) {
      const v = await store.getVerified(p.address);
      if (v && v.txhash === p.usedTx) return { state: 'verified', verification: verificationOut(p.address, v) };
      return fail(410, 'used', 'That code was already used.');
    }
    if (p.retired) return fail(410, 'replaced', 'A newer code was issued for this address, or this one was cancelled.');
    const t = now();
    if (t > p.expiresAt + cfg.lateCheckMs) return fail(410, 'expired', 'This code expired. Request a new one.', { state: 'expired' });
    const late = t > p.expiresAt;

    // Coalesce concurrent checks for the same code into one chain query.
    let job = inflight.get(p.id);
    if (!job) {
      job = chain.searchSenderTxs(p.address, p.issueHeight - 2).finally(() => inflight.delete(p.id));
      inflight.set(p.id, job);
    }
    let txs;
    try { txs = await job; }
    catch (e) {
      onEvent('chain_error', { where: 'status', message: String(e && e.message || e) });
      return { state: 'waiting', chain: 'retrying', late, expiresAt: iso(p.expiresAt), nextPollMs: cfg.pollIntervalMs };
    }

    const used = new Set();
    for (const tx of txs) if (tx && tx.txhash && await store.isUsedTx(tx.txhash)) used.add(tx.txhash);
    const proof = findProof(txs, p, {
      now: t, lateCheckMs: cfg.lateCheckMs, clockSkewMs: cfg.clockSkewMs,
      acceptRewardClaim: cfg.acceptRewardClaim, minCodeLength: cfg.minCodeLength,
      isUsedTx: (h) => used.has(h),
    });
    if (!proof) return { state: 'waiting', late, expiresAt: iso(p.expiresAt), lateCheckUntil: iso(p.expiresAt + cfg.lateCheckMs), nextPollMs: cfg.pollIntervalMs };

    // Single use: burn the code and the transaction hash before recording the result.
    const fresh = await store.getPending(p.id);
    if (!fresh || fresh.used || (await store.isUsedTx(proof.txhash))) return fail(410, 'used', 'That code was already used.');
    await store.updatePending(p.id, { used: true, usedTx: proof.txhash });
    await store.markUsedTx(proof.txhash, t);
    const v = { verifiedAt: t, txhash: proof.txhash, height: proof.height, kind: proof.kind, expiresAt: cfg.verifiedTtlMs ? t + cfg.verifiedTtlMs : 0 };
    await store.setVerified(p.address, v);
    onEvent('verified', { address: p.address, txhash: proof.txhash, height: proof.height, kind: proof.kind, late });
    return { state: 'verified', verification: verificationOut(p.address, v) };
  }

  /** Retire a pending code. */
  async function cancel({ id } = {}) {
    const p = id ? await store.getPending(String(id)) : null;
    if (!p) return fail(404, 'unknown_code', 'That code is not active.');
    if (!p.used && !p.retired) await store.updatePending(p.id, { retired: true });
    return { ok: true, state: 'cancelled' };
  }

  /** Housekeeping: drop stale pending codes and old used hashes. Call every few minutes. */
  async function sweep() {
    const t = now();
    for (const p of await store.allPending()) if (t > p.expiresAt + cfg.lateCheckMs + 60 * 60 * 1000) await store.deletePending(p.id);
    await store.pruneUsedTx(t - cfg.usedTxRetentionMs);
    limiter.prune();
  }

  return { start, status, cancel, getVerification, sweep, config: cfg };
}

module.exports = { createVerifier };
