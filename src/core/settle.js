import { appendEvent } from './journal.js';
import { invoiceKey, preventsRetry, sameContact } from './policy.js';
import { units } from './inputs.js';

export function reserve(state, intent, mode, firstBlock, now) {
  const { invoice, contact, prepared, expiresAt } = intent;
  if (expiresAt <= now) throw new Error('Approval expired. Review the invoice again.');
  if (state.contacts.find(c => sameContact(c, invoice))?.revision !== contact.revision) {
    throw new Error('Saved seller changed. Review the invoice again.');
  }
  const key = invoiceKey(invoice);
  if (state.payments.some(p => p.key === key && preventsRetry(p))) throw new Error('This invoice is already reserved or paid.');
  if (mode === 'testnet') {
    const { transaction, account, action, fundingUnits } = prepared;
    if (!transaction || typeof account !== 'string' || !account) {
      throw new Error('Payment plan is incomplete. Review the invoice again.');
    }
    if (action === 'fund' && fundingUnits === undefined) {
      throw new Error('Funding plan is incomplete. Review the invoice again.');
    }
  }
  const payment = { ...invoice, id: crypto.randomUUID(), key, symbol: contact.symbol,
    baseUnits: units(invoice.amount, contact.decimals).toString(), action: prepared.action,
    createdAt: new Date(now).toISOString(), status: mode === 'practice' ? 'simulated' : 'dispatching' };
  if (mode === 'testnet') {
    payment.transaction = { ...prepared.transaction, value: prepared.transaction.value.toString() };
    payment.account = prepared.account;
    if (prepared.action === 'fund') payment.fundingUnits = prepared.fundingUnits.toString();
    payment.firstBlock = firstBlock.toString();
  }
  state.payments.push(payment);
  appendEvent(state, payment.status, invoice.seller + ' / ' + invoice.number + ' / ' + prepared.plan, now);
  return payment;
}

export async function submitReserved(store, payment, prepared, send) {
  let hash;
  try {
    hash = await send(prepared.transaction, prepared.account);
    if (!/^0x[a-f0-9]{64}$/i.test(hash)) throw new Error('Wallet did not return a transaction hash.');
  } catch (error) {
    const cancelled = error?.code === 4001 || error?.beforeSend;
    await store.update(state => {
      const row = state.payments.find(p => p.id === payment.id);
      if (row.status !== 'dispatching' || row.hash) return;
      if (cancelled) row.status = 'cancelled';
      appendEvent(state, cancelled ? 'Wallet request cancelled' : 'Wallet outcome unknown', row.key);
    });
    if (cancelled) throw new Error('Wallet request cancelled. Review again to retry.');
    throw new Error('Wallet outcome is unknown. Find the transaction in wallet history and reconcile it in Activity.');
  }
  return store.update(state => {
    const row = state.payments.find(p => p.id === payment.id);
    if (row.status !== 'dispatching') return row;
    row.hash = hash.toLowerCase();
    row.status = 'pending';
    appendEvent(state, 'Submitted', row.key + ' / ' + hash);
    return row;
  });
}

export async function recordReceipt(store, payment, hash, status) {
  return store.update(state => {
    const row = state.payments.find(p => p.id === payment.id);
    if (state.payments.some(p => p.id !== row.id && p.chainId === row.chainId && p.hash === hash)) {
      throw new Error('Receipt already belongs to another attempt.');
    }
    if (!['pending','dispatching'].includes(row.status)) return row;
    if (row.hash && row.hash !== hash) throw new Error('A different receipt is associated with this attempt.');
    row.status = status;
    row.hash = hash;
    appendEvent(state, status, row.key + ' / ' + hash);
    return row;
  });
}
