import { concatHex, encodeFunctionData, parseAbi, size, toHex } from 'viem'
import { normalize, packetToBytes, toCoinType } from 'viem/ens'
import { HEDERA_TESTNET, SEPOLIA, requireAddress } from './common.js'

const writer = parseAbi([
  'function setAddress(bytes name, uint256 coinType, bytes value)',
  'function setData(bytes name, string key, bytes value)',
  'function setText(bytes name, string key, string value)',
])

function recordCall(functionName, args) {
  return {
    functionName, args: args.map(value => typeof value === 'bigint' ? value.toString() : value),
    data: encodeFunctionData({ abi: writer, functionName, args }),
  }
}

function dnsName(input) {
  if (typeof input !== 'string' || !input || input.length > 255) throw new Error('Expected an ENS name.')
  return toHex(packetToBytes(normalize(input)))
}

export function sellerRecordCalls({ name, chainId, payee, assets }) {
  if (![HEDERA_TESTNET, SEPOLIA].includes(chainId)) throw new Error('Unsupported payment chain.')
  if (!Array.isArray(assets) || !assets.length || assets.length > 32) throw new Error('Specify up to 32 preferred assets.')
  const node = dnsName(name)
  const chain = toHex(chainId, { size: size(toHex(chainId)) })
  const entries = assets.map(asset => {
    const token = asset === 'native' ? '0x' : requireAddress(asset, 'preferred token')
    return concatHex(['0x00010000', toHex(size(chain), { size: 1 }), chain, toHex(size(token), { size: 1 }), token])
  })
  if (new Set(entries).size !== entries.length) throw new Error('Duplicate payment preference.')
  return [
    recordCall('setAddress', [node, toCoinType(chainId), requireAddress(payee, 'seller')]),
    recordCall('setData', [node, 'payment-preference', concatHex(entries)]),
  ]
}

export function agentRecordCalls({ name, context, endpoint }) {
  const node = dnsName(name)
  const url = new URL(endpoint)
  if (url.protocol !== 'https:' || url.username || url.password || url.href.length > 2048) {
    throw new Error('Expected a public HTTPS agent endpoint.')
  }
  if (typeof context !== 'string' || !context.trim() || context.length > 16384) throw new Error('Expected a short agent description.')
  return [recordCall('setText', [node, 'agent-context', context]), recordCall('setText', [node, 'agent-endpoint[web]', url.href])]
}
