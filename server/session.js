import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { ServiceError } from './errors.js';

const random = () => randomBytes(32).toString('hex');
const local = hostname => ['127.0.0.1', 'localhost', '[::1]'].includes(hostname);
const secret = randomBytes(32);
const sign = (prefix, id) => createHmac('sha256', secret).update(prefix + id).digest('hex');
const same = (left, right) => typeof left === 'string' && /^[0-9a-f]{64}$/.test(left) &&
  timingSafeEqual(Buffer.from(left, 'hex'), Buffer.from(right, 'hex'));

export function localOrigin(value) {
  try {
    const url = new URL(value);
    return url.origin === value && url.protocol === 'http:' && local(url.hostname);
  } catch { return false; }
}

export function checkHost(req, configuredOrigin) {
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

export function session(req, res, issue = false) {
  const cookie = String(req.headers.cookie || '').split(/;\s*/).find(value => value.startsWith('pg_session='));
  let [id, mac] = (cookie?.slice('pg_session='.length) || '').split('.');
  if (!/^[0-9a-f]{64}$/.test(id || '') || !same(mac, sign('cookie', id))) {
    if (!issue) throw new ServiceError(403, 'Reload the local relay session.');
    id = random();
    res.setHeader('Set-Cookie', 'pg_session=' + id + '.' + sign('cookie', id) + '; Path=/api; HttpOnly; SameSite=Strict');
  }
  const csrfToken = sign('csrf', id);
  if (!issue && !same(req.headers['x-payguard-token'], csrfToken)) {
    throw new ServiceError(403, 'Reload the local relay session.');
  }
  return { id, csrfToken };
}
