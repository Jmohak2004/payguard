import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serveStatic } from '../server/static.js';

async function makeRoot() {
  const root = await mkdtemp(join(tmpdir(), 'payguard-static-'));
  await mkdir(join(root, 'app'), { recursive: true });
  await writeFile(join(root, 'index.html'), '<h1>landing</h1>');
  await writeFile(join(root, 'clip.mp4'), '0123456789');
  await writeFile(join(root, 'app', 'index.html'), '<h1>workspace</h1>');
  return root;
}

function reqRes(path, method = 'GET', extra = {}) {
  const headers = {};
  const req = { method, url: path, headers: extra };
  const res = {
    headers,
    setHeader(name, value) { headers[name.toLowerCase()] = value; },
    end(body) { this.body = body; },
  };
  return { req, res };
}

async function get(root, path) {
  const { req, res } = reqRes(path);
  await serveStatic(req, res, root, path);
  return { res, body: String(res.body || '') };
}

async function fails(root, path) {
  const { req, res } = reqRes(path);
  await assert.rejects(() => serveStatic(req, res, root, path),
    error => error.status === 404);
}

test('root path serves the landing page', async () => {
  const root = await makeRoot();
  const { res, body } = await get(root, '/');
  assert.match(res.headers['content-type'], /text\/html/);
  assert.match(body, /landing/);
});

test('app paths serve the workspace page', async () => {
  const root = await makeRoot();
  for (const path of ['/app', '/app/']) {
    const { body } = await get(root, path);
    assert.match(body, /workspace/);
  }
});

test('fingerprint assets are cached as immutable while pages stay uncached', async () => {
  const root = await makeRoot();
  await mkdir(join(root, 'assets'), { recursive: true });
  await writeFile(join(root, 'assets', 'app-abc123.js'), 'export {};');
  const asset = await get(root, '/assets/app-abc123.js');
  assert.equal(asset.res.headers['cache-control'], 'public, max-age=31536000, immutable');
  const page = await get(root, '/');
  assert.equal(page.res.headers['cache-control'], undefined);
});

test('single byte ranges serve partial media with 206 and reject impossible spans', async () => {
  const root = await makeRoot();
  async function ranged(range, method = 'GET') {
    const { req, res } = reqRes('/clip.mp4', method, { range });
    await serveStatic(req, res, root, '/clip.mp4');
    return { res, body: String(res.body ?? '') };
  }
  for (const [range, status, contentRange, body] of [
    ['bytes=2-5', 206, 'bytes 2-5/10', '2345'],
    ['bytes=7-', 206, 'bytes 7-9/10', '789'],
    ['bytes=-3', 206, 'bytes 7-9/10', '789'],
    ['bytes=8-50', 206, 'bytes 8-9/10', '89'],
    ['bytes=0-1,4-5', 200, undefined, '0123456789'],
    ['items=0-1', 200, undefined, '0123456789'],
  ]) {
    const { res, body: data } = await ranged(range);
    assert.equal(res.statusCode ?? 200, status, range);
    assert.equal(res.headers['content-range'], contentRange, range);
    assert.equal(res.headers['accept-ranges'], 'bytes');
    assert.equal(data, body, range);
    assert.equal(res.headers['content-length'], String(body.length));
  }
  const head = await ranged('bytes=0-3', 'HEAD');
  assert.equal(head.res.statusCode, 206);
  assert.equal(head.res.body, undefined);
  for (const range of ['bytes=10-', 'bytes=6-2', 'bytes=abc', 'bytes=-0', 'bytes=-']) {
    const { req, res } = reqRes('/clip.mp4', 'GET', { range });
    await assert.rejects(serveStatic(req, res, root, '/clip.mp4'), error => error.status === 416, range);
  }
});

test('responses declare their exact length and HEAD returns no body', async () => {
  const root = await makeRoot();
  const { req, res } = reqRes('/', 'HEAD');
  await serveStatic(req, res, root, '/');
  assert.equal(res.headers['content-length'], String('<h1>landing</h1>'.length));
  assert.equal(res.body, undefined);
  const full = await get(root, '/');
  assert.equal(full.res.headers['content-length'], String(Buffer.byteLength(full.body)));
});

test('traversal, dotfiles and unknown paths still 404', async () => {
  const root = await makeRoot();
  await fails(root, '/..%2Fsecret');
  await fails(root, '/.env');
  await fails(root, '/app/../index.html');
  await fails(root, '/missing/');
  await fails(root, '/nope.html');
});
