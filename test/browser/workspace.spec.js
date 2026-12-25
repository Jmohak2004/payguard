import {expect, test} from '@playwright/test';

async function savePracticeSeller(page, name = 'design-studio.eth') {
  await page.getByRole('link', {name: 'Sellers', exact: true}).click();
  await page.getByLabel('Seller ENS name').fill(name);
  await page.getByRole('checkbox', {name: /confirmed this seller/}).check();
  await page.getByRole('button', {name: 'Save seller'}).click();
  await expect(page.getByRole('status')).toContainText('Seller saved');
  await page.getByRole('link', {name: 'Workspace', exact: true}).click();
  await page.getByRole('button', {name: 'Use practice invoice'}).click();
  await expect(page.getByLabel('Invoice text')).toHaveValue(/design-studio/);
  return JSON.parse(await page.getByLabel('Invoice text').inputValue());
}

test.beforeEach(async ({page}) => {
  await page.goto('./app/');
  await expect(page.getByRole('heading', {name: 'Invoice workspace.'})).toBeVisible();
});

test('review, approve, retain receipt and block the same invoice after reload', async ({page}) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const invoice = await savePracticeSeller(page);
  await page.getByRole('button', {name: 'Verify invoice'}).click();
  await expect(page.getByRole('heading', {name: /PAY · Ready/})).toBeVisible();
  await expect(page.locator('#review-result')).toContainText(invoice.address);
  await page.getByRole('button', {name: 'Approve practice payment'}).click();
  await expect(page.getByRole('heading', {name: 'Practice payment recorded'})).toBeVisible();
  await page.getByRole('link', {name: 'View activity'}).click();
  await expect(page.locator('#history')).toContainText(invoice.number);
  await page.reload();
  await expect(page.locator('#history')).toContainText(invoice.number);
  await page.getByRole('link', {name: 'Workspace', exact: true}).click();
  await page.getByLabel('Invoice text').fill(JSON.stringify(invoice));
  await page.getByRole('button', {name: 'Verify invoice'}).click();
  await expect(page.getByRole('heading', {name: /BLOCK ·/})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Approve practice payment'})).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('independent selection, recipient checks and spending limits gate approval', async ({page}) => {
  const invoice = await savePracticeSeller(page);
  for (const [override, verdict] of [
    [{seller: 'unverified-studio.eth'}, 'BLOCK'], [{amount: '2'}, 'ASK'],
    [{address: '0x0011001100110011001100110011001100110011'}, 'BLOCK'],
  ]) {
    await page.getByLabel('Invoice text').fill(JSON.stringify({...invoice, ...override}));
    await page.getByRole('button', {name: 'Verify invoice'}).click();
    await expect(page.locator('#review-result h3')).toContainText(verdict);
    await expect(page.getByRole('button', {name: 'Approve practice payment'})).toHaveCount(0);
  }
});

test('imported UTF-8 invoice requires review again after any edit', async ({page}) => {
  const invoice = await savePracticeSeller(page);
  await page.getByLabel('Import file').setInputFiles({
    name: 'bill.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(invoice)),
  });
  await expect(page.getByRole('status')).toContainText('Invoice imported');
  await page.getByRole('button', {name: 'Verify invoice'}).click();
  await expect(page.getByRole('button', {name: 'Approve practice payment'})).toBeVisible();
  await page.getByLabel('Invoice text').fill('not an invoice');
  await expect(page.getByRole('button', {name: 'Approve practice payment'})).toHaveCount(0);
  await page.getByRole('button', {name: 'Verify invoice'}).click();
  await expect(page.locator('#notice')).toHaveClass('error');
});

test('changing environment isolates sellers and clears the pending review', async ({page}) => {
  await savePracticeSeller(page);
  await page.getByRole('button', {name: 'Verify invoice'}).click();
  await expect(page.getByRole('button', {name: 'Approve practice payment'})).toBeVisible();
  await page.getByLabel('Environment').selectOption('testnet');
  await expect(page.getByRole('heading', {name: 'Live testnet environment'})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Approve practice payment'})).toHaveCount(0);
  await expect(page.getByLabel('Saved seller')).toHaveValue('');
  await page.getByRole('link', {name: 'Sellers', exact: true}).click();
  await expect(page.locator('#directory')).toContainText('Saved seller records will appear here');
  await page.getByLabel('Environment').selectOption('practice');
  await expect(page.locator('#directory')).toContainText('design-studio.eth');
});

test('mobile workspace fits the viewport and independent confirmation is required', async ({page}) => {
  await page.setViewportSize({width: 360, height: 780});
  await page.getByRole('button', {name: 'Use practice invoice'}).click();
  await expect(page.getByRole('heading', {name: 'Saved sellers.'})).toBeVisible();
  await page.getByLabel('Seller ENS name').fill('unconfirmed.eth');
  await page.getByRole('button', {name: 'Save seller'}).click();
  await expect(page.getByRole('checkbox', {name: /confirmed this seller/})).not.toBeChecked();
  await expect(page.locator('#directory')).not.toContainText('unconfirmed.eth');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('two open tabs cannot approve the same invoice twice', async ({page, context}) => {
  const invoice = await savePracticeSeller(page);
  const other = await context.newPage();
  await other.goto(page.url());
  await other.getByLabel('Invoice text').fill(JSON.stringify(invoice));
  const tabs = [page, other];
  await Promise.all(tabs.map(tab => tab.getByRole('button', {name: 'Verify invoice'}).click()));
  await Promise.all(tabs.map(tab => expect(tab.getByRole('button', {name: 'Approve practice payment'})).toBeVisible()));
  await Promise.all(tabs.map(tab => tab.getByRole('button', {name: 'Approve practice payment'}).click()));
  await page.getByRole('link', {name: 'Activity', exact: true}).click();
  await page.reload();
  await expect(page.getByRole('heading', {name: invoice.seller + ' · ' + invoice.number, exact: true})).toHaveCount(1);
  await other.close();
});

test('oversize invoice file is rejected before extraction', async ({page}) => {
  await page.getByLabel('Import file').setInputFiles({
    name: 'oversize.txt', mimeType: 'text/plain', buffer: Buffer.alloc(16385, 'a'),
  });
  await expect(page.getByRole('status')).toContainText('16 KiB');
  await expect(page.getByLabel('Invoice text')).toHaveValue('');
  await expect(page.getByRole('button', {name: 'Approve practice payment'})).toHaveCount(0);
});

test('practice mode does not access or display the live vault', async ({page}) => {
  let requests = 0;
  await page.route('**/api/**', route => {
    requests++;
    return route.fulfill({json: {vault: true, csrfToken: 'a'.repeat(64)}});
  });
  await page.reload();
  await savePracticeSeller(page);
  await page.getByRole('button', {name: 'Verify invoice'}).click();
  await expect(page.getByRole('button', {name: 'Approve practice payment'})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Pay from Bloxchain vault'})).toHaveCount(0);
  await page.getByRole('link', {name: 'Activity', exact: true}).click();
  await expect(page.getByRole('heading', {name: 'Vault approvals'})).toHaveCount(0);
  expect(requests).toBe(0);
});

test('saved seller can be loaded for reconfirmation', async ({page}) => {
  await savePracticeSeller(page);
  await page.getByRole('link', {name: 'Sellers', exact: true}).click();
  await page.getByRole('button', {name: 'Reconfirm design-studio.eth'}).click();
  await expect(page.getByLabel('Seller ENS name')).toHaveValue('design-studio.eth');
  await expect(page.getByLabel('Per-invoice limit')).toHaveValue('1');
  await expect(page.getByRole('checkbox', {name: /confirmed this seller/})).not.toBeChecked();
});

test('activity export includes the environment and recorded invoice', async ({page}) => {
  const invoice = await savePracticeSeller(page);
  await page.getByRole('button', {name: 'Verify invoice'}).click();
  await page.getByRole('button', {name: 'Approve practice payment'}).click();
  await page.getByRole('link', {name: 'Activity', exact: true}).click();
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', {name: 'Export activity JSON'}).click();
  const download = await downloaded;
  expect(download.suggestedFilename()).toBe('payguard-practice-activity.json');
  const {readFile} = await import('node:fs/promises');
  const report = JSON.parse(await readFile(await download.path(), 'utf8'));
  expect(report.environment).toBe('practice');
  expect(report.payments[0].number).toBe(invoice.number);
  expect(report.events.length).toBeGreaterThan(0);
});

test('activity can be searched without losing the full history', async ({page}) => {
  const invoice = await savePracticeSeller(page);
  await page.getByRole('button', {name: 'Verify invoice'}).click();
  await page.getByRole('button', {name: 'Approve practice payment'}).click();
  await page.getByRole('link', {name: 'Activity', exact: true}).click();
  const search = page.getByRole('searchbox', {name: 'Search activity'});
  await search.fill('no-such-invoice');
  await expect(page.locator('#history')).toContainText('No activity matches');
  await search.fill(invoice.number);
  await expect(page.locator('#history')).toContainText(invoice.number);
  await search.clear();
  await expect(page.locator('#history')).toContainText('Seller confirmed');
});

test('French invoice keeps the exact amount and expires without a reload', async ({page}) => {
  const invoice = await savePracticeSeller(page);
  const labels = ['Vendeur', 'Numéro', 'Adresse', 'Réseau', 'Actif', 'Montant', 'Échéance'];
  const values = [invoice.seller, invoice.number, invoice.address, invoice.chainId, invoice.token, '0.123400', invoice.due];
  await page.getByLabel('Invoice text').fill(labels.map((label, i) => label + ': ' + values[i]).join('\n'));
  await page.clock.install();
  await page.getByRole('button', {name: 'Verify invoice'}).click();
  await expect(page.locator('#review-result')).toContainText('0.123400');
  await expect(page.locator('#review-result')).toContainText(invoice.due);
  await page.clock.fastForward(91000);
  await expect(page.locator('#review-result')).toContainText('Approval expired');
  await expect(page.getByRole('button', {name: 'Approve practice payment'})).toHaveCount(0);
});

test('template protects existing text and edits revoke extraction consent', async ({page}) => {
  await page.route('**/api/status', route => route.fulfill({json: {vault: false}}));
  await page.getByLabel('Environment').selectOption('testnet');
  await page.locator('.format-help summary').click();
  await page.locator('#template').click();
  const input = page.getByLabel('Invoice text');
  await expect(input).toHaveValue(/chainId:/);
  await page.locator('#model').check();
  await input.fill('é'.repeat(8300));
  await expect(page.locator('#model')).not.toBeChecked();
  await expect(page.locator('#byte-count')).toContainText('exceeds');
  await page.locator('#template').click();
  await expect(input).toHaveValue('é'.repeat(8300));
  await page.locator('#discard').click();
  await expect(input).toHaveValue('');
  await expect(input).toBeFocused();
});

test('mobile activity exports only matching payments and retains the complete JSON history', async ({page}) => {
  await page.setViewportSize({width: 360, height: 800});
  const invoice = await savePracticeSeller(page);
  for (const number of ['first-1', 'second-2']) {
    await page.getByLabel('Invoice text').fill(JSON.stringify({...invoice, number}));
    await page.getByRole('button', {name: 'Verify invoice'}).click();
    await page.getByRole('button', {name: 'Approve practice payment'}).click();
    await expect(page.locator('#review-result')).toContainText('Practice payment recorded');
  }
  await page.getByRole('link', {name: 'View activity'}).click();
  await page.locator('#record-kind').selectOption('pending');
  await expect(page.locator('#history')).toContainText('No activity matches');
  await page.locator('#reset-filters').click();
  await page.locator('#display-time').selectOption('UTC');
  await page.locator('#activity-search').fill('first-1');
  await expect(page.locator('#history')).toContainText('UTC');
  await page.locator('.totals summary').click();
  await expect(page.locator('.totals')).toContainText('simulated · 1 HBAR');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  async function content(selector) {
    const pending = page.waitForEvent('download');
    await page.locator(selector).click();
    const {readFile} = await import('node:fs/promises');
    return readFile(await (await pending).path(), 'utf8');
  }
  const csv = await content('#export-payments');
  expect(csv).toContain('first-1');
  expect(csv).not.toContain('second-2');
  expect(JSON.parse(await content('#export-activity')).payments).toHaveLength(2);
  const record = JSON.parse(await content('#history button:has-text("Download payment record")'));
  expect(record.payment.number).toBe('first-1');
  expect(record.environment).toBe('practice');
});

test('oversized ASCII drafts stay intact and cannot be submitted until corrected', async ({page}) => {
  const input = page.getByLabel('Invoice text');
  const text = 'x'.repeat(16384) + '\namount: 2';
  await input.fill(text);
  expect(await input.inputValue()).toBe(text);
  expect(await input.evaluate(node => node.validity.customError)).toBe(true);
  await input.fill('amount: 1');
  expect(await input.evaluate(node => node.validity.customError)).toBe(false);
});

test('batch review isolates broken files, preserves drafts and updates after payment', async ({page}) => {
  await page.setViewportSize({width: 360, height: 800});
  const invoice = await savePracticeSeller(page);
  const requests = [];
  page.on('request', request => requests.push(request.url()));
  const upload = (name, value) => ({name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(value))});
  const next = {...invoice, number: 'batch-02'};
  const open = page.locator('#batch summary');
  await open.click();
  await page.locator('#batch-files').setInputFiles([
    upload('good.json', next), upload('broken.json', {}), upload('limit.json', {...invoice, amount: '2'}),
  ]);
  await expect(page.locator('#batch-summary')).toHaveText('3 files checked · 2 flagged');
  await expect(page.locator('#batch-list')).toContainText('Above saved limit');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const load = page.getByRole('button', {name: 'Load for review · good.json'});
  await page.getByLabel('Show flagged files only').check();
  await expect(load).toHaveCount(0);
  await page.getByLabel('Show flagged files only').uncheck();
  await load.click();
  await expect(page.getByLabel('Invoice text')).toHaveValue(new RegExp(invoice.number));
  await page.locator('#discard').click();
  await load.click();
  await expect(page.getByLabel('Invoice text')).toHaveValue(/batch-02/);
  await expect(page.locator('#review-result')).toBeEmpty();
  await page.getByRole('button', {name: 'Verify invoice'}).click();
  await page.getByRole('button', {name: 'Approve practice payment'}).click();
  await expect(page.locator('#review-result')).toContainText('Practice payment recorded');
  await open.click();
  await expect(page.locator('#batch-summary')).toHaveText('3 files checked · 3 flagged');
  await expect(page.locator('#batch-list')).toContainText('Already recorded or pending');
  expect(requests).toEqual([]);
  await page.route('**/api/status', route => route.fulfill({json: {vault: false}}));
  await page.getByLabel('Environment').selectOption('testnet');
  await expect(page.locator('#batch-list')).toBeEmpty();
  await expect(page.getByLabel('Invoice text')).toHaveValue('');
});
