'use strict';

const net = require('net');

/**
 * One rate limit bucket per visitor network: IPv4 as is, IPv4 mapped IPv6
 * (::ffff:a.b.c.d or ::ffff:0a63:0002) unwrapped to plain IPv4, every other
 * IPv6 address grouped by its /64 prefix (an ISP hands each home or phone a
 * whole /64, so rotating inside it must not reset a limit). Compressed forms
 * (::), zone ids (%eth0), brackets and leading zeros are normalized first, so
 * every spelling of one network gives the same key.
 */
function ipBucket(ip) {
  let s = String(ip == null ? '' : ip).trim().toLowerCase();
  if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1);
  s = s.split('%')[0];
  if (s === '?' || s.startsWith('raw:')) return s; // already a key (keeps the function idempotent)
  if (s.endsWith('::/64')) s = s.slice(0, -3);
  const kind = net.isIP(s);
  if (kind === 4) return s.split('.').map((x) => String(Number(x))).join('.');
  if (kind !== 6) return s ? 'raw:' + s.slice(0, 64) : '?';
  const v4 = s.match(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (v4) {
    const b = v4.slice(1).map(Number);
    s = s.slice(0, -v4[0].length) + ((b[0] << 8) | b[1]).toString(16) + ':' + ((b[2] << 8) | b[3]).toString(16);
  }
  const parts = s.split('::');
  const head = parts[0] ? parts[0].split(':') : [];
  const tail = parts.length > 1 && parts[1] ? parts[1].split(':') : [];
  const groups = parts.length > 1 ? head.concat(Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), tail) : head;
  const n = groups.map((x) => parseInt(x || '0', 16));
  if (n.length !== 8 || n.some((x) => !Number.isFinite(x))) return 'raw:' + s.slice(0, 64);
  if (n.slice(0, 5).every((x) => x === 0) && n[5] === 0xffff) return [n[6] >> 8, n[6] & 255, n[7] >> 8, n[7] & 255].join('.');
  return n.slice(0, 4).map((x) => x.toString(16)).join(':') + '::/64';
}

/** Sliding window rate limiter kept in memory. Returns seconds to wait, or 0 when allowed. */
function createRateLimiter({ now = () => Date.now() } = {}) {
  const buckets = new Map();
  function hit(key, max, windowMs) {
    const t = now();
    const arr = (buckets.get(key) || []).filter((x) => t - x < windowMs);
    if (arr.length >= max) { buckets.set(key, arr); return Math.max(1, Math.ceil((windowMs - (t - arr[0])) / 1000)); }
    arr.push(t);
    buckets.set(key, arr);
    return 0;
  }
  function prune(maxAgeMs = 3600e3) {
    const t = now();
    for (const [k, v] of buckets) if (!v.length || t - v[v.length - 1] > maxAgeMs) buckets.delete(k);
  }
  return { hit, prune };
}

module.exports = { createRateLimiter, ipBucket };
