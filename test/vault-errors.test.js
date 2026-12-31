import assert from 'node:assert/strict';
import test from 'node:test';
import { explainVaultError } from '../server/vault/errors.js';

test('unknown vault failures return a safe rejection with a human hint', () => {
  const circular = {};
  circular.self = circular;
  for (const error of [null, undefined, 'boom', circular, new Error('rpc down')]) {
    const result = explainVaultError(error);
    assert.equal(result.status, 'rejected');
    assert.equal(typeof result.errorName, 'string');
    assert.ok(result.message.length > 0);
    assert.ok(result.hint.length > 0);
    assert.doesNotThrow(() => JSON.stringify(result));
  }
});
