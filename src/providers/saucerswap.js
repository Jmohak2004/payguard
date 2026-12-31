import { encodeFunctionData, isAddressEqual, parseAbi, toHex } from 'viem'
import { HEDERA_TESTNET, cappedAmount, requireAddress, requireNetwork, validateSwap } from './common.js'

export const SAUCER_ROUTER = toHex(19264, { size: 20 })
export const SAUCER_ABI = parseAbi([
  'function whbar() view returns (address)',
  'function getAmountsIn(uint256 amountOut, address[] path) view returns (uint256[] amounts)',
  'function swapETHForExactTokens(uint256 amountOut, address[] path, address to, uint256 deadline) payable returns (uint256[] amounts)',
])
const WEIBARS_PER_TINYBAR = 10n ** 10n

export async function quoteSaucer({ client, router = SAUCER_ROUTER, wrappedNative, token, account, amountOut, slippageBps }) {
  validateSwap({ token, account, amountOut, slippageBps })
  if (!isAddressEqual(requireAddress(router, 'router'), SAUCER_ROUTER)) throw new Error('Unknown SaucerSwap router.')
  await requireNetwork(client, HEDERA_TESTNET)
  const blockNumber = await client.getBlockNumber({ cacheTime: 0 })
  const contract = { address: router, abi: SAUCER_ABI, blockNumber }
  const whbar = requireAddress(await client.readContract({ ...contract, functionName: 'whbar' }), 'WHBAR')
  if (wrappedNative && !isAddressEqual(whbar, wrappedNative)) throw new Error('WHBAR deployment has changed.')
  if (isAddressEqual(whbar, token)) throw new Error('A WHBAR pool requires a distinct output token.')
  const path = [whbar, token]
  const amounts = await client.readContract({ ...contract, functionName: 'getAmountsIn', args: [amountOut, path] })
  if (amounts.length !== 2 || amounts[1] !== amountOut) throw new Error('Unexpected SaucerSwap quote.')
  const amountIn = amounts[0] * WEIBARS_PER_TINYBAR
  const maxAmountIn = cappedAmount(amounts[0], slippageBps) * WEIBARS_PER_TINYBAR
  if (amountIn > 2n ** 256n - 1n || maxAmountIn > 2n ** 256n - 1n) {
    throw new Error('SaucerSwap quote exceeds the payable range.')
  }
  const deadline = Math.floor(Date.now() / 1000) + 90
  const data = encodeFunctionData({
    abi: SAUCER_ABI, functionName: 'swapETHForExactTokens', args: [amountOut, path, account, BigInt(deadline)],
  })
  return {
    amountIn, maxAmountIn, expiresAt: deadline * 1000,
    transaction: { chainId: HEDERA_TESTNET, to: router, data, value: maxAmountIn },
  }
}
