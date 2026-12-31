import './theme.css';
import {clearBatch, renderBatch, setupBatch} from './batch.js';
import {readInvoiceFile} from '../core/batch.js';
import {invoiceTemplate} from '../core/invoice.js';
import {createDesk} from '../desk.js';
import {relayPost, relayStatus} from '../../server/client.js';
import {byId, fields, note, showView} from './elements.js';
import {chosenContact, renderContacts} from './contacts.js';
import {announceVaultResult, clearVault, exportActivity, exportPayments, renderActivity, renderVaultRequests, vaultHost} from './activity.js';
import {renderReceipt, renderReview, stopExpiryTimer} from './review.js';

let desk;
let snapshot;
let mode = 'practice';
let busy = false;

async function refresh() {
  const currentDesk = desk;
  const latest = await currentDesk.snapshot();
  if (desk !== currentDesk) return;
  snapshot = latest;
  renderBatch(snapshot);
  renderContacts(snapshot.contacts, removeSeller);
  refreshActivity();
  await refreshVault();
}

function removeSeller(contact) {
  return perform(async () => {
    await desk.removeContact(contact.revision);
    clearReview();
    byId('seller-search').value = '';
    await refresh();
    note('Seller removed. Save and confirm the seller again before paying its invoices.');
  });
}

function refreshActivity() {
  renderActivity(snapshot, mode, (id, hash) => perform(async () => {
    const payment = await desk.reconcile(id, hash);
    await refresh();
    note('Payment status updated to ' + payment.status + '.');
  }), digest => perform(async () => {
    await desk.anchor(digest);
    await refresh();
    note('Audit digest anchored to Hedera Consensus Service.');
  }));
}

async function vaultAvailable() {
  if (mode !== 'testnet') return false;
  try {
    return (await relayStatus()).vault === true;
  } catch {
    return false;
  }
}

async function vaultActions(invoice) {
  if (invoice.chainId !== 11155111 || invoice.token === 'native' || !await vaultAvailable()) return undefined;
  try {
    const status = await relayPost('/api/vault/status', {});
    if (!status.enabled || status.token?.toLowerCase() !== invoice.token.toLowerCase()) return undefined;
    return { submit: payload => relayPost('/api/vault/submit', payload) };
  } catch {
    return undefined;
  }
}

async function refreshVault(announce) {
  if (!await vaultAvailable()) {
    clearVault();
    return;
  }
  try {
    const live = renderVaultRequests(vaultHost(), await relayPost('/api/vault/requests', {}), decideVault);
    if (announce) announceVaultResult(live, announce);
  } catch {
    clearVault();
  }
}

function decideVault(id, kind) {
  return perform(async () => {
    await refreshVault(await relayPost('/api/vault/' + kind, { id }));
  });
}

async function perform(action) {
  if (busy) return;
  busy = true;
  const controls = [...document.querySelectorAll('button, select, input, textarea')].filter(node => !node.disabled);
  controls.forEach(node => { node.disabled = true; });
  note('');
  try {
    await action();
  } catch (error) {
    note(error instanceof Error ? error.message : 'The operation could not be completed.', true);
  } finally {
    controls.forEach(node => { node.disabled = false; });
    busy = false;
  }
}

byId('seller-search').addEventListener('input', () => {
  if (snapshot && !busy) renderContacts(snapshot.contacts, removeSeller);
});

function resetFilters() {
  byId('record-kind').value = 'all';
  for (const id of ['activity-search', 'from-day', 'to-day']) byId(id).value = '';
}

byId('reset-filters').addEventListener('click', () => {
  resetFilters();
  refreshActivity();
});

for (const id of ['activity-search', 'record-kind', 'from-day', 'to-day', 'display-time']) byId(id).addEventListener('input', () => {
  if (snapshot && !busy) refreshActivity();
});

byId('export-payments').addEventListener('click', () => perform(async () => {
  exportPayments(snapshot, mode);
  note('Matching payments exported.');
}));

byId('export-activity').addEventListener('click', () => perform(async () => {
  exportActivity(await desk.snapshot(), mode);
  note('Activity exported.');
}));

function measureInvoice() {
  const input = byId('invoice');
  // Every UTF-16 code unit requires at least one UTF-8 byte. Avoid encoding huge pastes.
  const bytes = input.value.length > 16384 ? input.value.length : new TextEncoder().encode(input.value).length;
  const warning = bytes > 16384 ? 'Invoice exceeds 16 KiB.' : '';
  input.setCustomValidity(warning);
  byId('byte-count').textContent = warning || bytes.toLocaleString() + ' / ' + (16384).toLocaleString() + ' bytes';
}

byId('invoice').addEventListener('input', () => {
  measureInvoice();
  byId('model').checked = false;
  byId('file-hint').textContent = 'TXT or JSON · 16 KiB max';
});

function clearReview() {
  stopExpiryTimer();
  byId('review-result').replaceChildren();
}

async function selectMode(next) {
  const nextDesk = await createDesk(next);
  const nextSnapshot = await nextDesk.snapshot();
  desk = nextDesk;
  snapshot = nextSnapshot;
  mode = next;
  const isPractice = mode === 'practice';
  byId('mode').value = mode;
  clearBatch();
  byId('batch').open = false;
  byId('review-form').reset();
  measureInvoice();
  byId('contact-form').reset();
  byId('agent-form').reset();
  byId('seller-search').value = '';
  resetFilters();
  byId('agent-info').replaceChildren();
  byId('example').hidden = !isPractice;
  byId('agent-card').hidden = isPractice;
  byId('model-control').hidden = isPractice;
  byId('env-title').textContent = isPractice ? 'Practice environment' : 'Live testnet environment';
  byId('env-note').textContent = isPractice
    ? 'Payments are simulated in this browser. You can try the full flow without connecting a wallet.'
    : 'Seller records are resolved live. Your testnet wallet signs transactions after you approve.';
  byId('file-hint').textContent = 'TXT or JSON · 16 KiB max';
  clearReview();
  await refresh();
}

byId('mode').addEventListener('change', event => {
  const next = event.target.value;
  perform(async () => {
    try {
      await selectMode(next);
    } finally {
      byId('mode').value = mode;
    }
  });
});

byId('contact-form').addEventListener('submit', event => {
  event.preventDefault();
  perform(async () => {
    await desk.saveContact({
      name: byId('ens').value.trim(), chainId: Number(byId('chain').value),
      token: byId('token').value.trim(), limit: byId('limit').value.trim(), confirmed: byId('confirmed').checked,
    });
    clearReview();
    byId('seller-search').value = '';
    await refresh();
    byId('confirmed').checked = false;
    note('Seller saved. Select the seller in the invoice workspace to start verification.');
  });
});

byId('discard').addEventListener('click', () => {
  const input = byId('invoice');
  input.value = '';
  input.dispatchEvent(new Event('input', {bubbles: true}));
  note('');
  input.focus();
});

byId('template').addEventListener('click', () => {
  const input = byId('invoice');
  if (input.value.trim()) return note('Clear the invoice before inserting a template.', true);
  input.value = invoiceTemplate;
  input.dispatchEvent(new Event('input', {bubbles: true}));
  input.focus();
  input.setSelectionRange(8, 8);
});

byId('example').addEventListener('click', () => perform(async () => {
  const contact = chosenContact(snapshot.contacts);
  if (!contact) {
    location.hash = snapshot.contacts.length ? 'workspace' : 'sellers';
    note(snapshot.contacts.length ? 'Choose a saved seller to generate a practice invoice.' : 'Save a practice seller, then use a practice invoice in the workspace.');
    return;
  }
  byId('invoice').value = await desk.sample(contact);
  measureInvoice();
  byId('file-hint').textContent = 'Practice invoice loaded';
  clearReview();
}));

byId('upload').addEventListener('change', event => {
  const file = event.target.files?.[0];
  if (!file) return;
  perform(async () => {
    clearReview();
    try {
      byId('invoice').value = await readInvoiceFile(file);
      byId('model').checked = false;
      measureInvoice();
      byId('file-hint').textContent = file.name;
      note('Invoice imported for review.');
    } finally {
      byId('upload').value = '';
    }
  });
});

byId('review-form').addEventListener('input', clearReview);
byId('review-form').addEventListener('submit', event => {
  event.preventDefault();
  perform(async () => {
    clearReview();
    const useModel = byId('model').checked;
    byId('model').checked = false;
    const invoice = await desk.extract(byId('invoice').value, useModel);
    const contact = chosenContact(snapshot.contacts);
    const result = await desk.review(invoice, contact ?? null);
    await refresh();
    renderReview(invoice, result, mode, approve, result.vaultEligible ? await vaultActions(invoice) : undefined);
  });
});

function approve(id) {
  return perform(async () => {
    clearReview();
    try {
      const payment = await desk.approve(id);
      renderReceipt(payment, mode);
    } finally {
      await refresh();
    }
  });
}

byId('agent-form').addEventListener('submit', event => {
  event.preventDefault();
  perform(async () => {
    byId('agent-info').replaceChildren();
    const identity = await desk.agent(byId('agent').value.trim());
    byId('agent-info').append(fields([['Agent context', identity.context], ['Web endpoint', identity.endpoint]]));
  });
});

window.addEventListener('hashchange', () => {
  showView();
  if (desk && !busy && (location.hash === '#activity' || location.hash === '#sellers')) {
    refresh().catch(error => note(error.message, true));
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && desk && !busy) {
    refresh().catch(error => note(error.message, true));
  }
});
window.addEventListener('pageshow', event => {
  if (event.persisted && desk) perform(async () => {
    clearReview();
    await refresh();
  });
});

setupBatch(perform, () => snapshot, async () => {
  const latest = await desk.snapshot();
  snapshot = latest;
  renderContacts(snapshot.contacts, removeSeller);
  refreshActivity();
  return latest;
});

showView(false);
const initialMode = import.meta.env.VITE_DEFAULT_MODE === 'testnet' ? 'testnet' : 'practice';
perform(() => selectMode(initialMode));
