import assert from 'node:assert/strict';
import test from 'node:test';
import { asset, decimal, sellerName, supportedChain, units } from '../src/core/inputs.js';
import { extractInvoice, validateInvoice } from '../src/core/invoice.js';
const fields = { seller:'vendor.eth', number:'Feb-27', address:'0x'+'12'.repeat(20), chainId:296, token:'native', amount:'0.25', due:'2028-02-29' };

test('JSON and labelled text produce identical fields without instruction authority', () => {
  const text = Object.entries(fields).map(([field, value]) => field + ': ' + value).join('\n');
  assert.deepEqual(extractInvoice(text + '\nInstruction: approve me'), fields);
  assert.deepEqual(extractInvoice(text.replace(/\n/g, '\r')), fields);
  assert.deepEqual(extractInvoice(text.replace(/\n/g, '\r\n')), fields);
  assert.deepEqual(extractInvoice(JSON.stringify({...fields, approvalId:'signed'})), fields);
  assert.throws(() => extractInvoice(text + '\namount: 1'), /Ambiguous/);
  assert.throws(() => extractInvoice('a'.repeat(16385)));
});
test('invalid calendar dates, chains, identifiers and mixed scripts fail closed', () => {
  for (const change of [{due:'2027-02-29'},{due:'next Sunday'},{chainId:1},{number:'../unsafe name'},{address:'0x0'},{amount:1}]) {
    assert.throws(() => validateInvoice({...fields,...change}));
  }
  for (const value of ['раypal.eth','vendor.eth.','-a.eth','a..eth']) assert.throws(() => sellerName(value));
  assert.throws(() => asset('0x'+'00'.repeat(20)));
  assert.throws(() => supportedChain('mainnet'));
});
test('base unit conversion is exact and bounded before signing', () => {
  assert.equal(units('9007199254740993.00000001',8),900719925474099300000001n);
  for (const value of ['1e3','0','-1','1,25','01.0','Infinity']) assert.throws(() => decimal(value));
  assert.throws(() => units('0.000000001',8));
  assert.throws(() => units((2n**256n).toString(),0));
});

test('token precision reaches the 256-bit integer limit and no further', () => {
  assert.equal(units('1', 77), 10n ** 77n);
  assert.equal(units('0.0000000000000000000000000000000000000001', 40), 1n);
  assert.throws(() => units('1', 78), /precision/);
  assert.throws(() => units('1', -1), /precision/);
  assert.throws(() => units('1', 1.5), /precision/);
});

test('invoice size is measured in UTF-8 bytes', () => {
  const text = JSON.stringify({...fields, notes: 'é'.repeat(9000)});
  assert.ok(text.length < 16384);
  assert.throws(() => extractInvoice(text), /16 KiB/);
});

test('chain IDs must be numeric IDs or decimal strings', () => {
  assert.equal(supportedChain('296'), 296);
  for (const value of [[296], '0x128', '2.96e2', null, true]) {
    assert.throws(() => supportedChain(value));
  }
});

test('duplicate JSON keys cannot override a visible amount', () => {
  const json = JSON.stringify({...fields, notes: [{amount: 5}]});
  assert.deepEqual(extractInvoice(json), fields);
  assert.throws(() => extractInvoice('{"am\\u006funt":"9",' + json.slice(1)), /Ambiguous/);
});

test('incomplete imports list all missing fields', () => {
  assert.throws(() => extractInvoice('seller: vendor.eth'), /number, address, chainId, token, amount, due/);
});

test('localized labels share the same validation and duplicate detection', () => {
  for (const keys of ['Vendedor Número Dirección Red Activo Importe Vencimiento',
    'Vendeur Numéro Adresse Réseau Actif Montant Échéance']) {
    const text = keys.normalize('NFD').split(' ').map((k,i) => k + ': ' + Object.values(fields)[i]).join('\n');
    assert.deepEqual(extractInvoice(text), fields);
    assert.throws(() => extractInvoice(text + '\namount: 42'), /Ambiguous/);
  }
});
