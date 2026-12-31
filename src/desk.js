import { relayPost, relayStatus } from '../server/client.js';
import { asset, address, decimal, sellerName, supportedChain, units } from './core/inputs.js';
import { extractInvoice, sampleInvoice, validateInvoice } from './core/invoice.js';
import { assess, sameContact } from './core/policy.js';
import { appendEvent } from './core/journal.js';
import { openStore } from './core/store.js';
import { practiceNetwork } from './core/practice.js';
import { liveRecords, verifiedClient } from './core/network.js';
import { prepareFunding } from './core/funding.js';
import { dispatch, walletAccount } from './core/wallet.js';
import { reserve, submitReserved, recordReceipt } from './core/settle.js';
import { checkReceipt } from './core/receipts.js';

function liveNetwork() {
  return { ...liveRecords(), prepare: prepareFunding, send: dispatch,
    async preflight(invoice, prepared) {
      const client = await verifiedClient(invoice.chainId);
      if (await walletAccount(invoice.chainId, false) !== prepared.account) throw new Error('Wallet account changed.');
      await client.estimateGas({ ...prepared.transaction, account: prepared.account });
      return await client.getBlockNumber() + 1n;
    },
    async receipt(payment, hash) {
      return checkReceipt(payment, await verifiedClient(payment.chainId), hash);
    }
  };
}

export async function createDesk(mode, options = {}) {
  if (!['practice','testnet'].includes(mode)) throw new Error('Unknown environment.');
  const practice = mode === 'practice';
  const store = options.store ?? await openStore(mode);
  const network = options.network ?? (practice ? practiceNetwork() : liveNetwork());
  const now = options.now ?? Date.now;
  const post = options.post ?? relayPost;
  const intents = new Map();

  async function anchor(digest) {
    if (practice) throw new Error('Practice audit events stay in this browser.');
    const found = (await store.read()).events.find(e => e.digest === digest);
    if (!found) throw new Error('Unknown decision digest.');
    if (found.anchored) return found.anchored;
    const receipt = await post('/api/audit', { digest });
    return store.update(s => {
      s.events.find(e => e.digest === digest).anchored = receipt;
      return receipt;
    });
  }
  // The local journal commits first. HCS outages never reopen a reserved invoice.
  let flushing = false;
  async function flushAudit() {
    if (practice || flushing || !['127.0.0.1','localhost','[::1]'].includes(globalThis.location?.hostname)) return;
    flushing = true;
    try {
      if ((await relayStatus()).audit) {
        for (;;) {
          const pending = (await store.read()).events.filter(event => !event.anchored);
          if (!pending.length) break;
          let progressed = false;
          for (const event of pending) {
            try { await anchor(event.digest); progressed = true; }
            catch { /* Keep this digest pending; other events can still anchor. */ }
          }
          if (!progressed) break;
        }
      }
    } catch { /* Pending events remain available to retry in Activity. */ }
    finally { flushing = false; }
  }
  async function log(type, detail) {
    await store.update(s => { appendEvent(s, type, detail, now()); });
    void flushAudit();
  }
  async function current(invoice, contact) {
    if (!contact) return null;
    try {
      const [records, metadata] = await Promise.all([
        network.resolve({ name: contact.name, chainId: invoice.chainId, token: invoice.token }, contact),
        network.metadata(invoice.chainId, invoice.token)
      ]);
      if (metadata.decimals !== contact.decimals || metadata.symbol !== contact.symbol) return null;
      return records;
    }
    catch { return null; }
  }

  async function saveContact(input) {
    if (input.confirmed !== true) throw new Error('Confirm the seller name through an independent channel.');
    const name = sellerName(input.name), chainId = supportedChain(input.chainId), token = asset(input.token);
    const limit = decimal(input.limit);
    const key = { seller: name, chainId, token };
    const previous = (await store.read()).contacts.find(c => sameContact(c, key));
    const record = await network.resolve({ name, chainId, token }, previous);
    const { symbol, decimals } = await network.metadata(chainId, token);
    units(limit, decimals);
    const saved = { name, chainId, token, address: address(record.address), rawPreference: record.rawPreference,
      symbol, decimals, limit, confirmedAt: new Date(now()).toISOString(), revision: crypto.randomUUID() };
    await store.update(s => {
      const i = s.contacts.findIndex(c => sameContact(c, key));
      if (s.contacts[i]?.revision !== previous?.revision) throw new Error('Seller changed in another tab. Confirm it again.');
      if (i < 0) s.contacts.push(saved);
      else s.contacts[i] = saved;
      appendEvent(s, 'Seller confirmed', name + ' / ' + saved.address + ' / limit ' + limit + ' ' + symbol, now());
    });
    void flushAudit();
    return saved;
  }

  async function removeContact(revision) {
    const state = await store.read();
    const contact = state.contacts.find(c => c.revision === revision);
    if (!contact) throw new Error('Seller was already removed or changed. Refresh and try again.');
    intents.clear();
    await store.update(s => {
      const index = s.contacts.findIndex(c => c.revision === revision);
      if (index < 0) throw new Error('Seller changed in another tab. Refresh and try again.');
      s.contacts.splice(index, 1);
      appendEvent(s, 'Seller removed', contact.name + ' / ' + contact.address, now());
    });
    void flushAudit();
    return contact;
  }

  async function review(raw, selected) {
    intents.clear();
    const invoice = validateInvoice(raw);
    const state = await store.read();
    const contact = selected && state.contacts.find(c => c.revision === selected.revision);
    let result;
    if (contact && !sameContact(contact, invoice)) {
      result = { decision: 'BLOCK', reasons: ['The seller, network or asset differs from the selected contact.'] };
    } else {
      result = assess(invoice, contact, await current(invoice, contact), state.payments);
    }
    result.plan = 'Resolve the verification findings and review again.';
    if (result.decision === 'PAY') {
      try {
        const prepared = await network.prepare(invoice, contact);
        const expiresAt = Math.min(now() + 90_000, prepared.expiresAt ?? Infinity);
        if (expiresAt <= now()) throw new Error('Quote expired. Review again for a fresh quote.');
        const approvalId = crypto.randomUUID();
        intents.set(approvalId, { invoice, contact, prepared, expiresAt });
        Object.assign(result, { plan: prepared.plan, action: prepared.action, approvalId, expiresAt });
      } catch (err) {
        result = { decision: 'ASK', vaultEligible: result.vaultEligible, reasons: [String(err.shortMessage ?? err.message).slice(0, 400)], plan: 'Funding needs attention before approval.' };
      }
    }
    await log(result.decision, invoice.seller + ' / ' + invoice.number + ' / ' + result.reasons.join(' ') + ' ' + result.plan);
    return result;
  }

  async function reconcile(id, suppliedHash) {
    const payment = (await store.read()).payments.find(p => p.id === id);
    if (!payment) throw new Error('Unknown payment attempt.');
    if (!['pending','dispatching'].includes(payment.status)) return payment;
    if (suppliedHash !== undefined && payment.hash && suppliedHash.toLowerCase() !== payment.hash) {
      throw new Error('Supplied hash differs from the hash recorded for this attempt.');
    }
    const hash = (payment.hash ?? suppliedHash)?.toLowerCase();
    const status = await network.receipt(payment, hash);
    const updated = await recordReceipt(store, payment, hash, status);
    void flushAudit();
    return updated;
  }
  async function approve(id) {
    const intent = intents.get(id);
    intents.delete(id);
    if (!intent || intent.expiresAt <= now()) throw new Error('Approval expired or already used. Review again.');
    const { invoice, contact, prepared } = intent;
    const state = await store.read();
    if (state.contacts.find(c => sameContact(c, invoice))?.revision !== contact.revision) {
      throw new Error('Saved seller changed. Review the invoice again.');
    }
    const check = assess(invoice, contact, await current(invoice, contact), state.payments);
    if (check.decision !== 'PAY') {
      await log(check.decision, invoice.seller + ' / ' + invoice.number + ' / ' + check.reasons.join(' '));
      throw new Error(check.reasons.join(' '));
    }
    const height = practice ? 0n : await network.preflight(invoice, prepared);
    const payment = await store.update(s => reserve(s, intent, mode, height, now()));
    void flushAudit();
    if (practice) return payment;
    try {
      const pending = await submitReserved(store, payment, prepared, network.send);
      // Confirmation is independent of wallet submission and can be retried from Activity.
      try { return await reconcile(pending.id); }
      catch { return pending; }
    } finally { void flushAudit(); }
  }
  return {
    snapshot: store.read, saveContact, removeContact, review, approve, reconcile, anchor, sample: sampleInvoice,
    async extract(text, useModel = false) {
      if (!useModel) return extractInvoice(text);
      if (practice) throw new Error('Use the local extractor in practice mode.');
      return validateInvoice((await post('/api/extract', { text })).invoice);
    },
    async agent(name) {
      if (practice) throw new Error('Switch to testnet to resolve an agent.');
      return network.agent(sellerName(name));
    }
  };
}
