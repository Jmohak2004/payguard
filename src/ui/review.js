import {button, byId, chainName, dateText, element, fields} from './elements.js';

export function renderReview(invoice, review, mode, approve) {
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
  panel.append(fields([
    ['Invoice', invoice.number], ['Seller', invoice.seller], ['Recipient', invoice.address],
    ['Network', chainName(invoice.chainId)], ['Asset', invoice.token], ['Amount', invoice.amount],
    ['Due date', invoice.due], ['Funding', review.plan],
  ]));
  if (review.decision === 'PAY' && review.approvalId) {
    if (review.expiresAt) panel.append(element('p', 'Approval expires ' + dateText(review.expiresAt) + '.', 'meta'));
    const action = funding ? 'funding swap' : 'payment';
    if (funding) panel.append(element('p', 'This approval covers the swap. Review the invoice again before paying the seller.'));
    panel.append(button('Approve ' + (mode === 'practice' ? 'practice ' : 'testnet ') + action, () => approve(review.approvalId), 'primary'));
  }
  host.replaceChildren(panel);
  title.focus({preventScroll: true});
  panel.scrollIntoView({block: 'nearest'});
}

export function renderReceipt(payment, mode) {
  const panel = element('section', undefined, 'result');
  const title = element('h3', payment.status === 'funded' ? 'Funding swap confirmed' : mode === 'practice' ? 'Practice payment recorded' : 'Payment status');
  title.tabIndex = -1;
  panel.append(title, fields([
    ['Invoice', payment.number], ['Amount', payment.amount + ' ' + payment.symbol], ['Status', payment.status],
    ...(payment.hash ? [['Transaction', payment.hash]] : []),
  ]));
  const link = element('a', 'View activity →');
  link.href = '#activity';
  panel.append(link);
  byId('review-result').replaceChildren(panel);
  title.focus({preventScroll: true});
}
