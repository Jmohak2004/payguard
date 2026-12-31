import {button, byId, chainName, dateText, element, fields} from './elements.js';

export function renderContacts(contacts, onRemove) {
  const picker = byId('seller-choice');
  const prior = picker.value;
  picker.replaceChildren(new Option('Choose a seller', ''));
  const directory = byId('directory');
  directory.replaceChildren();
  const query = byId('seller-search').value.trim().toLowerCase();
  for (const [i, contact] of contacts.entries()) {
    const key = [contact.name, contact.chainId, contact.token].join('/');
    const option = new Option(contact.name + ' · ' + chainName(contact.chainId) + ' · ' + contact.symbol +
      (contact.token === 'native' ? '' : ' · ' + contact.token), key);
    option.dataset.index = String(i);
    picker.add(option);
    if (query && ![contact.name, contact.address, contact.symbol, contact.token, chainName(contact.chainId)]
      .some(value => value.toLowerCase().includes(query))) continue;
    const row = element('article', undefined, 'seller-row');
    row.append(element('h3', contact.name), element('p', chainName(contact.chainId)), fields([
      ['Payee', contact.address],
      ['Contract', contact.token], ['Confirmed', contact.confirmedAt ? dateText(contact.confirmedAt) : 'Date unavailable'],
      ['Asset', contact.symbol], ['Limit', contact.limit + ' ' + contact.symbol],
    ]));
    row.append(button('Use ' + contact.name, () => {
      picker.value = key;
      picker.dispatchEvent(new Event('input', {bubbles: true}));
      location.hash = 'workspace';
    }));
    row.append(button('Reconfirm ' + contact.name, () => {
      byId('ens').value = contact.name;
      byId('chain').value = String(contact.chainId);
      byId('token').value = contact.token;
      byId('limit').value = contact.limit;
      byId('confirmed').checked = false;
      byId('ens').focus();
    }));
    if (onRemove) row.append(button('Remove ' + contact.name, () => onRemove(contact)));
    directory.append(row);
  }
  if (Array.from(picker.options).some(option => option.value === prior)) picker.value = prior;
  if (!picker.value && contacts.length === 1) picker.selectedIndex = 1;
  if (contacts.length && !directory.childElementCount) directory.append(element('p', 'No matching sellers.', 'empty'));
  if (contacts.length === 0) directory.append(element('p', 'Saved seller records will appear here.', 'empty'));
}

export function chosenContact(contacts) {
  const option = byId('seller-choice').selectedOptions[0];
  return option?.dataset.index === undefined ? undefined : contacts[Number(option.dataset.index)];
}
