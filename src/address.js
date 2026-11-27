'use strict';
// Bech32 address validation (BIP 173 checksum). Accepts 20 byte and 32 byte payloads.

const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];

function polymod(values) {
  let chk = 1;
  for (const v of values) {
    const top = chk >> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((top >> i) & 1) chk ^= GEN[i];
  }
  return chk;
}

function hrpExpand(hrp) {
  const out = [];
  for (const c of hrp) out.push(c.charCodeAt(0) >> 5);
  out.push(0);
  for (const c of hrp) out.push(c.charCodeAt(0) & 31);
  return out;
}

function convertBits(data, from, to) {
  let acc = 0, bits = 0;
  const out = [], maxv = (1 << to) - 1;
  for (const v of data) {
    acc = (acc << from) | v;
    bits += from;
    while (bits >= to) { bits -= to; out.push((acc >> bits) & maxv); }
  }
  if (bits >= from || ((acc << (to - bits)) & maxv)) return null;
  return out;
}

/** Returns the lower case address, or null when it is not a valid bech32 address with this prefix. */
function normalizeAddress(input, prefix = 'core') {
  if (typeof input !== 'string') return null;
  const s = input.trim();
  if (s.length < 8 || s.length > 90) return null;
  if (s !== s.toLowerCase() && s !== s.toUpperCase()) return null;
  const a = s.toLowerCase();
  const pos = a.lastIndexOf('1');
  if (pos < 1 || pos + 7 > a.length) return null;
  const hrp = a.slice(0, pos);
  if (hrp !== prefix) return null;
  const data = [];
  for (const c of a.slice(pos + 1)) {
    const d = CHARSET.indexOf(c);
    if (d < 0) return null;
    data.push(d);
  }
  if (polymod(hrpExpand(hrp).concat(data)) !== 1) return null;
  const bytes = convertBits(data.slice(0, -6), 5, 8);
  if (!bytes || (bytes.length !== 20 && bytes.length !== 32)) return null;
  return a;
}

/** Encodes raw bytes as a bech32 address. Used by tests and tooling. */
function encodeAddress(prefix, bytes) {
  const data = convertBitsLoose(Array.from(bytes), 8, 5);
  const values = hrpExpand(prefix).concat(data, [0, 0, 0, 0, 0, 0]);
  const mod = polymod(values) ^ 1;
  const checksum = [];
  for (let i = 0; i < 6; i++) checksum.push((mod >> (5 * (5 - i))) & 31);
  return prefix + '1' + data.concat(checksum).map((d) => CHARSET[d]).join('');
}

function convertBitsLoose(data, from, to) {
  let acc = 0, bits = 0;
  const out = [], maxv = (1 << to) - 1;
  for (const v of data) {
    acc = (acc << from) | v;
    bits += from;
    while (bits >= to) { bits -= to; out.push((acc >> bits) & maxv); }
  }
  if (bits > 0) out.push((acc << (to - bits)) & maxv);
  return out;
}

module.exports = { normalizeAddress, encodeAddress };
