import assert from 'node:assert/strict'
import test from 'node:test'
import { decodeFunctionData, encodeAbiParameters, parseAbi, parseAbiParameters, zeroAddress } from 'viem'
import { sepolia } from 'viem/chains'
import { resolveAgent, resolveSeller } from '../src/providers/ens.js'
import { parsePreferences } from '../src/providers/preferences.js'

const account = '0x1111111111111111111111111111111111111111'
const token = '0x2222222222222222222222222222222222222222'
const preference = '0x0001000002012800' + '0001000003aa36a714' + token.slice(2)
function fixture() {
  const client = {
    chain: sepolia, getChainId: async () => sepolia.id, getBlockNumber: async () => 567n,
    getEnsAddress: async ({ name, coinType, blockNumber }) => {
      assert.equal(name, 'seller.eth')
      assert.equal(coinType, 2147483944n)
      assert.equal(blockNumber, 567n)
      return account
    },
    readContract: async ({ functionName, address, args, blockNumber }) => {
      assert.equal(blockNumber, 567n)
      assert.equal(address.toLowerCase(), sepolia.contracts.ensUniversalResolver.address.toLowerCase())
      assert.equal(functionName, 'resolve')
      assert.equal(args[0], '0x0673656c6c65720365746800')
      const payload = decodeFunctionData({ abi: parseAbi(['function data(bytes32,string) view returns (bytes)']), data: args[1] })
      assert.equal(payload.args[1], 'payment-preference')
      return [encodeAbiParameters(parseAbiParameters('bytes'), [preference]), account]
    },
  }
  return client
}

test('preference list retains order and distinguishes a native asset from a contract', () => {
  assert.deepEqual(parsePreferences(preference), [{ chainId: 296, token: 'native' }, { chainId: 11155111, token }])
  assert.deepEqual(parsePreferences('0x'), [])
})
test('one malformed tail invalidates the whole preference list', () => {
  for (const bad of ['0x1', preference + '00', '0x000100000000', '0x00010000010000', '0x0001000002000100', '0x0001000001010101', '0x00020000010100']) {
    assert.throws(() => parsePreferences(bad))
  }
})
test('seller lookup reads chain-specific payee and independent binary preferences at one block', async () => {
  assert.deepEqual(await resolveSeller({ client: fixture(), name: 'SELLER.eth', chainId: 296 }), {
    name: 'seller.eth', address: account, rawPreference: preference, preferences: parsePreferences(preference),
  })
})
test('ENS refuses mainnet, wrong RPC and absent payer records', async () => {
  await assert.rejects(resolveSeller({ client: fixture(), name: 'seller.eth', chainId: 1 }), /Unsupported/)
  await assert.rejects(resolveSeller({ client: { ...fixture(), getChainId: async () => 1 }, name: 'seller.eth', chainId: 296 }), /RPC/)
  await assert.rejects(resolveSeller({ client: { ...fixture(), getEnsAddress: async () => zeroAddress }, name: 'seller.eth', chainId: 296 }), /payee/)
})
test('agent discovery reads text as inert content and rejects unsafe endpoint schemes', async () => {
  const client = fixture()
  let endpoint = 'https://example.org/desk'
  client.getEnsText = async ({ key }) => key === 'agent-context' ? 'Agent description' : endpoint
  assert.deepEqual(await resolveAgent({ client, name: 'desk.eth' }), { name: 'desk.eth', context: 'Agent description', endpoint })
  endpoint = 'javascript:alert(1)'
  await assert.rejects(resolveAgent({ client, name: 'desk.eth' }), /HTTPS/)
  endpoint = 'https://example.org/' + 'é'.repeat(700)
  assert.ok(endpoint.length < 2048)
  await assert.rejects(resolveAgent({ client, name: 'desk.eth' }), /HTTPS/)
})

test('unsigned provisioning calls round-trip through the preference parser', async () => {
  const { agentRecordCalls, sellerRecordCalls } = await import('../src/providers/records.js')
  const [payee, prefs] = sellerRecordCalls({ name: 'seller.eth', chainId: 296, payee: account, assets: ['native', token] })
  assert.equal(payee.args[1], '2147483944')
  assert.deepEqual(parsePreferences(prefs.args[2]), [{ chainId: 296, token: 'native' }, { chainId: 296, token }])
  const calls = agentRecordCalls({ name: 'desk.eth', context: 'Invoice verification', endpoint: 'https://example.org/payguard/' })
  assert.deepEqual(calls.map(call => call.args[1]), ['agent-context', 'agent-endpoint[web]'])
  assert.throws(() => sellerRecordCalls({ name: 'a.eth', chainId: 1, payee: account, assets: ['native'] }))
  assert.throws(() => agentRecordCalls({ name: 'a.eth', context: 'desk', endpoint: 'javascript:void(0)' }))
})

test('record provisioning rejects oversized, duplicate and malformed asset lists', async () => {
  const { sellerRecordCalls } = await import('../src/providers/records.js')
  const base = { name: 'seller.eth', chainId: 296, payee: account }
  assert.throws(() => sellerRecordCalls({ ...base, assets: [] }), /32/)
  assert.throws(() => sellerRecordCalls({ ...base, assets: Array(33).fill('native') }), /32/)
  assert.throws(() => sellerRecordCalls({ ...base, assets: ['native', 'native'] }), /Duplicate/)
  assert.throws(() => sellerRecordCalls({ ...base, payee: zeroAddress, assets: ['native'] }), /seller/)
  assert.throws(() => sellerRecordCalls({ ...base, name: '', assets: ['native'] }), /ENS name/)
})
