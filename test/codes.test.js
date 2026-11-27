'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { newCode, memoHasCode, ALPHABET } = require('../src/codes');
const { normalizeAddress, encodeAddress } = require('../src/address');
const { ADDR_A } = require('./helpers');

test('alphabet has 31 characters and no ambiguous ones', () => {
  assert.equal(ALPHABET.length, 31);
  for (const c of '0O1IL') assert.ok(!ALPHABET.includes(c));
});

test('code format: prefix plus 6 characters from the alphabet', () => {
  for (let i = 0; i < 500; i++) {
    const c = newCode('CCD', 6);
    assert.match(c, /^CCD[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/);
  }
});

test('code prefix and length are configurable', () => {
  assert.match(newCode('abc', 8), /^ABC[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/);
  assert.match(newCode('', 6), /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/);
});

test('codes use the injected random source', () => {
  assert.equal(newCode('CCD', 6, () => 0), 'CCD222222');
});

test('memo matching tolerates case, spaces and separators', () => {
  assert.ok(memoHasCode('CCD7F3K9Q', 'CCD7F3K9Q'));
  assert.ok(memoHasCode('ccd7f3k9q', 'CCD7F3K9Q'));
  assert.ok(memoHasCode('my code: CCD 7F3 K9Q thanks', 'CCD7F3K9Q'));
  assert.ok(memoHasCode('CCD_7F3_K9Q', 'CCD7F3K9Q'));
  assert.ok(!memoHasCode('CCD7F3K9X', 'CCD7F3K9Q'));
  assert.ok(!memoHasCode('', 'CCD7F3K9Q'));
});

test('memo matching refuses codes shorter than the minimum', () => {
  assert.ok(!memoHasCode('ABC', 'ABC'));
  assert.ok(memoHasCode('ABC', 'ABC', 3));
});

test('address validation', () => {
  assert.equal(normalizeAddress(ADDR_A), ADDR_A);
  assert.equal(normalizeAddress('  ' + ADDR_A.toUpperCase() + ' '), ADDR_A);
  assert.equal(normalizeAddress(ADDR_A.slice(0, -1) + (ADDR_A.endsWith('q') ? 'p' : 'q')), null);
  assert.equal(normalizeAddress(encodeAddress('cosmos', new Uint8Array(20).fill(1))), null);
  assert.equal(normalizeAddress(ADDR_A.slice(0, 10) + ADDR_A.slice(10).toUpperCase()), null);
  assert.equal(normalizeAddress(encodeAddress('core', new Uint8Array(32).fill(3))) !== null, true);
  assert.equal(normalizeAddress(encodeAddress('core', new Uint8Array(10).fill(3))), null);
  assert.equal(normalizeAddress(42), null);
});
