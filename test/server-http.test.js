import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { get, request } from 'node:http';
import { mkdtemp, rm, writeFile, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRelay } from '../server/index.js';

async function fixture(t, root) {
  const app = createRelay({ env: {}, root });
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  t.after(() => new Promise(resolve => app.close(resolve)));
  const origin = 'http://127.0.0.1:' + app.address().port;
  const status = await fetch(origin + '/api/status');
  const cookie = status.headers.get('set-cookie').split(';')[0];
  const data = await status.json();
  const post = (path, body, extra) => fetch(origin + path, { method: 'POST', headers: {
    origin, cookie, 'x-payguard-token': data.csrfToken, 'content-type': 'application/json', ...extra,
  }, body });
  return { origin, data, cookie, post };
}

test('relay requires exact local Host and Origin, session cookie and paired request token', async t => {
  const { origin, data, post } = await fixture(t);
  assert.deepEqual([data.extraction, data.audit, data.uniswap], [false, false, false]);
  const hostStatus = await new Promise((resolve, reject) => {
    get(origin + '/api/status', { headers: { host: 'outside.invalid' } }, response => {
      response.resume();
      resolve(response.statusCode);
    }).on('error', reject);
  });
  assert.equal(hostStatus, 403);
  for (const extra of [{ origin: 'https://elsewhere.invalid' }, { cookie: '' },
    { 'x-payguard-token': '0'.repeat(64) }, { origin: 'null' }]) {
    assert.equal((await post('/api/extract', '{"text":"invoice"}', extra)).status, 403);
  }
  assert.equal((await post('/api/extract', '{"text":"invoice"}')).status, 503);
  assert.throws(() => createRelay({ env: { PAYGUARD_UI_ORIGIN: 'https://external.invalid' } }));
});

test('relay enforces method, payload size, JSON and content type', async t => {
  const { origin, post } = await fixture(t);
  assert.equal((await fetch(origin + '/api/extract')).status, 405);
  assert.equal((await post('/api/status', '{}')).status, 405);
  assert.equal((await post('/api/invalid', '{}')).status, 404);
  assert.equal((await post('/api/extract', '{')).status, 400);
  assert.equal((await post('/api/extract', '{}', { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await post('/api/extract', 'a'.repeat(70_000))).status, 413);
});

test('rate limiting answers 429 with a Retry-After hint', async t => {
  const { post } = await fixture(t);
  for (let i = 0; i < 40; i++) assert.equal((await post('/api/extract', '{"text":"invoice"}')).status, 503);
  const limited = await post('/api/extract', '{"text":"invoice"}');
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get('retry-after'), '60');
});

test('declared oversized bodies are rejected before the body is read', async t => {
  const { origin, data, cookie } = await fixture(t);
  const status = await new Promise((resolve, reject) => {
    const req = request(origin + '/api/extract', { method: 'POST', headers: {
      origin, cookie, 'x-payguard-token': data.csrfToken, 'content-type': 'application/json',
      'content-length': '70000',
    }});
    req.on('response', response => { response.resume(); resolve(response.statusCode); });
    req.on('error', reject);
    req.end();
  });
  assert.equal(status, 413);
});

test('serves built files and rejects hidden files and symlinks outside dist', async t => {
  const root = await mkdtemp(join(tmpdir(), 'payguard-site-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'index.html'), '<main>PayGuard</main>');
  await writeFile(join(root, '.env'), 'test');
  await symlink(new URL('../package.json', import.meta.url).pathname, join(root, 'escape.json'));
  const { origin } = await fixture(t, root);
  const response = await fetch(origin);
  assert.equal(await response.text(), '<main>PayGuard</main>');
  assert.ok(response.headers.get('content-security-policy').includes("frame-ancestors 'none'"));
  assert.equal((await fetch(origin + '/.env')).status, 404);
  assert.equal((await fetch(origin + '/escape.json')).status, 404);
});
