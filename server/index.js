import { createServer } from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { auditReady, createAudit } from './audit.js';
import { extractInvoice } from './extraction.js';
import { createUniswap } from './uniswap.js';
import { createVaultService } from './vault/service.js';
import { vaultEnabled } from './vault/config.js';
import { ServiceError } from './errors.js';
import { checkDemoToken, checkHost, isPublicMode, localOrigin, session } from './session.js';
import { serveStatic } from './static.js';

async function readBody(req) {
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type'] || '')) {
    throw new ServiceError(415, 'Send a JSON request.');
  }
  const declared = req.headers['content-length'];
  if (declared !== undefined && (!/^\d+$/.test(declared) || Number(declared) > 65_536)) {
    throw new ServiceError(413, 'Request is too large.');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 65_536) throw new ServiceError(413, 'Request is too large.');
    chunks.push(chunk);
  }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))); }
  catch { throw new ServiceError(400, 'Invalid JSON.'); }
}

function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

export function createRelay({ env = process.env, fetcher = fetch, connectAudit,
  root = fileURLToPath(new URL('../dist/', import.meta.url)) } = {}) {
  if (env.PAYGUARD_UI_ORIGIN && !localOrigin(env.PAYGUARD_UI_ORIGIN)) {
    throw new Error('PAYGUARD_UI_ORIGIN must be an exact HTTP loopback origin.');
  }
  const audit = createAudit(env, connectAudit);
  const uniswap = createUniswap(env, fetcher);
  const vault = createVaultService({ env });
  const routes = new Map([
    ['/api/audit', audit], ['/api/extract', body => extractInvoice(body, env, fetcher)],
    ['/api/uniswap/quote', uniswap.quote], ['/api/uniswap/swap', uniswap.swap],
    ['/api/vault/status', () => {
      const status = vault.status();
      if (!status.enabled) throw new ServiceError(503, 'The Bloxchain vault is not configured.');
      return status;
    }],
    ['/api/vault/submit', body => vault.submit(body)],
    ['/api/vault/requests', () => vault.list()],
    ['/api/vault/approve', body => vault.approve(body)],
    ['/api/vault/reject', body => vault.reject(body)],
  ]);
  let started = 0;
  let active = 0;
  let reset = 0;
  const server = createServer({ requestTimeout: 30_000, headersTimeout: 10_000, maxHeaderSize: 8192 }, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    try {
      checkHost(req, env.PAYGUARD_UI_ORIGIN, env);
      const path = new URL(req.url, 'http://localhost').pathname;
      if (path === '/api/status' && req.method === 'GET') {
        const { csrfToken } = session(req, res, true, env);
        return json(res, 200, { extraction: Boolean(env.OPENAI_API_KEY), uniswap: Boolean(env.UNISWAP_API_KEY),
          audit: auditReady(env), vault: vaultEnabled(env), csrfToken,
          publicDemo: isPublicMode(env), demoToken: Boolean(env.DEMO_ADMIN_TOKEN) });
      }
      if (path === '/api/status') throw new ServiceError(405, 'Use GET for this operation.');
      if (!path.startsWith('/api/')) {
        if (!['GET', 'HEAD'].includes(req.method)) throw new ServiceError(405, 'Method unavailable.');
        return await serveStatic(req, res, root, path);
      }
      if (!routes.has(path)) throw new ServiceError(404, 'Unknown route.');
      if (req.method !== 'POST') throw new ServiceError(405, 'Use POST for this operation.');
      checkDemoToken(req, path, env);
      const { id } = session(req, res, false, env);
      if (Date.now() >= reset) { started = 0; reset = Date.now() + 60_000; }
      if (started >= 40 || active >= 6) throw new ServiceError(429, 'Relay busy. Try again shortly.');
      started++;
      active++;
      try { json(res, 200, await routes.get(path)(await readBody(req), id)); }
      finally { active--; }
    } catch (error) {
      if (!res.headersSent && !res.destroyed) {
        const body = { error: error instanceof ServiceError ? error.message : 'Local relay could not complete this request.' };
        if (error instanceof ServiceError && error.code) body.code = error.code;
        if (error instanceof ServiceError && error.status === 429) res.setHeader('Retry-After', '60');
        json(res, error instanceof ServiceError ? error.status : 500, body);
      }
    }
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PAYGUARD_PORT || 8787);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PAYGUARD_PORT');
  createRelay().listen(port, '127.0.0.1', () => console.log('PayGuard local relay at http://127.0.0.1:' + port));
}
