import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { ServiceError } from './errors.js';

const random = () => randomBytes(32).toString('hex');
const local = hostname => ['127.0.0.1', 'localhost', '[::1]'].includes(hostname);
const fallbackSecret = randomBytes(32);
const same = (left, right) => typeof left === 'string' && /^[0-9a-f]{64}$/.test(left) &&
  timingSafeEqual(Buffer.from(left, 'hex'), Buffer.from(right, 'hex'));

export function localOrigin(value) {
  try {
    const url = new URL(value);
    return url.origin === value && url.protocol === 'http:' && local(url.hostname);
  } catch { return false; }
}

/** Public demo mode is enabled only with PAYGUARD_PUBLIC=1. */
export function isPublicMode(env = process.env) {
  return (env ?? {}).PAYGUARD_PUBLIC === '1';
}

/**
 * Resolve the session HMAC key. A configured 64-hex PAYGUARD_SESSION_SECRET
 * lets serverless instances agree on signatures; otherwise a random key per
 * process is used, as before.
 */
export function resolveSessionKey(env = process.env) {
  const raw = (env ?? {}).PAYGUARD_SESSION_SECRET;
  if (typeof raw === 'string' && /^[0-9a-fA-F]{64}$/.test(raw)) return Buffer.from(raw, 'hex');
  return fallbackSecret;
}

export function signWith(key, prefix, id) {
  return createHmac('sha256', key).update(prefix + id).digest('hex');
}

/** Accept an explicit env object, `{ env }`, or fall back to process.env. */
function useEnv(options) {
  if (options && typeof options === 'object' && options.env && typeof options.env === 'object') return options.env;
  if (options !== undefined && options !== null && typeof options === 'object') return options;
  return process.env;
}

function effectiveHost(req, publicMode) {
  if (req.headers.host) return req.headers.host;
  if (publicMode) return req.headers['x-forwarded-host'];
  return req.headers.host;
}

export function checkHost(req, configuredOrigin, options) {
  const env = useEnv(options);
  const publicMode = isPublicMode(env);
  if (publicMode) {
    if (req.method === 'POST') {
      const host = effectiveHost(req, true);
      const origin = req.headers.origin;
      let url, expected;
      try { url = new URL(origin); } catch { url = null; }
      try { expected = new URL('https://' + host).host; } catch { expected = null; }
      if (!url || !expected || url.protocol !== 'https:' || url.origin !== origin || url.host !== expected) {
        throw new ServiceError(403, 'Open the app on its own origin.');
      }
    }
    return;
  }
  const origin = 'http://' + req.headers.host;
  if (!localOrigin(origin) || Number(new URL(origin).port || '80') !== req.socket.localPort) {
    throw new ServiceError(403, 'The relay requires a local Host.');
  }
  if (req.method === 'POST' && req.headers.origin !== origin && req.headers.origin !== configuredOrigin) {
    throw new ServiceError(403, 'Open the app on its configured local origin.');
  }
  if (req.method === 'POST' && !localOrigin(req.headers.origin)) {
    throw new ServiceError(403, 'A local browser origin is required.');
  }
}

export function session(req, res, issue = false, options) {
  const env = useEnv(options);
  const key = resolveSessionKey(env);
  const cookie = String(req.headers.cookie || '').split(/;\s*/).find(value => value.startsWith('pg_session='));
  let [id, mac] = (cookie?.slice('pg_session='.length) || '').split('.');
  if (!/^[0-9a-f]{64}$/.test(id || '') || !same(mac, signWith(key, 'cookie', id))) {
    if (!issue) throw new ServiceError(403, 'Reload the local relay session.');
    id = random();
    res.setHeader('Set-Cookie', 'pg_session=' + id + '.' + signWith(key, 'cookie', id) +
      '; Path=/api; HttpOnly' + (isPublicMode(env) ? '; Secure' : '') + '; SameSite=Strict');
  }
  const csrfToken = signWith(key, 'csrf', id);
  if (!issue && !same(req.headers['x-payguard-token'], csrfToken)) {
    throw new ServiceError(403, 'Reload the local relay session.');
  }
  return { id, csrfToken };
}

export const DEMO_TOKEN_ROUTES = ['/api/vault/submit', '/api/vault/approve', '/api/vault/reject', '/api/uniswap/swap'];

/** True when the route requires the demo key (only when DEMO_ADMIN_TOKEN is set). */
export function demoTokenRequired(path, env = process.env) {
  return Boolean((env ?? {}).DEMO_ADMIN_TOKEN) && DEMO_TOKEN_ROUTES.includes(path);
}

export function validDemoToken(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string' || !expected) return false;
  const left = createHash('sha256').update(provided).digest();
  const right = createHash('sha256').update(expected).digest();
  return left.length === right.length && timingSafeEqual(left, right);
}

/** Throw 401 before the body is read when a gated route lacks the demo key. */
export function checkDemoToken(req, path, env = process.env) {
  if (!demoTokenRequired(path, env)) return;
  if (!validDemoToken(req.headers['x-demo-token'], (env ?? {}).DEMO_ADMIN_TOKEN)) {
    throw new ServiceError(401, 'Demo key required.', 'demo_token_required');
  }
}
