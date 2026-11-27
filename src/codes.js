'use strict';
const crypto = require('crypto');

// 31 characters: no 0, O, 1, I or L, so codes are easy to read and type.
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

/** New one time code: prefix plus `length` characters from ALPHABET, using a secure random source. */
function newCode(prefix = 'CCD', length = 6, randomInt = crypto.randomInt) {
  let s = '';
  for (let i = 0; i < length; i++) s += ALPHABET[randomInt(ALPHABET.length)];
  return String(prefix).toUpperCase() + s;
}

/** Upper case and keep only A to Z and 0 to 9. */
function compact(str) {
  return String(str || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * True when the memo contains the code. Tolerant of case, spaces and separators.
 * minLength guards against matching very short strings by accident.
 */
function memoHasCode(memo, code, minLength = 9) {
  const c = compact(code);
  return c.length >= minLength && compact(memo).includes(c);
}

module.exports = { ALPHABET, newCode, compact, memoHasCode };
