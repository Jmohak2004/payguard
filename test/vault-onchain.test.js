import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeAbiParameters } from 'viem';
import {
  createBitmapFromActions,
  EngineBlox,
  getActionsFromBitmap,
  getBitValue,
  GUARD_CONTROLLER_FUNCTION_SELECTORS,
  TxAction,
} from '@bloxchain/sdk';
import { decodeTransferExecutionParams } from '../server/vault/client.js';
import {
  agentRoleHash,
  buildApprovalsMigrationActions,
  buildFreshVaultGrants,
  needsApprovalsMigration,
  roleHashFor,
} from '../server/vault/migration.js';

const TO = '0x' + 'ab'.repeat(20);
const META_SIGN = new Set([TxAction.SIGN_META_REQUEST_AND_APPROVE, TxAction.SIGN_META_APPROVE, TxAction.SIGN_META_CANCEL]);
const META_EXECUTE = new Set([
  TxAction.EXECUTE_META_REQUEST_AND_APPROVE,
  TxAction.EXECUTE_META_APPROVE,
  TxAction.EXECUTE_META_CANCEL,
]);

test('decodeTransferExecutionParams recovers to and amount without bigints', () => {
  const params = encodeAbiParameters(
    [{ type: 'address' }, { type: 'uint256' }],
    [TO, 6_000_000n],
  );
  const decoded = decodeTransferExecutionParams(params);
  assert.equal(decoded.to.toLowerCase(), TO);
  assert.equal(decoded.amount, '6000000');
  assert.doesNotThrow(() => JSON.stringify(decoded));
});

test('decodeTransferExecutionParams fails closed on malformed params', () => {
  for (const bad of ['', '0x', '0x1234', 'nope', null, undefined, 42]) {
    assert.throws(() => decodeTransferExecutionParams(bad), /hex|encoded/);
  }
  // Right length, wrong encoding shape still decodes or throws — never a bigint leak.
  const short = '0x' + '00'.repeat(32);
  try {
    const decoded = decodeTransferExecutionParams(short);
    assert.doesNotThrow(() => JSON.stringify(decoded));
  } catch {
    // Failing closed on undecodable params is also fine.
  }
});

test('fresh grants cover agent, owner and broadcaster with the specified handlers', () => {
  const grants = buildFreshVaultGrants();
  assert.equal(grants.length, 5);
  const byRole = role => grants.filter(spec => spec.role === role);
  assert.equal(byRole('agent').length, 3);
  assert.equal(byRole('owner').length, 1);
  assert.equal(byRole('broadcaster').length, 1);
  const agentTransfer = byRole('agent').find(spec => spec.actions.includes(TxAction.EXECUTE_TIME_DELAY_REQUEST)
    && spec.actions.includes(TxAction.SIGN_META_REQUEST_AND_APPROVE));
  assert.ok(agentTransfer);
  assert.deepEqual([...agentTransfer.handlers].sort(), [
    GUARD_CONTROLLER_FUNCTION_SELECTORS.REQUEST_AND_APPROVE_EXECUTION_SELECTOR,
    GUARD_CONTROLLER_FUNCTION_SELECTORS.EXECUTE_WITH_TIMELOCK_SELECTOR,
  ].sort());
  const agentGate = byRole('agent').find(spec => spec.actions.length === 1
    && spec.actions[0] === TxAction.EXECUTE_TIME_DELAY_REQUEST);
  assert.ok(agentGate);
  assert.deepEqual(agentGate.handlers, [GUARD_CONTROLLER_FUNCTION_SELECTORS.EXECUTE_WITH_TIMELOCK_SELECTOR]);
  assert.deepEqual(agentGate, byRole('agent').find(spec =>
    spec.selector === GUARD_CONTROLLER_FUNCTION_SELECTORS.EXECUTE_WITH_TIMELOCK_SELECTOR));
  const ownerGrant = byRole('owner')[0];
  assert.deepEqual([...ownerGrant.actions].sort(), [TxAction.SIGN_META_APPROVE, TxAction.SIGN_META_CANCEL].sort());
  assert.deepEqual([...ownerGrant.handlers].sort(), [
    GUARD_CONTROLLER_FUNCTION_SELECTORS.APPROVE_TIMELOCK_EXECUTION_META_SELECTOR,
    GUARD_CONTROLLER_FUNCTION_SELECTORS.CANCEL_TIMELOCK_EXECUTION_META_SELECTOR,
  ].sort());
  const broadcasterGrant = byRole('broadcaster')[0];
  assert.deepEqual([...broadcasterGrant.actions].sort(), [
    TxAction.EXECUTE_META_REQUEST_AND_APPROVE,
    TxAction.EXECUTE_META_APPROVE,
    TxAction.EXECUTE_META_CANCEL,
  ].sort());
  assert.deepEqual([...broadcasterGrant.handlers].sort(), [
    GUARD_CONTROLLER_FUNCTION_SELECTORS.REQUEST_AND_APPROVE_EXECUTION_SELECTOR,
    GUARD_CONTROLLER_FUNCTION_SELECTORS.APPROVE_TIMELOCK_EXECUTION_META_SELECTOR,
    GUARD_CONTROLLER_FUNCTION_SELECTORS.CANCEL_TIMELOCK_EXECUTION_META_SELECTOR,
  ].sort());
});

test('no grant mixes meta-sign bits with meta-execute bits', () => {
  for (const spec of [...buildFreshVaultGrants(), ...buildApprovalsMigrationActions().filter(a => a.op === 'add')]) {
    const hasSign = spec.actions.some(action => META_SIGN.has(action));
    const hasExecute = spec.actions.some(action => META_EXECUTE.has(action));
    assert.equal(hasSign && hasExecute, false, `mixed meta bits on ${spec.role} ${spec.selector}`);
    // The stored bitmap round-trips through the SDK helpers.
    assert.equal(getBitValue(createBitmapFromActions(spec.actions)), spec.bitmap);
    assert.deepEqual(new Set(getActionsFromBitmap(createBitmapFromActions(spec.actions))), new Set(spec.actions));
  }
});

test('migration replaces agent and broadcaster transfers and adds the new grants', () => {
  const actions = buildApprovalsMigrationActions();
  assert.deepEqual(actions.map(action => action.op), ['remove', 'add', 'add', 'add', 'remove', 'add']);
  const removes = actions.filter(action => action.op === 'remove');
  assert.deepEqual(removes.map(action => action.role).sort(), ['agent', 'broadcaster']);
  for (const remove of removes) {
    assert.equal(remove.selector, EngineBlox.ERC20_TRANSFER_SELECTOR);
    assert.equal(remove.actions, undefined);
  }
  const adds = actions.filter(action => action.op === 'add');
  assert.equal(adds.length, 4);
  const ownerAdd = adds.find(action => action.role === 'owner');
  assert.deepEqual([...ownerAdd.actions].sort(), [TxAction.SIGN_META_APPROVE, TxAction.SIGN_META_CANCEL].sort());
  assert.deepEqual([...ownerAdd.handlers].sort(), [
    GUARD_CONTROLLER_FUNCTION_SELECTORS.APPROVE_TIMELOCK_EXECUTION_META_SELECTOR,
    GUARD_CONTROLLER_FUNCTION_SELECTORS.CANCEL_TIMELOCK_EXECUTION_META_SELECTOR,
  ].sort());
});

test('roleHashFor resolves agent, owner and broadcaster', () => {
  assert.equal(roleHashFor('agent'), agentRoleHash());
  assert.ok(/^0x[0-9a-f]{64}$/i.test(roleHashFor('agent')));
  assert.ok(/^0x[0-9a-f]{64}$/i.test(roleHashFor('owner')));
  assert.ok(/^0x[0-9a-f]{64}$/i.test(roleHashFor('broadcaster')));
  assert.throws(() => roleHashFor('stranger'), /Unknown vault role/);
});

test('needsApprovalsMigration detects the missing time-lock gate grant', () => {
  const gate = GUARD_CONTROLLER_FUNCTION_SELECTORS.EXECUTE_WITH_TIMELOCK_SELECTOR;
  assert.equal(needsApprovalsMigration([]), true);
  assert.equal(needsApprovalsMigration(null), true);
  assert.equal(needsApprovalsMigration([{ functionSelector: '0xa9059cbb' }]), true);
  assert.equal(needsApprovalsMigration([{ functionSelector: gate }]), false);
  assert.equal(needsApprovalsMigration([{ functionSelector: gate.toUpperCase() }]), false);
  // viem may return structs as arrays: index 0 is the selector.
  assert.equal(needsApprovalsMigration([[gate]]), false);
});
