import assert from 'node:assert/strict';
import test from 'node:test';
import { relayPost, relayStatus } from '../server/client.js';

const csrfToken = 'a'.repeat(64);

test('relay client refuses unknown routes before any request', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw new Error('no network'); };
  try {
    await assert.rejects(relayPost('/api/unknown', {}), /Unknown local relay route/);
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = original;
  }
});

test('relay client reports unreadable responses and preserves structured error codes', async () => {
  const original = globalThis.fetch;
  const responses = [
    Response.json({ audit: false, csrfToken }),
    new Response('<html>bad gateway</html>', { status: 502, headers: { 'content-type': 'text/html' } }),
    Response.json({ error: 'Extraction failed', code: 'extract_failed' }, { status: 422 }),
  ];
  const seen = [];
  globalThis.fetch = async (url, init) => {
    seen.push({ url, init });
    return responses.shift();
  };
  try {
    const status = await relayStatus();
    assert.equal(status.csrfToken, csrfToken);
    await assert.rejects(relayPost('/api/extract', { text: 'x' }), /unreadable response/);
    await assert.rejects(relayPost('/api/extract', { text: 'x' }),
      error => error.message === 'Extraction failed' && error.code === 'extract_failed');
    assert.equal(seen[1].init.headers['x-payguard-token'], csrfToken);
    assert.equal(seen[1].init.body, '{"text":"x"}');
  } finally {
    globalThis.fetch = original;
  }
});
