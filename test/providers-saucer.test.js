import assert from 'node:assert/strict'
import test from 'node:test'
import { decodeFunctionData } from 'viem'
import { SAUCER_ABI, SAUCER_ROUTER, quoteSaucer } from '../src/providers/saucerswap.js'

const whbar = '0x0000000000000000000000000000000000003aD2'
const token = '0x2222222222222222222222222222222222222222'
const wallet = '0x1111111111111111111111111111111111111111'
function request() {
  const client = {
    chain: { id: 296 }, getChainId: async () => 296, getBlockNumber: async () => 81n,
    readContract: async ({ functionName, args, address, blockNumber }) => {
      assert.equal(address, SAUCER_ROUTER)
      assert.equal(blockNumber, 81n)
      if (functionName === 'whbar') return whbar
      assert.equal(functionName, 'getAmountsIn')
      assert.deepEqual(args, [100n, [whbar, token]])
      return [200n, 100n]
    },
  }
  return { client, token, account: wallet, amountOut: 100n, slippageBps: 50 }
}
test('live reserve quote is capped in tinybars before conversion to weibars for the wallet', async () => {
  const quote = await quoteSaucer(request())
  assert.equal(quote.amountIn, 2_000_000_000_000n)
  assert.equal(quote.maxAmountIn, 2_010_000_000_000n)
  assert.equal(quote.transaction.value, quote.maxAmountIn)
  const result = decodeFunctionData({ abi: SAUCER_ABI, data: quote.transaction.data })
  assert.equal(result.functionName, 'swapETHForExactTokens')
  assert.deepEqual(result.args, [100n, [whbar, token], wallet, BigInt(quote.expiresAt / 1000)])
})
test('SaucerSwap requires the expected testnet deployment, chain, positive amount and bounded slippage', async () => {
  for (const options of [{ router: token }, { wrappedNative: token }, { token: whbar }, { slippageBps: -1 }, { amountOut: 0n }]) {
    await assert.rejects(quoteSaucer({ ...request(), ...options }))
  }
  const options = request()
  options.client.getChainId = async () => 295
  await assert.rejects(quoteSaucer(options), /RPC/)
})
test('SaucerSwap rejects quotes whose weibar input overflows uint256', async () => {
  const options = request()
  const tinybars = (2n ** 256n - 1n) / 10n ** 10n
  options.client.readContract = async args => args.functionName === 'whbar' ? whbar : [tinybars, 100n]
  await assert.rejects(quoteSaucer(options), /payable range/)
})
