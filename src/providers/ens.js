import { decodeFunctionResult, encodeFunctionData, namehash, parseAbi, toHex } from 'viem'
import { normalize, packetToBytes, toCoinType } from 'viem/ens'
import { HEDERA_TESTNET, SEPOLIA, requireAddress, requireNetwork } from './common.js'
import { parsePreferences } from './preferences.js'

const resolverAbi = parseAbi(['function resolve(bytes name, bytes data) view returns (bytes result, address resolver)'])
const dataAbi = parseAbi(['function data(bytes32 node, string key) view returns (bytes)'])

function canonicalName(input) {
  if (typeof input !== 'string' || !input || input.length > 255) throw new Error('Invalid ENS name.')
  return normalize(input)
}

export async function resolveSeller({ client, name: input, chainId }) {
  if (![SEPOLIA, HEDERA_TESTNET].includes(chainId)) throw new Error('Unsupported payment chain.')
  const name = canonicalName(input)
  await requireNetwork(client, SEPOLIA)
  const blockNumber = await client.getBlockNumber({ cacheTime: 0 })
  const resolver = requireAddress(client.chain.contracts?.ensUniversalResolver?.address, 'ENS Universal Resolver')
  const payload = encodeFunctionData({ abi: dataAbi, functionName: 'data', args: [namehash(name), 'payment-preference'] })
  const [payee, [result]] = await Promise.all([
    client.getEnsAddress({ name, coinType: toCoinType(chainId), blockNumber, strict: true }),
    client.readContract({
      address: resolver, abi: resolverAbi, functionName: 'resolve',
      args: [toHex(packetToBytes(name)), payload], blockNumber,
    }),
  ])
  const rawPreference = decodeFunctionResult({ abi: dataAbi, functionName: 'data', data: result })
  return { name, address: requireAddress(payee, 'resolved payee'), rawPreference, preferences: parsePreferences(rawPreference) }
}

export async function resolveAgent({ client, name: input }) {
  const name = canonicalName(input)
  await requireNetwork(client, SEPOLIA)
  const blockNumber = await client.getBlockNumber({ cacheTime: 0 })
  const [context, endpoint] = await Promise.all(['agent-context', 'agent-endpoint[web]']
    .map(key => client.getEnsText({ name, key, blockNumber, strict: true })))
  if (!context || !endpoint || context.length > 16384 || endpoint.length > 2048) {
    throw new Error('Agent discovery records are missing or too large.')
  }
  const url = new URL(endpoint)
  if (url.protocol !== 'https:' || url.username || url.password || url.href.length > 2048) {
    throw new Error('Agent web endpoint requires HTTPS.')
  }
  return { name, context, endpoint: url.href }
}
