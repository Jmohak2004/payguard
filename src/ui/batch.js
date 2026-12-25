import {checkBatch, readBatch} from '../core/batch.js';
import {button, byId, chainName, element, note} from './elements.js';

let entries = [];

export function clearBatch() {
  entries = [];
  byId('batch-list').replaceChildren();
  byId('batch-summary').textContent = '';
  byId('batch-controls').hidden = true;
  byId('issues-only').checked = false;
  byId('batch-files').value = '';
}

function loadDraft(entry) {
  const input = byId('invoice');
  if (input.value.trim() && input.value !== entry.text) {
    note('Clear the current invoice before loading another file.', true);
    input.focus();
    return;
  }
  input.value = entry.text;
  input.dispatchEvent(new Event('input', {bubbles: true}));
  byId('file-hint').textContent = entry.name;
  byId('batch').open = false;
  note('Invoice loaded. Check the saved seller and verify the invoice.');
  byId('seller-choice').focus();
}

export function renderBatch(snapshot) {
  if (!entries.length) return;
  const results = checkBatch(entries, snapshot);
  const flagged = results.filter(row => row.issues.length);
  const visible = byId('issues-only').checked ? flagged : results;
  byId('batch-controls').hidden = false;
  byId('batch-summary').textContent = results.length + ' files checked · ' + flagged.length + ' flagged';
  const list = byId('batch-list');
  list.replaceChildren();
  if (!visible.length) list.append(element('p', 'No flagged invoices.'));
  for (const entry of visible) {
    const row = element('article', undefined, 'activity-row');
    const {invoice, issues} = entry;
    row.append(element('h3', entry.name));
    if (invoice) {
      row.append(element('p', invoice.seller + ' · ' + invoice.number),
        element('p', [invoice.amount, invoice.token, chainName(invoice.chainId), 'Due ' + invoice.due].join(' · '), 'meta'));
    }
    row.append(element('p', issues.length ? issues.join(' ') : 'No local issues found. Verification required.',
      issues.length ? 'batch-warning' : ''));
    if (invoice) {
      const load = button('Load for review', () => loadDraft(entry), 'text-btn');
      load.setAttribute('aria-label', 'Load for review · ' + entry.name);
      row.append(load);
    }
    list.append(row);
  }
}

export function setupBatch(perform, getSnapshot, readSnapshot) {
  byId('batch-files').addEventListener('change', event => {
    const files = Array.from(event.target.files);
    event.target.value = '';
    if (!files.length) return;
    perform(async () => {
      clearBatch();
      const imported = await readBatch(files);
      const latest = await readSnapshot();
      entries = imported;
      renderBatch(latest);
    });
  });
  byId('issues-only').addEventListener('change', () => renderBatch(getSnapshot()));
  byId('clear-batch').addEventListener('click', () => {
    clearBatch();
    byId('batch-files').focus();
  });
}
