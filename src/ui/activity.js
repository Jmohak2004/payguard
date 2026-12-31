import {filterActivity, needsFollowUp, paymentTotals, paymentsCsv} from '../core/report.js';
import {button, byId, chainName, dateText, element, fields} from './elements.js';
import {explorerUrl} from './format.js';

export function vaultHost() {
  let host = byId('vault-approvals');
  if (!host) {
    host = element('section', undefined, 'panel workpanel');
    host.id = 'vault-approvals';
    byId('activity').append(host);
  }
  return host;
}

export function clearVault() {
  byId('vault-approvals')?.remove();
}

export function announceVaultResult(live, result) {
  live.replaceChildren();
  if (result.status === 'executed' || result.status === 'approved') {
    live.append(element('span', 'Broadcast from the vault confirmed. '));
    const link = element('a', 'View on Etherscan →');
    link.href = result.explorerUrl;
    link.target = '_blank';
    link.rel = 'noreferrer';
    live.append(link);
  } else if (result.status === 'cancelled') {
    live.append(element('span', 'Vault request cancelled on-chain. '));
    const link = element('a', 'View on Etherscan →');
    link.href = result.explorerUrl;
    link.target = '_blank';
    link.rel = 'noreferrer';
    live.append(link);
  } else if (result.status === 'rejected' && result.id) {
    live.append(element('span', 'Vault request rejected and recorded.'));
  } else if (result.status === 'pending_approval') {
    live.append(element('span', 'Requested on-chain. It will appear under Vault approvals in Activity. '));
    if (result.explorerUrl) {
      const link = element('a', 'View request on Etherscan →');
      link.href = result.explorerUrl;
      link.target = '_blank';
      link.rel = 'noreferrer';
      live.append(link);
    }
  } else {
    live.append(element('span', result.message || result.error || 'The vault could not complete this request. '));
    if (result.hint) live.append(element('span', result.hint));
  }
}

export function renderVaultRequests(host, requests, decide) {
  host.replaceChildren();
  host.append(element('h2', 'Vault approvals'));
  host.append(element('p', 'On-chain time-lock requests waiting for an owner approve or cancel from the Bloxchain vault.', 'meta'));
  const live = element('p', '', 'meta');
  live.id = 'vault-result';
  live.setAttribute('aria-live', 'polite');
  if (!requests.length) {
    host.append(element('p', 'No pending vault requests.', 'empty'), live);
    return live;
  }
  for (const request of requests) {
    const label = (request.seller ? request.seller + ' · ' : '') + request.amount;
    const row = element('article', undefined, 'activity-row');
    row.append(element('h3', '#' + request.txId + ' · ' + label));
    row.append(fields([
      ['Recipient', request.to],
      ['Requester', request.requester ?? 'Unknown'],
      ['Release time', Number(request.releaseTime) > 0 ? dateText(Number(request.releaseTime) * 1000) : 'Unknown time'],
      ['Reasons', (request.reasons || []).join(' ')],
    ]));
    row.append(element('p', 'Pending on-chain in the Bloxchain vault.', 'meta'));
    const approve = button('Approve ' + label + ' vault request', event => decide(request.id, 'approve', event.currentTarget, live));
    const reject = button('Reject (cancel on-chain) ' + label + ' vault request', event => decide(request.id, 'reject', event.currentTarget, live));
    row.append(approve, reject);
    host.append(row);
  }
  host.append(live);
  return live;
}

export function exportActivity(snapshot, mode) {
  const payload = {version: 1, environment: mode, exportedAt: new Date().toISOString(),
    payments: snapshot.payments, events: snapshot.events};
  download(JSON.stringify(payload, null, 2), 'application/json', 'payguard-' + mode + '-activity.json');
}

export function exportPayments(snapshot, mode) {
  const {payments} = filterActivity(snapshot, activityFilters());
  if (!payments.length) throw new Error('No payments match these filters.');
  download('\uFEFF' + paymentsCsv(payments, mode), 'text/csv;charset=utf-8', 'payguard-' + mode + '-payments.csv');
}

function download(text, type, filename) {
  const url = URL.createObjectURL(new Blob([text], {type}));
  const link = element('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function printable(detail) {
  return typeof detail === 'string' ? detail : JSON.stringify(detail);
}

export function activityFilters() {
  return {query: byId('activity-search').value, kind: byId('record-kind').value,
    from: byId('from-day').value, to: byId('to-day').value};
}

function activityTime(value) {
  const utc = byId('display-time').value === 'UTC';
  return utc ? new Date(value).toISOString().replace('T', ' ').slice(0, 19) + ' UTC' : dateText(value);
}

function appendPages(list, rows, label, render) {
  if (!rows.length) return;
  const section = element('div');
  const more = button('', () => appendBatch(true));
  let offset = 0;
  function appendBatch(focus) {
    const batch = rows.slice(offset, offset + 25).map(render);
    section.append(...batch);
    offset += batch.length;
    more.hidden = offset >= rows.length;
    more.textContent = 'Show more ' + label + ' (' + (rows.length - offset) + ' remaining)';
    if (focus) {
      batch[0].tabIndex = -1;
      batch[0].focus();
    }
  }
  list.append(section, more);
  appendBatch(false);
}

export function renderActivity(snapshot, mode, reconcile, anchor) {
  const list = byId('history');
  list.replaceChildren();
  const anchored = snapshot.events.filter(event => event.anchored).length;
  byId('activity-note').textContent = mode === 'practice'
    ? 'Practice · ' + snapshot.events.length + ' local audit events. No live anchors.'
    : 'Testnet · ' + anchored + ' of ' + snapshot.events.length + ' audit events anchored to HCS.';
  const filters = activityFilters();
  if (filters.from && filters.to && filters.from > filters.to) {
    byId('result-count').textContent = 'Start date must be on or before the end date.';
    return;
  }
  const {payments, events} = filterActivity(snapshot, filters);
  byId('result-count').textContent = 'Payments · ' + payments.length + '    Audit events · ' + events.length;
  if (!payments.length && !events.length) {
    list.append(element('p', filters.from || filters.to || filters.query || filters.kind !== 'all' ? 'No activity matches these filters.' : 'No activity yet. Save a seller and review an invoice to start your audit trail.', 'empty'));
    return;
  }
  const totals = paymentTotals(payments);
  if (totals.length) {
    const summary = element('details', undefined, 'totals');
    summary.append(element('summary', 'Paid and simulated totals for these filters'));
    for (const group of totals) {
      summary.append(element('p', [group.status, group.amount + ' ' + group.symbol,
        chainName(group.chainId), group.token].join(' · ')));
    }
    list.append(summary);
  }
  if (payments.length) list.append(element('h3', 'Payments', 'history-heading'));
  const orderedPayments = [...payments].sort((a,b) => new Date(b.createdAt) - new Date(a.createdAt));
  appendPages(list, orderedPayments, 'payments', payment => {
    const row = element('article', undefined, 'activity-row');
    row.append(element('h3', payment.seller + ' · ' + payment.number), fields([
      ['Action', payment.action], ['Recipient', payment.address], ['Asset', payment.token],
      ['Amount', payment.amount + ' ' + payment.symbol], ['Network', chainName(payment.chainId)],
      ['Status', payment.status], ['Created', activityTime(payment.createdAt)],
    ]));
    if (payment.hash) {
      const line = element('p', 'Transaction ');
      const url = explorerUrl(payment.chainId, payment.hash);
      if (url) {
        const link = element('a', payment.hash);
        link.href = url;
        link.target = '_blank';
        link.rel = 'noreferrer';
        line.append(link);
      } else {
        line.append(payment.hash);
      }
      row.append(line);
    }
    row.append(button('Download payment record', () => {
      const record = {version: 1, environment: mode, exportedAt: new Date().toISOString(), payment};
      download(JSON.stringify(record, null, 2), 'application/json', 'payguard-' + mode + '-' + payment.id + '.json');
    }));
    if (mode === 'testnet' && needsFollowUp(payment)) {
      if (!payment.hash) {
        const recovery = element('form');
        const label = element('label', 'Transaction hash from your wallet');
        const hash = element('input');
        hash.type = 'text';
        hash.required = true;
        hash.pattern = '0x[a-fA-F0-9]{64}';
        hash.placeholder = '0x…';
        hash.spellcheck = false;
        label.append(hash);
        const submit = element('button', 'Verify transaction', 'secondary');
        submit.type = 'submit';
        recovery.append(label, submit);
        recovery.addEventListener('submit', event => {
          event.preventDefault();
          reconcile(payment.id, hash.value.trim());
        });
        row.append(recovery);
      } else {
        row.append(button('Check payment status', () => reconcile(payment.id)));
      }
    }
    return row;
  });
  if (events.length) list.append(element('h3', 'Audit events', 'history-heading'));
  const orderedEvents = [...events].sort((a,b) => new Date(b.at) - new Date(a.at));
  appendPages(list, orderedEvents, 'audit events', event => {
    const row = element('article', undefined, 'activity-row');
    row.append(element('h3', event.type), element('time', activityTime(event.at), 'meta'), element('p', printable(event.detail)));
    const evidence = element('details');
    evidence.append(element('summary', 'Audit evidence'), fields([['Digest', event.digest], ['Previous digest', event.previous ?? 'First event'], ['HCS', event.anchored ? printable(event.anchored) : 'Unanchored']]));
    if (mode === 'testnet' && !event.anchored) evidence.append(button('Anchor digest to HCS', () => anchor(event.digest)));
    row.append(evidence);
    return row;
  });
}
