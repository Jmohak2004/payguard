import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeDeploymentRecord } from '../server/vault/migration.js';

const PREV = {
  chainId: 11155111,
  vault: '0x' + 'ab'.repeat(20),
  token: '0x' + 'cd'.repeat(20),
  mint: { txHash: '0xmint', explorerUrl: 'https://x/mint' },
  guardBatch: { token: '0x' + 'cd'.repeat(20), txHash: '0xguard', explorerUrl: 'https://x/guard' },
  roleBatch: { agent: '0x' + 'ef'.repeat(20), txHash: '0xrole', explorerUrl: 'https://x/role' },
  approvalsMigration: { txHash: '0xmig', explorerUrl: 'https://x/mig' },
  demo: { note: 'keep me' },
  agentFunding: { txHash: '0xfund' },
  updatedAt: '2020-01-01T00:00:00.000Z',
};

test('skipped steps keep previous values and refresh updatedAt', () => {
  const merged = mergeDeploymentRecord(PREV, {
    chainId: 11155111,
    vault: PREV.vault,
    token: PREV.token,
    mint: null,
    guardBatch: null,
    roleBatch: null,
    approvalsMigration: null,
    updatedAt: '2026-01-01T00:00:00.000Z',
  });
  assert.deepEqual(merged.mint, PREV.mint);
  assert.deepEqual(merged.guardBatch, PREV.guardBatch);
  assert.deepEqual(merged.roleBatch, PREV.roleBatch);
  assert.deepEqual(merged.approvalsMigration, PREV.approvalsMigration);
  assert.equal(merged.updatedAt, '2026-01-01T00:00:00.000Z');
});

test('unknown top-level keys are preserved', () => {
  const merged = mergeDeploymentRecord(PREV, {
    vault: PREV.vault,
    mint: null,
    guardBatch: null,
    roleBatch: null,
    approvalsMigration: null,
  });
  assert.deepEqual(merged.demo, PREV.demo);
  assert.deepEqual(merged.agentFunding, PREV.agentFunding);
});

test('new values overwrite previous step values', () => {
  const fresh = { txHash: '0xnew', explorerUrl: 'https://x/new' };
  const merged = mergeDeploymentRecord(PREV, { mint: fresh });
  assert.deepEqual(merged.mint, fresh);
  assert.deepEqual(merged.guardBatch, PREV.guardBatch);
});

test('null previous without new values stays null and does not crash', () => {
  const merged = mergeDeploymentRecord(null, { vault: '0x1', mint: null });
  assert.equal(merged.mint, null);
  assert.equal(merged.vault, '0x1');
  assert.ok(merged.updatedAt);
});
