import {button, byId, chainName, dateText, element, fields} from './elements.js';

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
