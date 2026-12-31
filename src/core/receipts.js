import { decodeFunctionData, erc20Abi, isAddressEqual, parseEventLogs } from 'viem';
import { SAUCER_ABI } from '../providers/saucerswap.js';
import { storedSwapOutput } from '../providers/uniswap-calldata.js';

function expectedFunding(payment) {
  if (payment.fundingUnits !== undefined) return BigInt(payment.fundingUnits);
  if (payment.chainId === 11155111) return storedSwapOutput(payment.transaction.data);
  const call = decodeFunctionData({ abi: SAUCER_ABI, data: payment.transaction.data });
  if (call.functionName !== 'swapETHForExactTokens') throw new Error('Unknown saved funding call.');
  return call.args[0];
}

export async function checkReceipt(payment, client, hash = payment.hash) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(hash ?? '')) throw new Error('Supply the transaction hash from wallet history to reconcile this attempt.');
  if (!payment || typeof payment !== 'object' || typeof payment.account !== 'string' ||
      !payment.transaction || typeof payment.transaction.to !== 'string' ||
      typeof payment.transaction.data !== 'string' || payment.transaction.value === undefined) {
    throw new Error('Saved payment record is incomplete and cannot be reconciled automatically.');
  }
  if (await client.getChainId() !== payment.chainId) throw new Error('Wrong receipt network.');
  const [tx, receipt] = await Promise.all([
    client.getTransaction({ hash }), client.getTransactionReceipt({ hash })
  ]);
  const expected = payment.transaction;
  if (!tx.to || !isAddressEqual(tx.from, payment.account) || !isAddressEqual(tx.to, expected.to) ||
      tx.value !== BigInt(expected.value) || tx.input.toLowerCase() !== expected.data.toLowerCase() ||
      tx.hash?.toLowerCase() !== hash.toLowerCase() || receipt.transactionHash.toLowerCase() !== hash.toLowerCase() ||
      !tx.blockHash || tx.blockHash !== receipt.blockHash) {
    throw new Error('Wallet transaction does not match this approval.');
  }
  if (receipt.blockNumber < BigInt(payment.firstBlock)) throw new Error('Receipt predates this approval.');
  if (payment.chainId === 11155111 && (await client.getBlockNumber()) <= receipt.blockNumber) {
    throw new Error('Waiting for a second Sepolia confirmation.');
  }
  if (receipt.status === 'reverted') return 'failed';
  if (receipt.status !== 'success') throw new Error('Receipt status is unavailable.');
  if (payment.token !== 'native') {
    const logs = parseEventLogs({ abi: erc20Abi, eventName: 'Transfer', logs: receipt.logs });
    if (payment.action === 'fund') {
      const received = logs.filter(log => isAddressEqual(log.address, payment.token) && isAddressEqual(log.args.to, payment.account))
        .reduce((sum, log) => sum + log.args.value, 0n);
      if (received !== expectedFunding(payment)) throw new Error('Purchased token delivery could not be verified.');
      return 'funded';
    }
    const matching = logs.filter(log => isAddressEqual(log.address, payment.token) &&
      isAddressEqual(log.args.from, payment.account) && isAddressEqual(log.args.to, payment.address));
    const delivered = matching.reduce((sum, log) => sum + log.args.value, 0n);
    if (delivered !== BigInt(payment.baseUnits)) throw new Error('Exact token delivery could not be verified. This invoice stays reserved.');
  }
  return 'paid';
}
