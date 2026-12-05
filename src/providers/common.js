import { getAddress, isAddress, maxUint256, zeroAddress } from 'viem'

export const SEPOLIA = 11155111
export const HEDERA_TESTNET = 296

export function requireAddress(value, field) {
  if (typeof value !== 'string' || !isAddress(value) || value.toLowerCase() === zeroAddress) {
    throw new Error(`Invalid ${field} address.`)
  }
  return getAddress(value)
}

export function requireAmount(value) {
  if (typeof value !== 'bigint' || value <= 0n || value > maxUint256) {
    throw new Error('Expected a positive base-unit amount.')
  }
}

export function validateSwap({ token, account, amountOut, slippageBps }) {
  requireAddress(account, 'wallet')
  requireAddress(token, 'token')
  requireAmount(amountOut)
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > 500) {
    throw new Error('Slippage must be between 0 and 500 basis points.')
  }
}

export function cappedAmount(amount, bps) {
  requireAmount(amount)
  // Round down to stay within the cap even when base units have low precision.
  return amount + amount * BigInt(bps) / 10_000n
}

export async function requireNetwork(client, expected) {
  if (client.chain?.id !== expected || await client.getChainId() !== expected) {
    throw new Error(`The RPC must be connected to testnet chain ${expected}.`)
  }
}
