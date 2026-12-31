import assert from 'node:assert/strict'
import test from 'node:test'
import { decodeFunctionData, encodeAbiParameters, encodeFunctionData, parseAbiParameters, zeroAddress } from 'viem'
import { EXECUTE_ABI, SEPOLIA_ROUTER, SEPOLIA_WETH, storedSwapOutput, validateSwapCalldata } from '../src/providers/uniswap-calldata.js'
import { quoteUniswap } from '../src/providers/uniswap.js'

const account = '0x1111111111111111111111111111111111111111'
const token = '0x2222222222222222222222222222222222222222'
const routerSelf = '0x0000000000000000000000000000000000000002'
const encode = (types, values) => encodeAbiParameters(parseAbiParameters(types), values)

function calldata({
  commands = '0x0b010c04', recipient = account, tokenOut = token, tokenIn = SEPOLIA_WETH, refund = account,
  sweepTo = account, payer = false, output = 10n, maximum = 1010n, deadline = Math.floor(Date.now() / 1000) + 90,
} = {}) {
  const inputs = [
    encode('address,uint256', [routerSelf, 1010n]),
    encode('address,uint256,uint256,bytes,bool,uint256[]', [recipient, output, maximum, tokenOut + '000bb8' + tokenIn.slice(2), payer, []]),
    encode('address,uint256', [refund, 0n]),
    encode('address,address,uint256', [zeroAddress, sweepTo, 0n]),
  ]
  return encodeFunctionData({ abi: EXECUTE_ABI, functionName: 'execute', args: [commands, inputs, BigInt(deadline)] })
}
function transaction(options = {}) {
  return { chainId: 11155111, from: account, to: SEPOLIA_ROUTER, value: '1010', data: calldata(options) }
}
test('split exact-output legs recover the purchased amount for pre-upgrade attempts', () => {
  const { args: [, inputs, deadline] } = decodeFunctionData({ abi: EXECUTE_ABI, data: calldata({ output: 5n, maximum: 505n }) })
  const data = encodeFunctionData({ abi: EXECUTE_ABI, functionName: 'execute',
    args: ['0x0b01010c04', [inputs[0], inputs[1], inputs[1], inputs[2], inputs[3]], deadline] })
  assert.equal(storedSwapOutput(data), 10n)
  assert.equal(validateSwapCalldata({ swap: { ...transaction(), data }, account, token, amountOut: 10n, ceiling: 1010n }).value, 1010n)
})
test('Uniswap prepares a V3 exact output transaction with a validated refund and native spending cap', async () => {
  const paths = []
  const post = async (path, body) => {
    paths.push(path)
    if (path.endsWith('quote')) {
      assert.deepEqual(body, { tokenOut: token, amount: '10', swapper: account, slippageBps: 100 })
      return { routing: 'CLASSIC', quoteId: 'local', quote: { chainId: 11155111, swapper: account,
        input: { token: zeroAddress, amount: '1000' }, output: { token, amount: '10', recipient: account } } }
    }
    assert.deepEqual(body, { quoteId: 'local' })
    return { swap: transaction() }
  }
  const quote = await quoteUniswap({ token, amountOut: 10n, account, slippageBps: 100, post })
  assert.equal(quote.amountIn, 1000n)
  assert.equal(quote.maxAmountIn, 1010n)
  assert.equal(quote.transaction.value, quote.maxAmountIn)
  assert.deepEqual(paths, ['/api/uniswap/quote', '/api/uniswap/swap'])
})
test('Uniswap rejects unsupported commands, altered assets, recipients, amounts, deadlines and networks', () => {
  const verify = swap => validateSwapCalldata({ swap, account, token, amountOut: 10n, ceiling: 1010n })
  for (const change of [{ commands: '0x0b810c04' }, { recipient: token }, { tokenOut: account }, { tokenIn: token },
    { refund: token }, { sweepTo: token }, { payer: true }, { output: 9n }, { maximum: 1011n }, { deadline: 1 }]) {
    assert.throws(() => verify(transaction(change)))
  }
  for (const change of [{ to: token }, { chainId: 1 }, { from: token }, { value: '1011' }, { data: '0x12345678' }]) {
    assert.throws(() => verify({ ...transaction(), ...change }))
  }
})
test('stored swap calldata rejects unknown commands and mismatched input counts', () => {
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 90);
  const { args: [, inputs] } = decodeFunctionData({ abi: EXECUTE_ABI, data: calldata({ output: 5n, maximum: 505n }) });
  for (const [commands, list] of [
    ['0x0b', inputs],
    ['0x0b810c04', inputs],
    ['0x0b01010c04', [inputs[0], inputs[1]]],
    ['0x0b010c', [inputs[0], inputs[1], inputs[2], inputs[3]]],
  ]) {
    const data = encodeFunctionData({ abi: EXECUTE_ABI, functionName: 'execute', args: [commands, list, deadline] });
    assert.throws(() => storedSwapOutput(data), /approved funding request/, commands);
  }
});

test('inconsistent Uniswap quotes stop before constructing any transaction', async () => {
  let calls = 0
  const post = async () => { calls++; return { routing: 'BRIDGE' } }
  await assert.rejects(quoteUniswap({ token, amountOut: 10n, account, slippageBps: 100, post }), /quote/)
  assert.equal(calls, 1)
})
