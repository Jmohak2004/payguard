// Read-only integration probes; deliberately excluded from the offline suite.
import assert from 'node:assert/strict'
import test from 'node:test'
import { createPublicClient, http, isAddressEqual, parseAbi, zeroAddress } from 'viem'
import { hederaTestnet, sepolia } from 'viem/chains'
import { SAUCER_ABI, SAUCER_ROUTER, quoteSaucer } from '../src/providers/saucerswap.js'
import { resolveAgent, resolveSeller } from '../src/providers/ens.js'

const clientFor = (chain, url) => createPublicClient({ chain, transport: http(url, { retryCount: 0, timeout: 12000 }) })

test('Hedera router quotes a token from a live WHBAR pool without signing', async () => {
  const client = clientFor(hederaTestnet, process.env.HEDERA_RPC_URL || 'https://testnet.hashio.io/api')
  async function read(address, signature, functionName, args = []) {
    return client.readContract({ address, abi: parseAbi([signature]), functionName, args })
  }
  const whbar = await client.readContract({ address: SAUCER_ROUTER, abi: SAUCER_ABI, functionName: 'whbar' })
  const factory = await read(SAUCER_ROUTER, 'function factory() view returns (address)', 'factory')
  const count = await read(factory, 'function allPairsLength() view returns (uint256)', 'allPairsLength')
  const limit = count < 50n ? count : 50n
  let lastError
  for (let index = 0n; index < limit; index++) {
    const pair = await read(factory, 'function allPairs(uint256) view returns (address)', 'allPairs', [index])
    const tokens = await Promise.all(['token0', 'token1'].map(key =>
      read(pair, `function ${key}() view returns (address)`, key)))
    if (!tokens.some(token => isAddressEqual(token, whbar))) continue
    const token = tokens.find(value => !isAddressEqual(value, whbar))
    try {
      const quote = await quoteSaucer({ client, token, account: pair, amountOut: 1n, slippageBps: 50 })
      assert.ok(quote.amountIn > 0n)
      assert.equal(quote.transaction.chainId, 296)
      console.log(`Read-only quote: pool ${pair}, token ${token}, ${quote.amountIn} weibars for 1 base unit`)
      return
    } catch (error) { lastError = error }
  }
  throw new Error('No quotable WHBAR pool in the first 50 pairs.', { cause: lastError })
})

test('Sepolia Universal Resolver resolves the official ENS readiness name', async () => {
  const client = clientFor(sepolia, process.env.SEPOLIA_RPC_URL || 'https://ethereum-sepolia-rpc.publicnode.com')
  assert.equal(await client.getChainId(), sepolia.id)
  const code = await client.getCode({ address: sepolia.contracts.ensUniversalResolver.address })
  assert.ok(code && code !== '0x')
  const actual = await client.getEnsAddress({ name: 'ur.integration-tests.eth', strict: true })
  assert.equal(actual, '0x2222222222222222222222222222222222222222')
})

test('configured seller has Sepolia ENS payment records', { skip: !process.env.SELLER_ENS }, async () => {
  const client = clientFor(sepolia, process.env.SEPOLIA_RPC_URL || 'https://ethereum-sepolia-rpc.publicnode.com')
  const result = await resolveSeller({ client, name: process.env.SELLER_ENS, chainId: Number(process.env.SELLER_CHAIN_ID || 296) })
  assert.ok(result.address && result.address !== zeroAddress && result.preferences.length)
  console.log(JSON.stringify(result))
})

test('configured agent publishes discovery records', { skip: !process.env.AGENT_ENS }, async () => {
  const client = clientFor(sepolia, process.env.SEPOLIA_RPC_URL || 'https://ethereum-sepolia-rpc.publicnode.com')
  const result = await resolveAgent({ client, name: process.env.AGENT_ENS })
  assert.ok(result.context && result.endpoint)
  console.log(JSON.stringify(result))
})
