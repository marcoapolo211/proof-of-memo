'use strict';

// SSRF guard for server side fetches of URLs that come from untrusted data (NFT metadata,
// validator logos, and similar). The Proof of Memo verifier itself does not fetch those
// URLs; this helper is for integrators who do.
//  - https only, port 443, no user:pass@, no IP literals, host must be in the allowlist
//  - DNS is resolved by us and EVERY address must be public (no loopback, private, link-local,
//    CGNAT, metadata 169.254.169.254, multicast, NAT64/6to4/Teredo, ...). The socket connects to
//    the exact address we checked (custom lookup on the request), so a DNS rebind between the
//    check and the connect can't sneak in another IP.
//  - redirects are followed by hand (max 3) and each hop is checked again
//  - hard timeout over the whole fetch and a byte cap on the body
const https = require('https');
const dns = require('dns');
const net = require('net');

const CFG = {
  ipfsGateway: 'https://ipfs.io/ipfs/',
  arweaveGateway: 'https://arweave.net/',
  hosts: [
    { host: 'ipfs.io' },
    { host: 'arweave.net', subdomains: true },
  ],
  timeoutMs: 7000,
  maxBytes: 1_000_000,
  maxRedirects: 3,
  userAgent: 'proof-of-memo/0.1',
};

const BLOCK = new net.BlockList();
const BLOCK6 = new net.BlockList();
for (const [a, p] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]]) BLOCK.addSubnet(a, p, 'ipv4');
for (const [a, p] of [['::', 128], ['::1', 128], ['::', 96], ['::ffff:0:0', 96], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['100::', 64], ['2001::', 32],
  ['2001:db8::', 32], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8]]) BLOCK6.addSubnet(a, p, 'ipv6');

function isBlockedIp(ip) {
  const s = String(ip || '').split('%')[0];
  const kind = net.isIP(s);
  if (kind === 4) return BLOCK.check(s, 'ipv4');
  if (kind !== 6) return true;
  return BLOCK6.check(s, 'ipv6');
}

function ruleFor(u) {
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  return CFG.hosts.find((r) => (host === r.host || (r.subdomains && host.endsWith('.' + r.host))) && (!r.pathPrefix || u.pathname.startsWith(r.pathPrefix))) || null;
}

/** true when a URL may be fetched / shown: https, default port, no credentials, not an IP literal, allowlisted host. */
function isAllowedUrl(raw) {
  let u; try { u = raw instanceof URL ? raw : new URL(String(raw)); } catch { return false; }
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) return false;
  const h = u.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(h)) return false;
  return !!ruleFor(u);
}

const CID_RE = /^(Qm[1-9A-HJ-NP-Za-km-z]{44}|b[a-z2-7]{50,}|[a-z0-9]{40,})$/;

/** Turn an NFT media/metadata reference into a fetchable https URL, or null.
 *  ipfs://CID/x and https://<any gateway>/ipfs/CID/x (or CID.ipfs.<gateway>) -> ipfsGateway; ar://TX -> arweave.
 *  Anything not https or not allowlisted after that -> null. */
function mediaUrl(raw) {
  if (!raw || typeof raw !== 'string') return null;
  let s = raw.trim();
  if (/^ipfs:\/\//i.test(s)) s = CFG.ipfsGateway + s.slice(7).replace(/^ipfs\//i, '');
  else if (/^ar:\/\//i.test(s)) s = CFG.arweaveGateway + s.slice(5);
  let u; try { u = new URL(s); } catch { return null; }
  if (u.protocol !== 'https:') return null;
  const m = u.pathname.match(/^\/ipfs\/([^/]+)(\/.*)?$/);
  const sub = u.hostname.match(/^([a-z0-9]+)\.ipfs\.[a-z0-9.-]+$/i);
  if (m && CID_RE.test(m[1])) s = CFG.ipfsGateway + m[1] + (m[2] || '') + u.search;
  else if (sub && CID_RE.test(sub[1])) s = CFG.ipfsGateway + sub[1] + u.pathname.replace(/^\/$/, '') + u.search;
  else s = u.href;
  return isAllowedUrl(s) ? s : null;
}

let blockCheck = (ip) => isBlockedIp(ip);
let resolver = (host, cb) => dns.lookup(host, { all: true, verbatim: true }, cb);
function guardedLookup(hostname, options, cb) {
  if (typeof options === 'function') { cb = options; options = {}; }
  resolver(hostname, (err, addrs) => {
    if (err) return cb(err);
    if (!addrs || !addrs.length) return cb(Object.assign(new Error('no address'), { code: 'ENOTFOUND' }));
    if (addrs.some((a) => blockCheck(a.address))) return cb(Object.assign(new Error('blocked address for ' + hostname), { code: 'EBLOCKED' }));
    let list = addrs;
    if (options.family === 4 || options.family === 6) list = addrs.filter((a) => a.family === options.family);
    if (!list.length) return cb(Object.assign(new Error('no address'), { code: 'ENOTFOUND' }));
    if (options.all) return cb(null, list);
    cb(null, list[0].address, list[0].family);
  });
}

function oneRequest(u, { accept, deadline, maxBytes, agentOpts }) {
  return new Promise((resolve, reject) => {
    const left = deadline - Date.now();
    if (left <= 0) return reject(new Error('timeout'));
    const req = https.request(u, Object.assign({
      method: 'GET', lookup: guardedLookup, timeout: left,
      headers: { accept, 'accept-encoding': 'identity', 'user-agent': CFG.userAgent || 'proof-of-memo/0.1' },
    }, agentOpts || {}), (res) => {
      const status = res.statusCode || 0;
      if (status >= 300 && status < 400) { res.resume(); return resolve({ status, location: res.headers.location || null }); }
      const len = Number(res.headers['content-length']);
      if (Number.isFinite(len) && len > maxBytes) { res.destroy(); return reject(new Error('too big')); }
      const chunks = []; let size = 0;
      res.on('data', (c) => { size += c.length; if (size > maxBytes) { res.destroy(); reject(new Error('too big')); } else chunks.push(c); });
      res.on('end', () => resolve({ status, body: Buffer.concat(chunks), type: String(res.headers['content-type'] || '') }));
      res.on('error', reject);
    });
    const timer = setTimeout(() => req.destroy(new Error('timeout')), left);
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) => { clearTimeout(timer); reject(e); });
    req.on('close', () => clearTimeout(timer));
    req.end();
  });
}

/** Guarded GET. Resolves { status, ok, body:Buffer, url } or rejects (blocked / timeout / too big / network). */
async function safeFetch(raw, opts = {}) {
  const timeoutMs = opts.timeoutMs || CFG.timeoutMs, maxBytes = opts.maxBytes || CFG.maxBytes;
  const deadline = Date.now() + timeoutMs;
  let url = String(raw || '');
  for (let hop = 0; hop <= CFG.maxRedirects; hop++) {
    if (!isAllowedUrl(url)) throw Object.assign(new Error('url not allowed'), { code: 'ENOTALLOWED' });
    const r = await oneRequest(url, { accept: opts.accept || '*/*', deadline, maxBytes, agentOpts: opts.agentOpts });
    if (r.location !== undefined) {
      if (!r.location) throw new Error('redirect without location');
      url = new URL(r.location, url).href;
      continue;
    }
    return { status: r.status, ok: r.status >= 200 && r.status < 300, body: r.body, type: r.type, url };
  }
  throw new Error('too many redirects');
}

module.exports = {
  safeFetch, mediaUrl, isAllowedUrl, isBlockedIp, guardedLookup, CFG,
  // test hooks only
  _setBlockCheck(fn) { blockCheck = fn || ((ip) => isBlockedIp(ip)); },
  _setResolver(fn) { resolver = fn || ((host, cb) => dns.lookup(host, { all: true, verbatim: true }, cb)); },
};
