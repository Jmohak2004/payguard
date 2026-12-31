import test from 'node:test';
import assert from 'node:assert/strict';
import { createRelay } from '../server/index.js';
import { checkDemoToken, checkHost, demoTokenRequired, isPublicMode,
  resolveSessionKey, session, signWith, validDemoToken } from '../server/session.js';

const PUBLIC = { PAYGUARD_PUBLIC: '1' };
const SECRET = 'ab'.repeat(32);
const SECRET_ENV = { PAYGUARD_PUBLIC: '1', PAYGUARD_SESSION_SECRET: SECRET };

function req({ method = 'GET', headers = {}, localPort = 8787 } = {}) {
  return { method, headers, socket: { localPort } };
}

function res() {
  const headers = {};
  return { headers, headersSent: false, destroyed: false,
    setHeader(name, value) { headers[name.toLowerCase()] = value; },
    writeHead(status, extra) { this.status = status; Object.assign(headers, extra); },
    end(body) { this.body = body; if (this.done) this.done(this); } };
}

function throws403(fn) {
  assert.throws(fn, error => error.status === 403);
}

test('public mode requires exact same-origin POSTs', () => {
  const ok = { host: 'demo.vercel.app', origin: 'https://demo.vercel.app' };
  assert.doesNotThrow(() => checkHost(req({ method: 'POST', headers: ok }), undefined, PUBLIC));
  assert.doesNotThrow(() => checkHost(req({ headers: { host: 'anything.invalid' } }), undefined, PUBLIC));
  throws403(() => checkHost(req({ method: 'POST', headers: { host: 'demo.vercel.app', origin: 'https://other.invalid' } }), undefined, PUBLIC));
  throws403(() => checkHost(req({ method: 'POST', headers: { host: 'demo.vercel.app' } }), undefined, PUBLIC));
  throws403(() => checkHost(req({ method: 'POST', headers: { host: 'demo.vercel.app', origin: 'null' } }), undefined, PUBLIC));
  throws403(() => checkHost(req({ method: 'POST', headers: { host: 'demo.vercel.app', origin: 'http://demo.vercel.app' } }), undefined, PUBLIC));
});

test('public mode compares host names case-insensitively and ignores the default port', () => {
  assert.doesNotThrow(() => checkHost(req({ method: 'POST',
    headers: { host: 'Demo.Vercel.App', origin: 'https://demo.vercel.app' } }), undefined, PUBLIC));
  assert.doesNotThrow(() => checkHost(req({ method: 'POST',
    headers: { host: 'demo.vercel.app:443', origin: 'https://demo.vercel.app' } }), undefined, PUBLIC));
  throws403(() => checkHost(req({ method: 'POST',
    headers: { host: 'demo.vercel.app:8443', origin: 'https://demo.vercel.app' } }), undefined, PUBLIC));
  throws403(() => checkHost(req({ method: 'POST',
    headers: { host: 'demo.vercel.app', origin: 'https://demo.vercel.app/path' } }), undefined, PUBLIC));
});

test('public mode falls back to x-forwarded-host only when host is missing', () => {
  assert.doesNotThrow(() => checkHost(req({ method: 'POST',
    headers: { 'x-forwarded-host': 'demo.vercel.app', origin: 'https://demo.vercel.app' } }), undefined, PUBLIC));
  throws403(() => checkHost(req({ method: 'POST',
    headers: { host: 'demo.vercel.app', 'x-forwarded-host': 'other.invalid', origin: 'https://other.invalid' } }), undefined, PUBLIC));
});

test('non-public mode keeps local Host and Origin checks', () => {
  const local = { host: '127.0.0.1:8787', origin: 'http://127.0.0.1:8787' };
  assert.doesNotThrow(() => checkHost(req({ method: 'GET', headers: { host: '127.0.0.1:8787' } }), undefined, {}));
  assert.doesNotThrow(() => checkHost(req({ method: 'POST', headers: local }), undefined, {}));
  throws403(() => checkHost(req({ headers: { host: 'outside.invalid' } }), undefined, {}));
  throws403(() => checkHost(req({ method: 'POST', headers: { ...local, origin: 'https://elsewhere.invalid' } }), undefined, {}));
  assert.equal(isPublicMode({}), false);
  assert.equal(isPublicMode({ PAYGUARD_PUBLIC: 'true' }), false);
  assert.equal(isPublicMode(PUBLIC), true);
});

test('public session cookie adds Secure and keeps HttpOnly and SameSite', () => {
  const pub = res();
  session(req(), pub, true, PUBLIC);
  assert.match(pub.headers['set-cookie'], /; Secure/);
  assert.match(pub.headers['set-cookie'], /HttpOnly/);
  assert.match(pub.headers['set-cookie'], /SameSite=Strict/);
  const localRes = res();
  session(req(), localRes, true, {});
  assert.doesNotMatch(localRes.headers['set-cookie'], /Secure/);
  assert.match(localRes.headers['set-cookie'], /HttpOnly/);
  assert.match(localRes.headers['set-cookie'], /SameSite=Strict/);
});

test('configured session secret yields stable signatures across instances', () => {
  const left = resolveSessionKey({ PAYGUARD_SESSION_SECRET: SECRET });
  const right = resolveSessionKey({ PAYGUARD_SESSION_SECRET: SECRET });
  assert.deepEqual(left, right);
  assert.equal(signWith(left, 'cookie', 'id'), signWith(right, 'cookie', 'id'));
  assert.notDeepEqual(resolveSessionKey({}), left);
  assert.equal(resolveSessionKey({ PAYGUARD_SESSION_SECRET: 'xyz' }), resolveSessionKey({}));
  const first = res();
  const { id } = session(req(), first, true, SECRET_ENV);
  const cookie = first.headers['set-cookie'].split(';')[0];
  const key = resolveSessionKey({ PAYGUARD_SESSION_SECRET: SECRET });
  const second = session(req({ headers: { cookie, 'x-payguard-token': signWith(key, 'csrf', id) } }), res(), false,
    { PAYGUARD_SESSION_SECRET: SECRET });
  assert.equal(second.id, id);
});

test('demo token gates vault writes and uniswap swaps only', () => {
  const gated = { DEMO_ADMIN_TOKEN: 'secret-key' };
  for (const path of ['/api/vault/submit', '/api/vault/approve', '/api/vault/reject', '/api/uniswap/swap']) {
    assert.equal(demoTokenRequired(path, gated), true);
  }
  for (const path of ['/api/status', '/api/vault/status', '/api/vault/requests', '/api/audit', '/api/extract']) {
    assert.equal(demoTokenRequired(path, gated), false);
  }
  assert.equal(demoTokenRequired('/api/vault/submit', {}), false);
  assert.equal(validDemoToken('secret-key', 'secret-key'), true);
  assert.equal(validDemoToken('wrong', 'secret-key'), false);
  assert.equal(validDemoToken(undefined, 'secret-key'), false);
  assert.doesNotThrow(() => checkDemoToken(req({ headers: { 'x-demo-token': 'secret-key' } }), '/api/vault/submit', gated));
  assert.doesNotThrow(() => checkDemoToken(req(), '/api/vault/status', gated));
  assert.doesNotThrow(() => checkDemoToken(req(), '/api/vault/submit', {}));
  for (const headers of [{}, { 'x-demo-token': 'wrong' }]) {
    assert.throws(() => checkDemoToken(req({ headers }), '/api/vault/approve', gated),
      error => error.status === 401 && error.code === 'demo_token_required' && error.message === 'Demo key required.');
  }
});

function call(app, { method = 'GET', url = '/', headers = {} }) {
  return new Promise(resolve => {
    const fakeReq = req({ method, headers });
    fakeReq.url = url;
    async function* body() { yield Buffer.from('{}'); }
    fakeReq[Symbol.asyncIterator] = body;
    const fakeRes = res();
    fakeRes.done = () => resolve({ status: fakeRes.status, headers: fakeRes.headers,
      json: JSON.parse(String(fakeRes.body || '{}')) });
    app.emit('request', fakeReq, fakeRes);
  });
}

test('relay status reports public demo flags without leaking the token', async () => {
  const app = createRelay({ env: { ...PUBLIC, DEMO_ADMIN_TOKEN: 'secret-key' } });
  const response = await call(app, { url: '/api/status', headers: { host: 'demo.vercel.app' } });
  assert.equal(response.status, 200);
  assert.equal(response.json.publicDemo, true);
  assert.equal(response.json.demoToken, true);
  assert.match(response.json.csrfToken, /^[a-f0-9]{64}$/);
  assert.match(response.headers['set-cookie'], /; Secure/);
  assert.ok(!JSON.stringify(response.json).includes('secret-key'));
  const local = await call(createRelay({ env: {} }),
    { url: '/api/status', headers: { host: '127.0.0.1:8787' }, });
  assert.equal(local.json.publicDemo, false);
  assert.equal(local.json.demoToken, false);
  assert.doesNotMatch(local.headers['set-cookie'], /Secure/);
});

test('relay rejects gated routes with 401 before the body or chain', async () => {
  const app = createRelay({ env: { ...PUBLIC, DEMO_ADMIN_TOKEN: 'secret-key' } });
  const headers = { host: 'demo.vercel.app', origin: 'https://demo.vercel.app' };
  const denied = await call(app, { method: 'POST', url: '/api/vault/submit', headers });
  assert.equal(denied.status, 401);
  assert.deepEqual(denied.json, { error: 'Demo key required.', code: 'demo_token_required' });
  const passed = await call(app, { method: 'POST', url: '/api/vault/submit',
    headers: { ...headers, 'x-demo-token': 'secret-key' } });
  assert.equal(passed.status, 403);
  const open = await call(app, { method: 'POST', url: '/api/vault/requests', headers });
  assert.equal(open.status, 403);
  assert.notEqual(open.json.code, 'demo_token_required');
});
