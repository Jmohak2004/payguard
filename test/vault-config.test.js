import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_VAULT_TOKEN, normalizePrivateKey, readVaultConfig, vaultEnabled } from '../server/vault/config.js';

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

test('the Sepolia RPC URL must be an http or https URL', () => {
  for (const url of ['not-a-url', 'ws://127.0.0.1:8545', 'file:///etc/passwd', '']) {
    assert.throws(() => readVaultConfig(validEnv({ SEPOLIA_RPC_URL: url })), /SEPOLIA_RPC_URL/, url);
  }
  for (const url of ['http://127.0.0.1:8545', 'https://rpc.example.org/key']) {
    assert.equal(readVaultConfig(validEnv({ SEPOLIA_RPC_URL: url })).rpcUrl, url);
  }
});

test('explicit token and decimals are honoured, garbage is refused', () => {
  const custom = '0x' + 'aa'.repeat(20);
  const config = readVaultConfig(validEnv({ VAULT_TOKEN: custom, VAULT_TOKEN_DECIMALS: '18' }));
  assert.equal(config.token, custom);
  assert.equal(config.tokenDecimals, 18);
  assert.throws(() => readVaultConfig(validEnv({ VAULT_TOKEN: 'not-an-address' })), /VAULT_TOKEN/);
  assert.throws(() => readVaultConfig(validEnv({ VAULT_TOKEN: '0x' + '00'.repeat(20) })), /VAULT_TOKEN/);
  assert.throws(() => readVaultConfig(validEnv({ VAULT_TOKEN_DECIMALS: 'many' })), /VAULT_TOKEN_DECIMALS/);
});

test('config values are frozen and vaultEnabled needs every secret', () => {
  const config = readVaultConfig(validEnv());
  assert.ok(Object.isFrozen(config));
  assert.equal(vaultEnabled({ SEPOLIA_RPC_URL: 'x', AGENT_PRIVATE_KEY: 'y' }), false);
});

test('un-prefixed keys are accepted and normalized to 0x lowercase', () => {
  const config = readVaultConfig(validEnv({
    AGENT_PRIVATE_KEY: 'AA'.repeat(32),
    BROADCASTER_PRIVATE_KEY: 'bb'.repeat(32),
  }));
  assert.equal(config.agentPrivateKey, `0x${'aa'.repeat(32)}`);
  assert.equal(config.broadcasterPrivateKey, `0x${'bb'.repeat(32)}`);
  assert.equal(config.broadcasterIsOwner, false);
  assert.equal(normalizePrivateKey('CC'.repeat(32)), `0x${'cc'.repeat(32)}`);
});

test('surrounding whitespace around keys is trimmed', () => {
  const config = readVaultConfig(validEnv({
    AGENT_PRIVATE_KEY: `  0x${'11'.repeat(32)}  `,
    BROADCASTER_PRIVATE_KEY: `\t${'22'.repeat(32)}\n`,
  }));
  assert.equal(config.agentPrivateKey, `0x${'11'.repeat(32)}`);
  assert.equal(config.broadcasterPrivateKey, `0x${'22'.repeat(32)}`);
});

test('broadcaster falls back to the owner when unset or empty', () => {
  const owner = '33'.repeat(32);
  const unset = { ...validEnv({ OWNER_PRIVATE_KEY: owner }), BROADCASTER_PRIVATE_KEY: undefined };
  delete unset.BROADCASTER_PRIVATE_KEY;
  const fromUnset = readVaultConfig(unset);
  assert.equal(fromUnset.broadcasterPrivateKey, `0x${owner}`);
  assert.equal(fromUnset.broadcasterIsOwner, true);
  const fromEmpty = readVaultConfig(validEnv({ BROADCASTER_PRIVATE_KEY: '', OWNER_PRIVATE_KEY: owner }));
  assert.equal(fromEmpty.broadcasterPrivateKey, `0x${owner}`);
  assert.equal(fromEmpty.broadcasterIsOwner, true);
  const fromBlank = readVaultConfig(validEnv({ BROADCASTER_PRIVATE_KEY: '   ', OWNER_PRIVATE_KEY: `0x${owner}` }));
  assert.equal(fromBlank.broadcasterPrivateKey, `0x${owner}`);
  assert.equal(fromBlank.broadcasterIsOwner, true);
  assert.equal(vaultEnabled({ SEPOLIA_RPC_URL: 'x', AGENT_PRIVATE_KEY: '0x' + '11'.repeat(32), OWNER_PRIVATE_KEY: owner }), true);
  assert.throws(() => readVaultConfig({ SEPOLIA_RPC_URL: 'x', AGENT_PRIVATE_KEY: '0x' + '11'.repeat(32) }), /BROADCASTER_PRIVATE_KEY/);
});

test('an agent key equal to the owner/broadcaster key is rejected', () => {
  const same = '44'.repeat(32);
  assert.throws(
    () => readVaultConfig(validEnv({ AGENT_PRIVATE_KEY: same, BROADCASTER_PRIVATE_KEY: `0x${same}` })),
    /AGENT_PRIVATE_KEY/,
  );
  assert.throws(
    () => readVaultConfig(validEnv({ AGENT_PRIVATE_KEY: `0x${same}`, BROADCASTER_PRIVATE_KEY: undefined, OWNER_PRIVATE_KEY: same })),
    /AGENT_PRIVATE_KEY/,
  );
});

test('invalid key errors never contain the value', () => {
  const bad = 'NOT_A_KEY_zzzz_0123456789';
  const error = readError(validEnv({ BROADCASTER_PRIVATE_KEY: bad }));
  assert.match(error.message, /BROADCASTER_PRIVATE_KEY/);
  assert.ok(!error.message.includes(bad), 'the key material must not appear in the message');
  const badOwner = readError(validEnv({ BROADCASTER_PRIVATE_KEY: undefined, OWNER_PRIVATE_KEY: bad, AGENT_PRIVATE_KEY: `0x${'11'.repeat(32)}` }));
  assert.match(badOwner.message, /OWNER_PRIVATE_KEY/);
  assert.ok(!badOwner.message.includes(bad), 'the key material must not appear in the message');
});
