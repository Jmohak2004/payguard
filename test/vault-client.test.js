import test from 'node:test';
import assert from 'node:assert/strict';
import { createVaultClient } from '../server/vault/client.js';

const TO = '0x' + 'ab'.repeat(20);
const BROADCASTER = '0x' + 'cd'.repeat(20);

function client() {
  return createVaultClient({
    config: {
      rpcUrl: 'http://127.0.0.1:8545',
      vaultAddress: '0x' + 'ef'.repeat(20),
      agentPrivateKey: '0x' + '11'.repeat(32),
      broadcasterPrivateKey: '0x' + '22'.repeat(32),
      token: TO,
    },
    publicClient: {},
    agentWallet: { account: { address: TO } },
    broadcasterWallet: { account: { address: BROADCASTER } },
  });
}

test('signed meta-transactions round-trip through JSON with bigint markers', () => {
  const vault = client();
  const signed = { nonce: 5n, nested: { values: [1n, 2n], meta: { gas: 0n } }, label: 'meta-tx' };
  const json = vault.serializeSigned(signed);
  assert.equal(typeof json, 'string');
  assert.ok(json.includes('"__bigint":"5"'));
  const revived = vault.deserializeSigned(json);
  assert.deepEqual(revived, signed);
  assert.equal(vault.deserializeSigned(vault.serializeSigned([1n, ['x', 2n]])).length, 2);
});

test('deserialization refuses missing or non-string input', () => {
  const vault = client();
  for (const bad of ['', null, undefined, 42, {}]) {
    assert.throws(() => vault.deserializeSigned(bad), /serialized meta-tx string/);
  }
});

test('vault client construction refuses incomplete configuration', () => {
  for (const config of [undefined, {}, { rpcUrl: 'http://127.0.0.1:8545' },
    { rpcUrl: 'http://127.0.0.1:8545', agentPrivateKey: '0x1', broadcasterPrivateKey: '0x2' }]) {
    assert.throws(() => createVaultClient({ config, publicClient: {}, agentWallet: {}, broadcasterWallet: {} }));
  }
});
