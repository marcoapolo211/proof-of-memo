'use strict';
// Minimal example HTTP server for Proof of Memo. No dependencies.
// Endpoints (under POM_BASE_PATH, default /pom):
//   POST {base}/start   body {"address":"core1..."}
//   GET  {base}/status?id=...
//   POST {base}/cancel  body {"id":"..."}
//   GET  {base}/verified?address=core1...
// Put it behind your own web server or reverse proxy in production.

const http = require('http');
const fs = require('fs');
const path = require('path');
const { createVerifier, createChainClient, configFromEnv, ipBucket } = require('../src');

// Load a local .env file if present (simple KEY=VALUE lines, no quotes handling needed).
const envFile = path.join(__dirname, '..', '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}

const config = configFromEnv(process.env);
if (!config.restEndpoints.length) { console.error('Set POM_REST_ENDPOINTS (see .env.example)'); process.exit(1); }
const HOST = process.env.POM_HOST || '127.0.0.1';
const PORT = Number(process.env.POM_PORT || 8790);
const BASE = (process.env.POM_BASE_PATH || '/pom').replace(/\/+$/, '');
const TRUST_PROXY = /^(1|true)$/i.test(process.env.POM_TRUST_PROXY || '');

const verifier = createVerifier({
  config,
  chain: createChainClient({ endpoints: config.restEndpoints }),
  onEvent: (type, fields) => console.log(JSON.stringify({ t: new Date().toISOString(), type, ...fields })),
});
setInterval(() => verifier.sweep().catch(() => {}), 10 * 60 * 1000).unref();

function send(res, obj) {
  const code = obj && obj.httpStatus ? obj.httpStatus : 200;
  const body = { ...obj }; delete body.httpStatus;
  const headers = {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'no-referrer',
    'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
  };
  if (body.retryAfter) headers['retry-after'] = String(body.retryAfter);
  res.writeHead(code, headers);
  res.end(JSON.stringify(body));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let d = '';
    req.on('data', (c) => { d += c; if (d.length > 4096) { reject(new Error('too large')); req.destroy(); } });
    req.on('end', () => { try { resolve(d ? JSON.parse(d) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}
const clientIp = (req) => ipBucket((TRUST_PROXY && req.headers['x-real-ip']) || req.socket.remoteAddress || '?');

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://local');
  const ip = clientIp(req);
  try {
    if (req.method === 'POST' && url.pathname === BASE + '/start') {
      const body = await readBody(req).catch(() => null);
      if (!body) return send(res, { httpStatus: 400, error: 'bad_request' });
      return send(res, await verifier.start({ address: body.address, ip }));
    }
    if (req.method === 'GET' && url.pathname === BASE + '/status') {
      return send(res, await verifier.status({ id: url.searchParams.get('id'), ip }));
    }
    if (req.method === 'POST' && url.pathname === BASE + '/cancel') {
      const body = await readBody(req).catch(() => null);
      if (!body) return send(res, { httpStatus: 400, error: 'bad_request' });
      return send(res, await verifier.cancel({ id: body.id }));
    }
    if (req.method === 'GET' && url.pathname === BASE + '/verified') {
      const v = await verifier.getVerification(url.searchParams.get('address'));
      return send(res, { verified: !!v, verification: v });
    }
    send(res, { httpStatus: 404, error: 'not_found' });
  } catch (e) {
    console.error(e);
    send(res, { httpStatus: 500, error: 'server_error' });
  }
});
server.listen(PORT, HOST, () => console.log(`Proof of Memo example listening on http://${HOST}:${PORT}${BASE}`));
