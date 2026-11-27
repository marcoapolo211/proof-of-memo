'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { ipBucket, createRateLimiter } = require('../src/ratelimit');

test('ipBucket: IPv4 as is, mapped IPv4 unwrapped, IPv6 by /64, every spelling of one /64 is the same key', () => {
  const eq = (a, b) => assert.equal(ipBucket(a), b, a);
  eq('203.0.113.7', '203.0.113.7');
  eq('::ffff:203.0.113.7', '203.0.113.7');
  eq('::FFFF:203.0.113.7', '203.0.113.7');
  eq('0:0:0:0:0:ffff:203.0.113.7', '203.0.113.7');
  eq('::ffff:cb00:7107', '203.0.113.7');
  eq('2001:db8:1:2::5', '2001:db8:1:2::/64');
  eq('2001:0db8:0001:0002:ffff:eeee:dddd:cccc', '2001:db8:1:2::/64');
  eq('2001:db8:1:2:0:0:0:1', '2001:db8:1:2::/64');
  eq('[2001:db8:1:2::9]', '2001:db8:1:2::/64');
  eq('fe80::1%eth0', 'fe80:0:0:0::/64');
  eq('2001:db8::1', '2001:db8:0:0::/64');
  eq('2001:db8:1:2:3:4:1.2.3.4', '2001:db8:1:2::/64');
  assert.notEqual(ipBucket('2001:db8:1:2::1'), ipBucket('2001:db8:1:3::1'), 'next /64 is its own bucket');
  eq('', '?'); eq(undefined, '?');
  eq('junk', 'raw:junk');
  for (const x of ['1.2.3.4', '::ffff:1.2.3.4', '2001:db8:1:2::5', 'junk', '', '::ffff:cb00:7107', '[2001:db8:1:2::9]']) {
    assert.equal(ipBucket(ipBucket(x)), ipBucket(x), 'idempotent: ' + x);
  }
});

test('rate limiter returns seconds to wait when the cap is hit', () => {
  let t = 1_000_000;
  const lim = createRateLimiter({ now: () => t });
  assert.equal(lim.hit('a', 2, 10_000), 0);
  assert.equal(lim.hit('a', 2, 10_000), 0);
  assert.equal(lim.hit('a', 2, 10_000), 10);
  t += 10_000;
  assert.equal(lim.hit('a', 2, 10_000), 0);
});
