import {
  decodeAbiParameters, decodeFunctionData, encodeAbiParameters, encodeFunctionData,
  isAddressEqual, parseAbi, parseAbiParameters, zeroAddress,
} from 'viem'
import { SEPOLIA, requireAddress } from './common.js'

export const SEPOLIA_ROUTER = '0x7e4f6c5e954da5c61b3423d81e2277431ac043f3'
export const SEPOLIA_WETH = '0xfff9976782d46cc05630d1f6ebab18b2324d6b14'
export const EXECUTE_ABI = parseAbi(['function execute(bytes commands, bytes[] inputs, uint256 deadline) payable'])
const sender = '0x0000000000000000000000000000000000000001'
const self = '0x0000000000000000000000000000000000000002'
const payment = parseAbiParameters('address recipient, uint256 amount')
const sweep = parseAbiParameters('address token, address recipient, uint256 minimum')
const trade = parseAbiParameters('address recipient, uint256 amountOut, uint256 amountInMax, bytes path, bool payerIsUser, uint256[] minHopPriceX36')

function check(condition) {
  if (!condition) throw new Error('Uniswap transaction does not match the approved funding request.')
}

function readInput(parameters, data) {
  const values = decodeAbiParameters(parameters, data)
  check(encodeAbiParameters(parameters, values) === data.toLowerCase())
  return values
}

// Earlier saved approvals retain the signed router calldata and exact-output legs.
export function storedSwapOutput(data) {
  const { args: [commands, inputs] } = decodeFunctionData({ abi: EXECUTE_ABI, data })
  check(/^0x0b(?:01){1,8}0c(?:04)?$/.test(commands) && inputs.length * 2 + 2 === commands.length)
  let output = 0n
  for (let i = 1; commands.slice(2 + i * 2, 4 + i * 2) === '01'; i++) {
    output += readInput(trade, inputs[i])[1]
  }
  return output
}

export function validateSwapCalldata({ swap, account, token, amountOut, ceiling, now = Date.now() }) {
  check(swap?.chainId === SEPOLIA && isAddressEqual(requireAddress(swap.to, 'router'), SEPOLIA_ROUTER))
  check(isAddressEqual(requireAddress(swap.from, 'wallet'), account))
  check(typeof swap.value === 'string' && /^(?:[0-9]{1,78}|0x[0-9a-f]{1,64})$/i.test(swap.value))
  const value = BigInt(swap.value)
  check(value > 0n && value <= ceiling)
  check(typeof swap.data === 'string' && /^0x(?:[\da-f]{2}){4,32768}$/i.test(swap.data))
  const { args } = decodeFunctionData({ abi: EXECUTE_ABI, data: swap.data })
  check(encodeFunctionData({ abi: EXECUTE_ABI, functionName: 'execute', args }) === swap.data.toLowerCase())
  const [commands, inputs, deadline] = args
  check(deadline > BigInt(Math.floor(now / 1000)) && deadline <= BigInt(Math.floor(now / 1000) + 150))
  // Native input -> one or more exact-output V3 legs -> refund unused WETH.
  // SAFE mode can append a native sweep. Other commands change the intent.
  check(/^0x0b(?:01){1,8}0c(?:04)?$/.test(commands) && inputs.length * 2 + 2 === commands.length)
  const paysWallet = recipient => isAddressEqual(recipient, account) || isAddressEqual(recipient, sender)
  const [wrapRecipient, wrapAmount] = readInput(payment, inputs[0])
  check(isAddressEqual(wrapRecipient, self) && wrapAmount === value)

  let received = 0n
  let spent = 0n
  let i = 1
  while (commands.slice(2 + i * 2, 4 + i * 2) === '01') {
    const [recipient, output, maximum, path, payerIsUser] = readInput(trade, inputs[i++])
    // V3 exact-output paths encode the output token first and WETH last.
    check(paysWallet(recipient) && !payerIsUser && output > 0n && maximum > 0n)
    check(path.length >= 88 && (path.length - 42) % 46 === 0)
    check(path.startsWith(token.toLowerCase()) && path.endsWith(SEPOLIA_WETH.slice(2)))
    received += output
    spent += maximum
  }
  check(received === amountOut && spent <= value)
  const [refundTo, minimum] = readInput(payment, inputs[i++])
  check(paysWallet(refundTo) && minimum === 0n)
  if (i < inputs.length) {
    const [asset, sweepTo, floor] = readInput(sweep, inputs[i])
    check(isAddressEqual(asset, zeroAddress) && paysWallet(sweepTo) && floor === 0n)
  }
  return { value, expiresAt: Number(deadline) * 1000 }
}
