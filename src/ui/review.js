import {button, byId, chainName, dateText, element, fields} from './elements.js';
import {dueText, explorerUrl, localAmount} from './format.js';
import {invoiceKey} from '../core/policy.js';

function vaultResult(host, result) {
  host.replaceChildren();
  if (result.status === 'executed' || result.status === 'approved') {
    host.append(element('p', 'Broadcast from the vault confirmed.'));
    const link = element('a', 'View on Etherscan →');
    link.href = result.explorerUrl;
    link.target = '_blank';
    link.rel = 'noreferrer';
    host.append(link);
  } else if (result.status === 'pending_approval') {
    host.append(element('p', 'Requested on-chain (tx #' + (result.txId ?? result.id ?? '?') + '). It will appear under Vault approvals in Activity.'));
    if (result.explorerUrl) {
      const link = element('a', 'View request on Etherscan →');
      link.href = result.explorerUrl;
      link.target = '_blank';
      link.rel = 'noreferrer';
      host.append(link);
    }
  } else if (result.status === 'blocked') {
    host.append(element('p', result.reason || 'Blocked invoices never touch the chain.'));
  } else {
    host.append(element('p', result.message || result.error || 'The vault could not complete this request.'));
    if (result.hint) host.append(element('p', result.hint, 'meta'));
  }
}

let expiryTimer;
export function stopExpiryTimer() {
  clearInterval(expiryTimer);
}

function watchExpiry(panel, expiresAt) {
  stopExpiryTimer();
  const countdown = element('p', '', 'meta');
  countdown.setAttribute('role', 'timer');
  panel.append(countdown);
  const update = () => {
    const seconds = Math.ceil((expiresAt - Date.now()) / 1000);
    if (seconds > 0) {
      countdown.textContent = 'Approval expires in ' + seconds + ' s · ' + dateText(expiresAt);
      return;
    }
    stopExpiryTimer();
    panel.querySelectorAll('button').forEach(control => control.remove());
    panel.querySelector('h3').textContent = 'Approval expired';
    countdown.setAttribute('role', 'alert');
    countdown.textContent = 'Verify the invoice again for a fresh approval.';
  };
  expiryTimer = setInterval(update, 1000);
  update();
}

export function renderReview(invoice, review, mode, approve, vault) {
  const host = byId('review-result');
  const panel = element('section', undefined, 'result');
  panel.dataset.verdict = review.decision;
  const titles = {PAY: 'PAY · Ready for approval', ASK: 'ASK · Review required', BLOCK: 'BLOCK · Payment blocked'};
  const funding = review.action === 'fund';
  const title = element('h3', funding && review.decision === 'PAY' ? 'Funding swap ready for approval' : titles[review.decision] ?? 'Verification result');
  title.tabIndex = -1;
  panel.append(title);
  const reasons = element('ul');
  for (const reason of review.reasons) reasons.append(element('li', reason));
  if (reasons.childElementCount) panel.append(reasons);
  const localized = localAmount(invoice.amount);
  panel.append(fields([
    ['Invoice', invoice.number], ['Seller', invoice.seller], ['Recipient', invoice.address],
    ['Network', chainName(invoice.chainId)], ['Asset', invoice.token], ['Amount', invoice.amount],
    ...(localized === invoice.amount ? [] : [['Local format', localized]]),
    ['Due date', dueText(invoice.due)], ['Funding', review.plan],
  ]));
  if (review.decision === 'PAY' && review.approvalId) {
    const action = funding ? 'funding swap' : 'payment';
    if (funding) panel.append(element('p', 'This approval covers the swap. Review the invoice again before paying the seller.'));
    panel.append(button('Approve ' + (mode === 'practice' ? 'practice ' : 'testnet ') + action, () => approve(review.approvalId), 'primary'));
  }
  if (vault && (review.decision === 'PAY' || review.decision === 'ASK')) {
    const out = element('p', '', 'meta');
    out.setAttribute('aria-live', 'polite');
    const label = review.decision === 'PAY' ? 'Pay from Bloxchain vault' : 'Request owner approval (on-chain vault)';
    const submit = button(label, async event => {
      const target = event.currentTarget;
      target.disabled = true;
      out.textContent = 'Contacting the vault…';
      try {
        vaultResult(out, await vault.submit({
          decision: review.decision, invoiceKey: invoiceKey(invoice), seller: invoice.seller,
          to: invoice.address, amount: invoice.amount, reasons: review.reasons,
        }));
      } catch (error) {
        vaultResult(out, { status: 'failed', message: error instanceof Error ? error.message : 'The vault request failed.' });
      } finally {
        target.disabled = false;
      }
    });
    panel.append(submit, out);
  }
  if (review.expiresAt) watchExpiry(panel, review.expiresAt);
  host.replaceChildren(panel);
  title.focus({preventScroll: true});
  panel.scrollIntoView({block: 'nearest'});
}

export function renderReceipt(payment, mode) {
  stopExpiryTimer();
  const panel = element('section', undefined, 'result');
  const title = element('h3', payment.status === 'funded' ? 'Funding swap confirmed' : mode === 'practice' ? 'Practice payment recorded' : 'Payment status');
  title.tabIndex = -1;
  panel.append(title, fields([
    ['Invoice', payment.number], ['Amount', payment.amount + ' ' + payment.symbol], ['Status', payment.status],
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
    panel.append(line);
  }
  const link = element('a', 'View activity →');
  link.href = '#activity';
  panel.append(link);
  byId('review-result').replaceChildren(panel);
  title.focus({preventScroll: true});
}
