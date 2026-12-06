import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_VAULT_TOKEN, readVaultConfig, vaultEnabled } from '../server/vault/config.js';

const SEPOLIA_USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';

function validEnv(overrides = {}) {
  return {
    SEPOLIA_RPC_URL: 'http://127.0.0.1:8545',
    AGENT_PRIVATE_KEY: '0x' + '11'.repeat(32),
    BROADCASTER_PRIVATE_KEY: '0x' + '22'.repeat(32),
    ...overrides,
  };
}

function readError(env) {
  try {
    readVaultConfig(env);
  } catch (error) {
    return error;
  }
  assert.fail('expected readVaultConfig to throw');
}

test('missing vars are named without values', () => {
  const error = readError({});
  assert.match(error.message, /SEPOLIA_RPC_URL/);
  assert.match(error.message, /AGENT_PRIVATE_KEY/);
  assert.match(error.message, /BROADCASTER_PRIVATE_KEY/);
  assert.equal(vaultEnabled({}), false);
});

test('invalid keys are named but never echoed', () => {
  const fakeKey = 'SECRET_FAKE_KEY_VALUE_12345';
  const error = readError(validEnv({ AGENT_PRIVATE_KEY: fakeKey }));
  assert.match(error.message, /AGENT_PRIVATE_KEY/);
  assert.ok(!error.message.includes(fakeKey), 'the key material must not appear in the message');
});

test('the vault defaults to Sepolia USDC with 6 decimals', () => {
  assert.equal(DEFAULT_VAULT_TOKEN, SEPOLIA_USDC);
  const config = readVaultConfig(validEnv());
  assert.equal(config.token, SEPOLIA_USDC);
  assert.equal(config.tokenDecimals, 6);
  assert.equal(vaultEnabled(validEnv()), true);
});

test('explicit token and decimals are honoured, garbage is refused', () => {
  const custom = '0x' + 'aa'.repeat(20);
  const config = readVaultConfig(validEnv({ VAULT_TOKEN: custom, VAULT_TOKEN_DECIMALS: '18' }));
  assert.equal(config.token, custom);
  assert.equal(config.tokenDecimals, 18);
  assert.throws(() => readVaultConfig(validEnv({ VAULT_TOKEN: 'not-an-address' })), /VAULT_TOKEN/);
  assert.throws(() => readVaultConfig(validEnv({ VAULT_TOKEN_DECIMALS: 'many' })), /VAULT_TOKEN_DECIMALS/);
});

test('config values are frozen and vaultEnabled needs every secret', () => {
  const config = readVaultConfig(validEnv());
  assert.ok(Object.isFrozen(config));
  assert.equal(vaultEnabled({ SEPOLIA_RPC_URL: 'x', AGENT_PRIVATE_KEY: 'y' }), false);
});
