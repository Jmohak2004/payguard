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
  await writeFile(join(root, 'app', 'index.html'), '<h1>workspace</h1>');
  return root;
}

function reqRes(path, method = 'GET') {
  const headers = {};
  const req = { method, url: path };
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
