'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createChainClient } = require('../src/chain');
const { configFromEnv, displayAmount } = require('../src/config');

test('chain client falls back to the next endpoint and builds the sender query', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url.startsWith('http://one')) throw new Error('offline');
    if (url.includes('blocks/latest')) return { ok: true, status: 200, json: async () => ({ block: { header: { height: '1234' } } }) };
    return { ok: true, status: 200, json: async () => ({ tx_responses: [{ txhash: 'X' }] }) };
  };
  const c = createChainClient({ endpoints: ['http://one/', 'http://two'], fetchImpl });
  assert.equal(await c.latestHeight(), 1234);
  const txs = await c.searchSenderTxs('core1placeholder', 1232);
  assert.equal(txs[0].txhash, 'X');
  const q = decodeURIComponent(calls.find((u) => u.includes('/cosmos/tx/v1beta1/txs') && u.startsWith('http://two')));
  assert.ok(q.includes("message.sender='core1placeholder'"));
  assert.ok(q.includes('tx.height>=1232'));
  assert.ok(q.includes('tx.height<=300232'));
});

test('chain client throws when every endpoint fails', async () => {
  const c = createChainClient({ endpoints: ['http://a', 'http://b'], fetchImpl: async () => ({ ok: false, status: 502, json: async () => ({}) }) });
  await assert.rejects(c.latestHeight());
});

test('config from env', () => {
  const c = configFromEnv({ POM_REST_ENDPOINTS: 'http://a, http://b', POM_CODE_PREFIX: 'xyz', POM_CODE_TTL_SECONDS: '300', POM_ACCEPT_REWARD_CLAIM: 'false' });
  assert.deepEqual(c.restEndpoints, ['http://a', 'http://b']);
  assert.equal(c.codePrefix, 'XYZ');
  assert.equal(c.codeTtlMs, 300000);
  assert.equal(c.acceptRewardClaim, false);
  assert.equal(c.minCodeLength, 9);
  assert.throws(() => configFromEnv({ POM_CODE_PREFIX: 'A_B' }));
});

test('default code lifetime is 5 minutes', () => {
  const c = configFromEnv({});
  assert.equal(c.codeTtlMs, 5 * 60 * 1000);
  assert.equal(c.lateCheckMs, 60 * 60 * 1000);
});

test('display amount', () => {
  assert.equal(displayAmount('1', 6), '0.000001');
  assert.equal(displayAmount('1500000', 6), '1.5');
  assert.equal(displayAmount('2000000', 6), '2');
});

test('chain client refuses non http endpoints', () => {
  const { createChainClient } = require('../src/chain');
  assert.throws(() => createChainClient({ endpoints: ['file:///etc/passwd'] }));
  assert.throws(() => createChainClient({ endpoints: ['javascript:alert(1)'] }));
  assert.throws(() => createChainClient({ endpoints: ['not a url'] }));
});
