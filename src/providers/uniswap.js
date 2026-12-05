import { isAddressEqual, zeroAddress } from 'viem'
import { relayPost } from '../../server/client.js'
import { SEPOLIA, cappedAmount, validateSwap } from './common.js'
import { SEPOLIA_ROUTER, validateSwapCalldata } from './uniswap-calldata.js'

export async function quoteUniswap({ token, amountOut, account, slippageBps, post = relayPost }) {
  validateSwap({ token, account, amountOut, slippageBps })
  const result = await post('/api/uniswap/quote', { tokenOut: token, amount: amountOut.toString(), swapper: account, slippageBps })
  const quote = result?.quote
  if (result?.routing !== 'CLASSIC' || !result.quoteId || quote?.chainId !== SEPOLIA ||
      !isAddressEqual(quote.swapper, account) || !isAddressEqual(quote.input.token, zeroAddress) ||
      !isAddressEqual(quote.output.token, token) || quote.output.amount !== amountOut.toString() ||
      (quote.output.recipient && !isAddressEqual(quote.output.recipient, account)) ||
      !/^[1-9][0-9]{0,77}$/.test(quote.input.amount)) {
    throw new Error('Uniswap quote does not match the invoice funding request.')
  }
  const amountIn = BigInt(quote.input.amount)
  const { swap } = await post('/api/uniswap/swap', { quoteId: result.quoteId })
  const { value, expiresAt } = validateSwapCalldata({
    swap, account, token, amountOut, ceiling: cappedAmount(amountIn, slippageBps),
  })
  return {
    amountIn, maxAmountIn: value, expiresAt,
    transaction: { chainId: SEPOLIA, to: SEPOLIA_ROUTER, data: swap.data, value },
  }
}
