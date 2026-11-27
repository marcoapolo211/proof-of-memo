'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const https = require('https');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const NG = require('../src/netguard');

const CID = 'QmcUPsiHNwFpEBJSyFqrKgkBFEJnFcx2zDj2dqcRaosnMK';

test('netguard: private, loopback, link-local, CGNAT, metadata and special IPs are blocked; public ones pass', () => {
  for (const ip of ['127.0.0.1', '10.0.0.1', '172.16.5.5', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255',
    '::1', '::', '::ffff:127.0.0.1', '::ffff:169.254.169.254', 'fe80::1', 'fd00::1', 'fc00::1', '64:ff9b::a00:1', '2002:a00:1::1', 'ff02::1', 'nonsense'])
    assert.equal(NG.isBlockedIp(ip), true, ip);
  for (const ip of ['8.8.8.8', '1.1.1.1', '104.18.1.1', '2606:4700::1111', '2001:4860:4860::8888']) assert.equal(NG.isBlockedIp(ip), false, ip);
});

test('netguard: mediaUrl rewrites ipfs:// / ar:// / other IPFS gateways and refuses everything not allowlisted', () => {
  const G = NG.CFG.ipfsGateway;
  assert.equal(NG.mediaUrl('ipfs://' + CID), G + CID);
  assert.equal(NG.mediaUrl('ipfs://ipfs/' + CID + '/a.json'), G + CID + '/a.json');
  assert.equal(NG.mediaUrl('ar://abc_DEF-1'), 'https://arweave.net/abc_DEF-1');
  assert.equal(NG.mediaUrl('https://dweb.link/ipfs/' + CID), G + CID);
  assert.equal(NG.mediaUrl('https://x-192.mypinata.cloud/ipfs/' + CID + '?f=1'), G + CID + '?f=1');
  assert.equal(NG.mediaUrl('https://bafybeiemvtf5bo3x33i5frwyctot3y5rqavdqonw2hszpag2yi3zccxwai.ipfs.w3s.link/1.png'), G + 'bafybeiemvtf5bo3x33i5frwyctot3y5rqavdqonw2hszpag2yi3zccxwai/1.png');
  assert.equal(NG.mediaUrl('https://abc.arweave.net/x'), 'https://abc.arweave.net/x');
  for (const bad of ['https://evil.example/a.png', 'http://ipfs.io/ipfs/' + CID, 'https://127.0.0.1/a', 'https://[::1]/a', 'https://169.254.169.254/latest',
    'https://ipfs.io:8443/ipfs/x', 'https://user:pw@ipfs.io/ipfs/x', 'https://arweave.net.evil.example/x', 'https://evil.example/ipfs/not-a-cid',
    'file:///etc/passwd', 'javascript:alert(1)', 'data:image/png;base64,AA', '', null, 42])
    assert.equal(NG.mediaUrl(bad), null, String(bad));
});

test('netguard: safeFetch refuses non-allowlisted URLs before any DNS lookup', async () => {
  let lookups = 0; NG._setResolver((h, cb) => { lookups++; cb(null, [{ address: '8.8.8.8', family: 4 }]); });
  try {
    for (const u of ['https://evil.example/x', 'http://ipfs.io/ipfs/x', 'https://127.0.0.1/x', 'https://ipfs.io:444/x'])
      await assert.rejects(NG.safeFetch(u), (e) => e.code === 'ENOTALLOWED', u);
    assert.equal(lookups, 0);
  } finally { NG._setResolver(null); }
});

test('netguard: an allowlisted host that resolves to a private / metadata IP is refused (DNS rebinding)', async () => {
  for (const addrs of [[{ address: '127.0.0.1', family: 4 }], [{ address: '169.254.169.254', family: 4 }], [{ address: '8.8.8.8', family: 4 }, { address: '10.0.0.5', family: 4 }], [{ address: '::1', family: 6 }]]) {
    NG._setResolver((h, cb) => cb(null, addrs));
    try { await assert.rejects(NG.safeFetch('https://ipfs.io/ipfs/' + CID, { timeoutMs: 2000 }), (e) => e.code === 'EBLOCKED', JSON.stringify(addrs)); }
    finally { NG._setResolver(null); }
  }
});

let tls = null;
try {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pom-tls-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=ipfs.io', '-keyout', path.join(dir, 'k.pem'), '-out', path.join(dir, 'c.pem')], { stdio: 'ignore' });
  tls = { key: fs.readFileSync(path.join(dir, 'k.pem')), cert: fs.readFileSync(path.join(dir, 'c.pem')) };
} catch {}

test('netguard: redirects are re-checked; size cap and timeout hold', { skip: !tls && 'openssl not available' }, async () => {
  const srv = https.createServer(tls, (req, res) => {
    if (req.url === '/ok') return res.end('{"ok":true}');
    if (req.url === '/to-good') { res.writeHead(302, { location: 'https://arweave.net/ok' }); return res.end(); }
    if (req.url === '/to-evil') { res.writeHead(302, { location: 'https://evil.example/ok' }); return res.end(); }
    if (req.url === '/to-http') { res.writeHead(301, { location: 'http://ipfs.io/ok' }); return res.end(); }
    if (req.url === '/to-ip') { res.writeHead(302, { location: 'https://169.254.169.254/latest' }); return res.end(); }
    if (req.url === '/loop') { res.writeHead(302, { location: '/loop' }); return res.end(); }
    if (req.url === '/big') { res.writeHead(200); return res.end(Buffer.alloc(1_200_000)); }
    if (req.url === '/big-chunked') { res.write(Buffer.alloc(600_000)); res.write(Buffer.alloc(600_000)); return res.end(); }
    if (req.url === '/slow') return setTimeout(() => res.end('late'), 3000);
    res.statusCode = 404; res.end();
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  NG._setResolver((h, cb) => cb(null, [{ address: '127.0.0.1', family: 4 }])); NG._setBlockCheck(() => false);
  const o = { agentOpts: { port, rejectUnauthorized: false } };
  try {
    const ok = await NG.safeFetch('https://ipfs.io/ok', o);
    assert.equal(ok.status, 200); assert.equal(ok.body.toString(), '{"ok":true}');
    const hop = await NG.safeFetch('https://ipfs.io/to-good', o);
    assert.equal(hop.status, 200); assert.equal(hop.url, 'https://arweave.net/ok');
    await assert.rejects(NG.safeFetch('https://ipfs.io/to-evil', o), (e) => e.code === 'ENOTALLOWED');
    await assert.rejects(NG.safeFetch('https://ipfs.io/to-http', o), (e) => e.code === 'ENOTALLOWED');
    await assert.rejects(NG.safeFetch('https://ipfs.io/to-ip', o), (e) => e.code === 'ENOTALLOWED');
    await assert.rejects(NG.safeFetch('https://ipfs.io/loop', o), /too many redirects/);
    await assert.rejects(NG.safeFetch('https://ipfs.io/big', o), /too big/);
    await assert.rejects(NG.safeFetch('https://ipfs.io/big-chunked', o), /too big/);
    const t0 = Date.now();
    await assert.rejects(NG.safeFetch('https://ipfs.io/slow', Object.assign({ timeoutMs: 800 }, o)), /timeout|socket hang up|aborted/);
    assert.ok(Date.now() - t0 < 2000);
  } finally { NG._setResolver(null); NG._setBlockCheck(null); srv.close(); }
});
