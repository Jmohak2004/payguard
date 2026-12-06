export const byId = id => document.getElementById(id);

export function element(tag, text, css) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = String(text);
  if (css) node.className = css;
  return node;
}

export function fields(values) {
  const list = element('dl');
  for (const [label, value] of values) {
    list.append(element('dt', label), element('dd', value ?? 'Unavailable'));
  }
  return list;
}

export function button(title, action, css = 'secondary') {
  const node = element('button', title, css);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}

export const chainName = id => ({296: 'Hedera testnet', 11155111: 'Ethereum Sepolia'})[id] ?? String(id);

export function note(message, error = false) {
  const notice = byId('notice');
  notice.className = error ? 'error' : '';
  notice.textContent = message;
}

export function showView(moveFocus = true) {
  const views = ['workspace', 'sellers', 'activity'];
  const name = views.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'workspace';
  for (const view of views) {
    byId(view).hidden = view !== name;
    const link = document.querySelector(`nav a[href="#${view}"]`);
    if (view === name) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  document.title = 'PayGuard · ' + byId(name).querySelector('h1').textContent.replace(/\.$/, '');
  if (moveFocus) byId(name).focus({preventScroll: true});
}

export function dateText(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Unknown time';
  return new Intl.DateTimeFormat(undefined, {dateStyle: 'medium', timeStyle: 'short'}).format(date);
}
