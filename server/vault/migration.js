/** On-chain approval permission specs for the PayGuard vault (fresh setup + migration). */
import { keccak256, toHex } from 'viem';
import { createBitmapFromActions, EngineBlox, getBitValue, GUARD_CONTROLLER_FUNCTION_SELECTORS, TxAction } from '@bloxchain/sdk';

export const AGENT_ROLE_NAME = 'AGENT_SIGNER';

/** Role hash for the dedicated agent signer role. */
export function agentRoleHash() {
  return keccak256(toHex(AGENT_ROLE_NAME));
}

const SELECTORS = {
  erc20Transfer: () => EngineBlox.ERC20_TRANSFER_SELECTOR,
  requestAndApprove: () => GUARD_CONTROLLER_FUNCTION_SELECTORS.REQUEST_AND_APPROVE_EXECUTION_SELECTOR,
  executeWithTimeLock: () => GUARD_CONTROLLER_FUNCTION_SELECTORS.EXECUTE_WITH_TIMELOCK_SELECTOR,
  approveMeta: () => GUARD_CONTROLLER_FUNCTION_SELECTORS.APPROVE_TIMELOCK_EXECUTION_META_SELECTOR,
  cancelMeta: () => GUARD_CONTROLLER_FUNCTION_SELECTORS.CANCEL_TIMELOCK_EXECUTION_META_SELECTOR,
};

/** Meta-sign bits (3,4,5) and meta-execute bits (6,7,8): never mixed in one grant. */
const META_SIGN_BITS = new Set([
  TxAction.SIGN_META_REQUEST_AND_APPROVE,
  TxAction.SIGN_META_APPROVE,
  TxAction.SIGN_META_CANCEL,
]);
const META_EXECUTE_BITS = new Set([
  TxAction.EXECUTE_META_REQUEST_AND_APPROVE,
  TxAction.EXECUTE_META_APPROVE,
  TxAction.EXECUTE_META_CANCEL,
]);

function grant(role, selector, actions, handlers) {
  const seen = new Set(actions);
  const mixesMeta =
    actions.some(action => META_SIGN_BITS.has(action)) && actions.some(action => META_EXECUTE_BITS.has(action));
  if (mixesMeta) {
    throw new Error('A permission may not mix meta-sign bits with meta-execute bits.');
  }
  return {
    role,
    selector,
    actions: [...seen],
    handlers: [...handlers],
    bitmap: getBitValue(createBitmapFromActions(actions)),
  };
}

/**
 * Grant specs every vault needs (fresh role batch):
 * a) AGENT_SIGNER on ERC20_TRANSFER [SIGN_META_REQUEST_AND_APPROVE, EXECUTE_TIME_DELAY_REQUEST]
 *    handlers [REQUEST_AND_APPROVE, EXECUTE_WITH_TIMELOCK], plus the EXECUTE_WITH_TIMELOCK
 *    gate grant and the kept REQUEST_AND_APPROVE gate grant;
 * b) OWNER_ROLE on ERC20_TRANSFER [SIGN_META_APPROVE, SIGN_META_CANCEL]
 *    handlers [APPROVE_META, CANCEL_META];
 * c) BROADCASTER_ROLE on ERC20_TRANSFER
 *    [EXECUTE_META_REQUEST_AND_APPROVE, EXECUTE_META_APPROVE, EXECUTE_META_CANCEL]
 *    handlers [REQUEST_AND_APPROVE, APPROVE_META, CANCEL_META].
 * Pure: no network, no wallet. Resolve role hashes with roleHashFor().
 * @returns {Array<{role: 'agent'|'owner'|'broadcaster', selector: string, actions: number[], handlers: string[], bitmap: number}>}
 */
export function buildFreshVaultGrants() {
  return [
    grant('agent', SELECTORS.erc20Transfer(),
      [TxAction.SIGN_META_REQUEST_AND_APPROVE, TxAction.EXECUTE_TIME_DELAY_REQUEST],
      [SELECTORS.requestAndApprove(), SELECTORS.executeWithTimeLock()]),
    grant('agent', SELECTORS.executeWithTimeLock(),
      [TxAction.EXECUTE_TIME_DELAY_REQUEST],
      [SELECTORS.executeWithTimeLock()]),
    grant('agent', SELECTORS.requestAndApprove(),
      [TxAction.SIGN_META_REQUEST_AND_APPROVE],
      [SELECTORS.requestAndApprove()]),
    grant('owner', SELECTORS.erc20Transfer(),
      [TxAction.SIGN_META_APPROVE, TxAction.SIGN_META_CANCEL],
      [SELECTORS.approveMeta(), SELECTORS.cancelMeta()]),
    grant('broadcaster', SELECTORS.erc20Transfer(),
      [TxAction.EXECUTE_META_REQUEST_AND_APPROVE, TxAction.EXECUTE_META_APPROVE, TxAction.EXECUTE_META_CANCEL],
      [SELECTORS.requestAndApprove(), SELECTORS.approveMeta(), SELECTORS.cancelMeta()]),
  ];
}

/**
 * One owner-signed role batch that migrates an existing vault to the on-chain
 * approval workflow: replace (REMOVE then ADD) the AGENT_SIGNER and
 * BROADCASTER ERC20_TRANSFER grants (ResourceAlreadyExists on plain ADD),
 * add the agent EXECUTE_WITH_TIMELOCK gate grant and the OWNER_ROLE grant.
 * Pure: no network, no wallet.
 * @returns {Array<{op: 'add'|'remove', role: 'agent'|'owner'|'broadcaster', selector: string, actions?: number[], handlers?: string[], bitmap?: number}>}
 */
export function buildApprovalsMigrationActions() {
  return [
    { op: 'remove', role: 'agent', selector: SELECTORS.erc20Transfer() },
    { ...grant('agent', SELECTORS.erc20Transfer(),
      [TxAction.SIGN_META_REQUEST_AND_APPROVE, TxAction.EXECUTE_TIME_DELAY_REQUEST],
      [SELECTORS.requestAndApprove(), SELECTORS.executeWithTimeLock()]), op: 'add' },
    { ...grant('agent', SELECTORS.executeWithTimeLock(),
      [TxAction.EXECUTE_TIME_DELAY_REQUEST],
      [SELECTORS.executeWithTimeLock()]), op: 'add' },
    { ...grant('owner', SELECTORS.erc20Transfer(),
      [TxAction.SIGN_META_APPROVE, TxAction.SIGN_META_CANCEL],
      [SELECTORS.approveMeta(), SELECTORS.cancelMeta()]), op: 'add' },
    { op: 'remove', role: 'broadcaster', selector: SELECTORS.erc20Transfer() },
    { ...grant('broadcaster', SELECTORS.erc20Transfer(),
      [TxAction.EXECUTE_META_REQUEST_AND_APPROVE, TxAction.EXECUTE_META_APPROVE, TxAction.EXECUTE_META_CANCEL],
      [SELECTORS.requestAndApprove(), SELECTORS.approveMeta(), SELECTORS.cancelMeta()]), op: 'add' },
  ];
}

/**
 * Whether an existing vault still needs the approvals migration: true when the
 * agent role has no grant for EXECUTE_WITH_TIMELOCK_SELECTOR.
 * @param {Array<{functionSelector?: string, 0?: string}>} permissions rows from getActiveRolePermissions.
 */
export function needsApprovalsMigration(permissions) {
  const wanted = SELECTORS.executeWithTimeLock().toLowerCase();
  if (!Array.isArray(permissions)) return true;
  return !permissions.some(entry => {
    const selector = entry?.functionSelector ?? entry?.[0];
    return typeof selector === 'string' && selector.toLowerCase() === wanted;
  });
}

/**
 * Merge a fresh deployment record over the previous deployments/sepolia.json
 * contents. Pure: no I/O. Step keys (mint, guardBatch, roleBatch,
 * approvalsMigration) keep their previous value when the current run skipped
 * the step (null/undefined); unknown top-level keys (e.g. demo,
 * approvalsMigration extras, agentFunding) are preserved; every other
 * current-run key overwrites; updatedAt is refreshed.
 * @param {object|null} previous parsed previous file contents (or null)
 * @param {object} current what this run actually did (skipped steps are null/undefined)
 * @returns {object} merged record to write
 */
export function mergeDeploymentRecord(previous, current) {
  const prev = previous && typeof previous === 'object' && !Array.isArray(previous) ? previous : {};
  const cur = current && typeof current === 'object' && !Array.isArray(current) ? current : {};
  const merged = { ...prev };
  for (const [key, value] of Object.entries(cur)) {
    if (value === undefined) continue;
    merged[key] = value;
  }
  for (const key of ['mint', 'guardBatch', 'roleBatch', 'approvalsMigration']) {
    if (merged[key] == null && prev[key] != null) merged[key] = prev[key];
  }
  merged.updatedAt = typeof cur.updatedAt === 'string' && cur.updatedAt ? cur.updatedAt : new Date().toISOString();
  return merged;
}

/**
 * Resolve a grant's role key to its on-chain role hash.
 * @param {'agent'|'owner'|'broadcaster'} role
 */
export function roleHashFor(role) {
  if (role === 'agent') return agentRoleHash();
  if (role === 'owner') return EngineBlox.OWNER_ROLE;
  if (role === 'broadcaster') return EngineBlox.BROADCASTER_ROLE;
  throw new Error('Unknown vault role.');
}
