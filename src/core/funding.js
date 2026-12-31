import { encodeFunctionData, erc20Abi, formatEther } from 'viem';
import { quoteSaucer } from '../providers/saucerswap.js';
import { quoteUniswap } from '../providers/uniswap.js';
import { CHAINS, units } from './inputs.js';
import { verifiedClient } from './network.js';
import { walletAccount } from './wallet.js';

export const SLIPPAGE_BPS = 50;
const swapWindow = 48 * 60 * 60 * 1000;

export async function prepareFunding(invoice, contact, deps = {}) {
  const client = await (deps.client ?? verifiedClient)(invoice.chainId);
  const account = await (deps.account ?? walletAccount)(invoice.chainId);
  const native = invoice.token === 'native';
  const amount = units(invoice.amount, contact.decimals);
  const nativeBalance = await client.getBalance({ address: account });
  const balance = native ? nativeBalance : await client.readContract({
    address: invoice.token, abi: erc20Abi, functionName: 'balanceOf', args: [account]
  });
  const nativeValue = invoice.chainId === 296 ? amount * 10n ** 10n : amount;
  const symbol = CHAINS[invoice.chainId].symbol;
  let transaction, plan, expiresAt, action = 'pay';
  if (native || balance >= amount) {
    transaction = native ? { to: invoice.address, data: '0x', value: nativeValue } : {
      to: invoice.token, value: 0n, data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [invoice.address, amount] })
    };
    plan = 'Pay ' + invoice.amount + ' ' + contact.symbol + ' directly from ' + account + '.';
  } else {
    if (Date.parse(invoice.due + 'T23:59:59Z') - Date.now() > swapWindow) {
      throw new Error('Wait until the invoice is within 48 hours of its UTC due date before swapping.');
    }
    const provider = invoice.chainId === 296 ? quoteSaucer : quoteUniswap;
    const quote = await (deps.quote ?? provider)({ client, token: invoice.token, amountOut: amount - balance, account, slippageBps: SLIPPAGE_BPS });
    if (!quote || typeof quote !== 'object' || typeof quote.amountIn !== 'bigint' ||
        typeof quote.maxAmountIn !== 'bigint' || quote.amountIn <= 0n ||
        quote.maxAmountIn < quote.amountIn || quote.maxAmountIn >= 2n ** 256n ||
        !quote.transaction || quote.transaction.value !== quote.maxAmountIn ||
        (quote.expiresAt !== undefined && !Number.isFinite(quote.expiresAt))) {
      throw new Error('Funding quote does not match the invoice shortfall. Review again.');
    }
    transaction = quote.transaction;
    expiresAt = quote.expiresAt;
    action = 'fund';
    plan = 'Swap up to ' + formatEther(quote.maxAmountIn) + ' ' + symbol + ' for the missing tokens in ' + account +
      ' (quoted ' + formatEther(quote.amountIn) + ', slippage cap 0.50%). Review again to pay the seller after funding.';
  }
  transaction = { ...transaction, chainId: invoice.chainId };
  const [gas, price] = await Promise.all([
    client.estimateGas({ ...transaction, account }), client.getGasPrice()
  ]);
  if (nativeBalance < transaction.value + gas * price) throw new Error('Insufficient native balance for this transaction and its estimated fee.');
  return { action, account, transaction, expiresAt, fundingUnits: action === 'fund' ? amount - balance : undefined,
    plan: plan + ' Estimated network fee ' + formatEther(gas * price) + ' ' + symbol + '.' };
}
