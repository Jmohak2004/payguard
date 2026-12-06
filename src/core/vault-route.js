/** Pure PayGuard-decision → vault-action routing. No I/O; browser- and node-safe. */
import { decimal } from './inputs.js';

function parts(value) {
  const [whole, fraction = ''] = decimal(value).split('.');
  return { whole: whole.replace(/^0+(?=\d)/, ''), fraction: fraction.replace(/0+$/, '') };
}

/** Exact decimal-string comparison without float math. @returns {-1|0|1} */
export function compareAmounts(left, right) {
  const a = parts(left);
  const b = parts(right);
  if (a.whole.length !== b.whole.length) return a.whole.length < b.whole.length ? -1 : 1;
  if (a.whole !== b.whole) return a.whole < b.whole ? -1 : 1;
  const length = Math.max(a.fraction.length, b.fraction.length);
  const af = a.fraction.padEnd(length, '0');
  const bf = b.fraction.padEnd(length, '0');
  if (af === bf) return 0;
  return af < bf ? -1 : 1;
}

/**
 * Route a PayGuard decision to a vault action. Throws (fail closed) on
 * unknown decisions or invalid amounts.
 * @param {{decision: 'PAY'|'ASK'|'BLOCK', amount: string, autoLimit: string}} route
 * @returns {{action: 'execute'|'request'|'none', reason: string}}
 */
export function routeDecision({ decision, amount, autoLimit }) {
  if (!['PAY', 'ASK', 'BLOCK'].includes(decision)) {
    throw new Error('Unknown decision. Refusing to touch the vault.');
  }
  const value = decimal(amount);
  const cap = decimal(autoLimit);
  if (decision === 'BLOCK') return { action: 'none', reason: 'Blocked invoices never touch the chain.' };
  if (decision === 'ASK') return { action: 'request', reason: 'Needs a human broadcast from the vault.' };
  if (compareAmounts(value, cap) <= 0) {
    return { action: 'execute', reason: 'Within the vault auto-limit; the relay broadcasts immediately.' };
  }
  return { action: 'request', reason: 'Above the vault auto-limit; stored for human approval.' };
}
