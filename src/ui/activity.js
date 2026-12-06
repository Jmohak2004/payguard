import {button, byId, chainName, dateText, element, fields} from './elements.js';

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

function printable(detail) {
  return typeof detail === 'string' ? detail : JSON.stringify(detail);
}

export function renderActivity(snapshot, mode, reconcile, anchor) {
  const list = byId('history');
  list.replaceChildren();
  if (!snapshot.payments.length && !snapshot.events.length) {
    list.append(element('p', 'No activity yet. Save a seller and review an invoice to start your audit trail.', 'empty'));
    return;
  }
  if (snapshot.payments.length) list.append(element('h3', 'Payments', 'history-heading'));
  for (const payment of [...snapshot.payments].sort((a,b) => new Date(b.createdAt) - new Date(a.createdAt))) {
    const row = element('article', undefined, 'activity-row');
    row.append(element('h3', payment.seller + ' · ' + payment.number), fields([
      ['Amount', payment.amount + ' ' + payment.symbol], ['Network', chainName(payment.chainId)],
      ['Status', payment.status], ['Created', dateText(payment.createdAt)], ...(payment.hash ? [['Transaction', payment.hash]] : []),
    ]));
    if (mode === 'testnet' && !['paid','confirmed','failed','funded','cancelled','simulated','reverted'].includes(String(payment.status).toLowerCase())) {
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
    list.append(row);
  }
  if (snapshot.events.length) list.append(element('h3', 'Audit events', 'history-heading'));
  for (const event of [...snapshot.events].sort((a,b) => new Date(b.at) - new Date(a.at))) {
    const row = element('article', undefined, 'activity-row');
    row.append(element('h3', event.type), element('time', dateText(event.at), 'meta'), element('p', printable(event.detail)));
    const evidence = element('details');
    evidence.append(element('summary', 'Audit evidence'), fields([['Digest', event.digest], ['HCS', event.anchored ? printable(event.anchored) : 'Unanchored']]));
    if (mode === 'testnet' && !event.anchored) evidence.append(button('Anchor digest to HCS', () => anchor(event.digest)));
    row.append(evidence);
    list.append(row);
  }
}
