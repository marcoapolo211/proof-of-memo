'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createVerifier } = require('../src/verifier');
const { ADDR_A, ADDR_B, clock, mockChain, selfSend, rewardClaim } = require('./helpers');

const MIN = 60 * 1000;
function setup(config = {}) {
  const now = clock();
  const chain = mockChain();
  const v = createVerifier({ config: { restEndpoints: ['http://unused'], ...config }, chain, now });
  return { now, chain, v };
}

test('start issues a code with the configured amount and 5 minute expiry', async () => {
  const { v, now } = setup();
  const r = await v.start({ address: ADDR_A, ip: 'ip1' });
  assert.match(r.code, /^CCD[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/);
  assert.equal(r.memo, r.code);
  assert.equal(r.sendTo, ADDR_A);
  assert.equal(r.ttlSeconds, 300);
  assert.equal(Date.parse(r.expiresAt) - now(), 5 * MIN);
  assert.deepEqual(r.amount, { denom: 'ucore', base: '1', display: '0.000001 TX' });
});

test('invalid address is rejected', async () => {
  const { v } = setup();
  const r = await v.start({ address: 'core1notvalid', ip: 'ip1' });
  assert.equal(r.error, 'invalid_address');
  assert.equal(r.httpStatus, 400);
});

test('self send with the code verifies the address', async () => {
  const { v, chain, now } = setup();
  const r = await v.start({ address: ADDR_A });
  assert.equal((await v.status({ id: r.id })).state, 'waiting');
  now.advance(2 * MIN);
  chain.add(selfSend({ address: ADDR_A, memo: r.code, at: now() }));
  const s = await v.status({ id: r.id });
  assert.equal(s.state, 'verified');
  assert.equal(s.verification.method, 'self_send');
  assert.ok(await v.getVerification(ADDR_A));
});

test('reward claim counts, and can be switched off', async () => {
  {
    const { v, chain, now } = setup();
    const r = await v.start({ address: ADDR_A });
    chain.add(rewardClaim({ address: ADDR_A, memo: r.code, at: now() + 1000 }));
    assert.equal((await v.status({ id: r.id })).verification.method, 'reward_claim');
  }
  {
    const { v, chain, now } = setup({ acceptRewardClaim: false });
    const r = await v.start({ address: ADDR_A });
    chain.add(rewardClaim({ address: ADDR_A, memo: r.code, at: now() + 1000 }));
    assert.equal((await v.status({ id: r.id })).state, 'waiting');
  }
});

test('sending to another address, a failed tx, or a wrong memo does not verify', async () => {
  const { v, chain, now } = setup();
  const r = await v.start({ address: ADDR_A });
  chain.add(selfSend({ address: ADDR_A, memo: r.code, at: now() + 1000, to: ADDR_B }));
  chain.add(selfSend({ address: ADDR_A, memo: r.code, at: now() + 1000, code: 5 }));
  chain.add(selfSend({ address: ADDR_A, memo: 'CCD222222', at: now() + 1000 }));
  assert.equal((await v.status({ id: r.id })).state, 'waiting');
});

test('a copied code sent from another wallet does not verify', async () => {
  const { v, chain, now } = setup();
  const r = await v.start({ address: ADDR_A });
  chain.add({ ...selfSend({ address: ADDR_B, memo: r.code, at: now() + 1000 }), _sender: ADDR_A });
  assert.equal((await v.status({ id: r.id })).state, 'waiting');
});

test('expiry: a tx sent after the code window never matches', async () => {
  const { v, chain, now } = setup();
  const r = await v.start({ address: ADDR_A });
  now.advance(6 * MIN);
  chain.add(selfSend({ address: ADDR_A, memo: r.code, at: now() }));
  const s = await v.status({ id: r.id });
  assert.equal(s.state, 'waiting');
  assert.equal(s.late, true);
});

test('expiry: a tx sent in time but seen late still verifies within the 60 minute search window', async () => {
  const { v, chain, now } = setup();
  const r = await v.start({ address: ADDR_A });
  chain.add(selfSend({ address: ADDR_A, memo: r.code, at: now() + 4 * MIN }));
  now.advance(45 * MIN);
  assert.equal((await v.status({ id: r.id })).state, 'verified');
});

test('expiry: after the search window the code is expired', async () => {
  const { v, chain, now } = setup();
  const r = await v.start({ address: ADDR_A });
  chain.add(selfSend({ address: ADDR_A, memo: r.code, at: now() + 4 * MIN }));
  now.advance(71 * MIN);
  const s = await v.status({ id: r.id });
  assert.equal(s.error, 'expired');
  assert.equal(s.httpStatus, 410);
});

test('expiry: a tx from before the code was issued does not match', async () => {
  const { v, chain, now } = setup();
  const r = await v.start({ address: ADDR_A });
  chain.add(selfSend({ address: ADDR_A, memo: r.code, at: now() - 5 * MIN }));
  assert.equal((await v.status({ id: r.id })).state, 'waiting');
});

test('single use: a used tx cannot verify a second code', async () => {
  const { v, chain, now } = setup();
  const r1 = await v.start({ address: ADDR_A });
  // One memo carrying both codes would be needed to reuse a tx; simulate by matching r1 first.
  const tx = chain.add(selfSend({ address: ADDR_A, memo: r1.code, at: now() + 1000 }));
  assert.equal((await v.status({ id: r1.id })).state, 'verified');
  const r2 = await v.start({ address: ADDR_A });
  tx.tx.body.memo = r1.code + ' ' + r2.code; // same hash, now also carrying the new code
  tx.timestamp = new Date(now() + 2000).toISOString();
  assert.equal((await v.status({ id: r2.id })).state, 'waiting');
});

test('single use: a verified code reports verified again but cannot be reused for a new tx', async () => {
  const { v, chain, now } = setup();
  const r = await v.start({ address: ADDR_A });
  chain.add(selfSend({ address: ADDR_A, memo: r.code, at: now() + 1000 }));
  const first = await v.status({ id: r.id });
  const again = await v.status({ id: r.id });
  assert.equal(again.state, 'verified');
  assert.equal(again.verification.txhash, first.verification.txhash);
});

test('a new code request (even from someone else) does not cancel the live code', async () => {
  const { v, chain, now } = setup();
  const r1 = await v.start({ address: ADDR_A, ip: 'owner' });
  const r2 = await v.start({ address: ADDR_A, ip: 'someone-else' });
  assert.notEqual(r1.id, r2.id);
  assert.equal((await v.status({ id: r1.id })).state, 'waiting');
  assert.equal((await v.status({ id: r2.id })).state, 'waiting');
  chain.add(selfSend({ address: ADDR_A, memo: r1.code, at: now() + 1000 }));
  assert.equal((await v.status({ id: r1.id })).state, 'verified', 'owner code still verifies');
  assert.equal((await v.status({ id: r2.id })).state, 'waiting', 'the same tx does not satisfy the other code');
});

test('each code keeps its own expiry and single use', async () => {
  const { v, chain, now } = setup();
  const r1 = await v.start({ address: ADDR_A });
  now.advance(4 * MIN);
  const r2 = await v.start({ address: ADDR_A });
  now.advance(2 * MIN); // r1 is past its 5 minutes, r2 is not
  chain.add(selfSend({ address: ADDR_A, memo: r1.code, at: now() }));
  assert.equal((await v.status({ id: r1.id })).state, 'waiting', 'tx after r1 expiry does not count');
  chain.add(selfSend({ address: ADDR_A, memo: r2.code, at: now() }));
  assert.equal((await v.status({ id: r2.id })).state, 'verified');
});

test('cancel retires a code', async () => {
  const { v } = setup();
  const r = await v.start({ address: ADDR_A });
  assert.equal((await v.cancel({ id: r.id })).state, 'cancelled');
  assert.equal((await v.status({ id: r.id })).error, 'replaced');
});

test('unknown id', async () => {
  const { v } = setup();
  assert.equal((await v.status({ id: 'nope' })).error, 'unknown_code');
});

test('chain outage: start fails cleanly, status keeps waiting', async () => {
  const { v, chain } = setup();
  const r = await v.start({ address: ADDR_A });
  chain.setFail(true);
  const s = await v.status({ id: r.id });
  assert.equal(s.state, 'waiting');
  assert.equal(s.chain, 'retrying');
  assert.equal((await v.start({ address: ADDR_B })).error, 'chain_unreachable');
});

test('rate limits are per visitor, not per wallet', async () => {
  const { v } = setup();
  for (let i = 0; i < 10; i++) assert.ok((await v.start({ address: ADDR_A, ip: 'ip' + i })).code, 'many visitors can ask for one wallet');
  for (let i = 0; i < 8; i++) assert.ok((await v.start({ address: ADDR_B, ip: '2001:db8:1:2::' + (i + 1) })).code);
  assert.equal((await v.start({ address: ADDR_B, ip: '2001:db8:1:2:ffff::9' })).error, 'rate_limited', 'IPv6 is bucketed by /64');
  assert.ok((await v.start({ address: ADDR_B, ip: '2001:db8:1:3::1' })).code, 'another /64 is another visitor');
  for (let i = 0; i < 8; i++) await v.start({ address: ADDR_B, ip: '7.7.7.7' });
  assert.equal((await v.start({ address: ADDR_B, ip: '::ffff:7.7.7.7' })).error, 'rate_limited', 'mapped IPv4 counts as that IPv4');
  const { v: v2 } = setup({ limits: { startPerIp: 2 } });
  await v2.start({ address: ADDR_A, ip: 'same' });
  await v2.start({ address: ADDR_B, ip: 'same' });
  const r = await v2.start({ address: ADDR_B, ip: 'same' });
  assert.equal(r.error, 'rate_limited');
  assert.ok(r.retryAfter > 0);
});

test('verification can be given a lifetime', async () => {
  const { v, chain, now } = setup({ verifiedTtlMs: 60 * MIN });
  const r = await v.start({ address: ADDR_A });
  chain.add(selfSend({ address: ADDR_A, memo: r.code, at: now() + 1000 }));
  await v.status({ id: r.id });
  assert.ok(await v.getVerification(ADDR_A));
  now.advance(61 * MIN);
  assert.equal(await v.getVerification(ADDR_A), null);
});

test('status polls group IPv6 by /64 and mapped IPv4 with plain IPv4', async () => {
  const { v } = setup({ limits: { statusPerIp: 3, statusWindowMs: 60 * 1000 } });
  const r = await v.start({ address: ADDR_A, ip: '9.9.9.9' });
  for (let i = 1; i <= 3; i++) assert.notEqual((await v.status({ id: r.id, ip: '2001:db8:bb:1::' + i })).error, 'rate_limited');
  assert.equal((await v.status({ id: r.id, ip: '2001:db8:bb:1::ffff' })).error, 'rate_limited');
  assert.notEqual((await v.status({ id: r.id, ip: '2001:db8:bb:2::1' })).error, 'rate_limited', 'another /64 is another visitor');
  const { v: v2 } = setup({ limits: { statusPerIp: 2, statusWindowMs: 60 * 1000 } });
  const r2 = await v2.start({ address: ADDR_A, ip: '8.8.8.8' });
  assert.notEqual((await v2.status({ id: r2.id, ip: '10.77.0.1' })).error, 'rate_limited');
  assert.notEqual((await v2.status({ id: r2.id, ip: '10.77.0.1' })).error, 'rate_limited');
  assert.equal((await v2.status({ id: r2.id, ip: '::ffff:10.77.0.1' })).error, 'rate_limited', 'mapped form of the same IPv4 is the same visitor');
  assert.equal((await v2.status({ id: r2.id, ip: '::ffff:0a4d:0001' })).error, 'rate_limited', 'hex mapped IPv4 is the same visitor');
});

test('optional global start cap applies after the per visitor limit', async () => {
  const { v } = setup({ limits: { startPerIp: 8, startGlobal: 3, startWindowMs: 10 * 60 * 1000 } });
  assert.ok((await v.start({ address: ADDR_A, ip: '1.1.1.1' })).code);
  assert.ok((await v.start({ address: ADDR_A, ip: '1.1.1.2' })).code);
  assert.ok((await v.start({ address: ADDR_A, ip: '1.1.1.3' })).code);
  assert.equal((await v.start({ address: ADDR_A, ip: '1.1.1.4' })).error, 'rate_limited');
});
