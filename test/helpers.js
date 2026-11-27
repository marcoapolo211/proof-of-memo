'use strict';
const { encodeAddress } = require('../src/address');

// Placeholder test addresses built from fixed bytes. Not real wallets.
const ADDR_A = encodeAddress('core', new Uint8Array(20).fill(1));
const ADDR_B = encodeAddress('core', new Uint8Array(20).fill(2));

function clock(start = Date.parse('2026-01-01T00:00:00Z')) {
  let t = start;
  const now = () => t;
  now.advance = (ms) => { t += ms; };
  return now;
}

/** Mock chain: a list of tx responses filtered by sender and height, like the REST query. */
function mockChain({ height = 1000 } = {}) {
  const txs = [];
  let h = height;
  let fail = false;
  return {
    txs,
    setHeight(x) { h = x; },
    setFail(x) { fail = x; },
    async latestHeight() { if (fail) throw new Error('down'); return h; },
    async searchSenderTxs(address, fromHeight) {
      if (fail) throw new Error('down');
      return txs.filter((t) => t._sender === address && t.height >= fromHeight).slice().reverse();
    },
    add(tx) { txs.push(tx); return tx; },
  };
}

let seq = 0;
function selfSend({ address, memo, at, height = 1001, code = 0, to = address, amount = '1' }) {
  seq += 1;
  return {
    _sender: address,
    txhash: 'HASH' + String(seq).padStart(6, '0'),
    code, height, timestamp: new Date(at).toISOString(),
    tx: { body: { memo, messages: [{ '@type': '/cosmos.bank.v1beta1.MsgSend', from_address: address, to_address: to, amount: [{ denom: 'ucore', amount }] }] } },
  };
}
function rewardClaim({ address, memo, at, height = 1001 }) {
  seq += 1;
  return {
    _sender: address,
    txhash: 'HASH' + String(seq).padStart(6, '0'),
    code: 0, height, timestamp: new Date(at).toISOString(),
    tx: { body: { memo, messages: [{ '@type': '/cosmos.distribution.v1beta1.MsgWithdrawDelegatorReward', delegator_address: address, validator_address: 'placeholder' }] } },
  };
}

module.exports = { ADDR_A, ADDR_B, clock, mockChain, selfSend, rewardClaim };
