'use strict';
const { memoHasCode } = require('./codes');

const T_SEND = '/cosmos.bank.v1beta1.MsgSend';
const T_WITHDRAW = '/cosmos.distribution.v1beta1.MsgWithdrawDelegatorReward';

/**
 * Which accepted proof message, if any, this transaction contains for the address.
 * Self send: MsgSend from the address to the same address.
 * Reward claim (optional): MsgWithdrawDelegatorReward by the address.
 */
function proofKind(txResponse, address, { acceptRewardClaim = true } = {}) {
  const msgs = (((txResponse || {}).tx || {}).body || {}).messages || [];
  let kind = null;
  for (const m of msgs) {
    const t = m['@type'];
    if (t === T_SEND && m.from_address === address && m.to_address === address) kind = kind || 'self_send';
    else if (acceptRewardClaim && t === T_WITHDRAW && m.delegator_address === address) kind = kind || 'reward_claim';
  }
  return kind;
}

/**
 * Find the transaction that proves ownership for a pending code.
 * pending: { address, code, issuedAt, expiresAt, issueHeight, used }
 * Rules: result code 0; memo contains the code; block time between issuedAt minus clockSkewMs and expiresAt;
 * height at or after issueHeight minus 2; an accepted message for the address; hash not already used.
 * A transaction sent after expiry never matches. The caller may keep searching for lateCheckMs after expiry
 * to catch a transaction that was sent in time but indexed late.
 */
function findProof(txResponses, pending, opts = {}) {
  const {
    now = Date.now(),
    lateCheckMs = 60 * 60 * 1000,
    clockSkewMs = 15 * 1000,
    acceptRewardClaim = true,
    minCodeLength = 9,
    isUsedTx = () => false,
  } = opts;
  if (!pending || pending.used) return null;
  if (now > pending.expiresAt + lateCheckMs) return null;
  for (const t of txResponses || []) {
    if (!t || Number(t.code) !== 0) continue;
    if (isUsedTx(t.txhash)) continue;
    const memo = (((t.tx || {}).body) || {}).memo || '';
    if (!memoHasCode(memo, pending.code, minCodeLength)) continue;
    const ts = Date.parse(t.timestamp);
    if (!Number.isFinite(ts)) continue;
    if (ts < pending.issuedAt - clockSkewMs || ts > pending.expiresAt) continue;
    if (pending.issueHeight && Number(t.height) < pending.issueHeight - 2) continue;
    const kind = proofKind(t, pending.address, { acceptRewardClaim });
    if (!kind) continue;
    return { txhash: t.txhash, height: Number(t.height), timestamp: t.timestamp, kind };
  }
  return null;
}

module.exports = { T_SEND, T_WITHDRAW, proofKind, findProof };
