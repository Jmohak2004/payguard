import { numberToHex } from 'viem';
import { address, supportedChain } from './inputs.js';

export async function walletAccount(chainId, requestAccess = true, provider = globalThis.ethereum) {
  supportedChain(chainId);
  if (!provider?.request) throw new Error('Open PayGuard in a browser with an EVM wallet.');
  if (Number(await provider.request({ method: 'eth_chainId' })) !== chainId) {
    throw new Error('Select the invoice testnet in your wallet, then review again.');
  }
  const accounts = await provider.request({ method: requestAccess ? 'eth_requestAccounts' : 'eth_accounts' });
  if (!accounts?.[0]) throw new Error('Connect a testnet wallet before continuing.');
  if (Number(await provider.request({ method: 'eth_chainId' })) !== chainId) {
    throw new Error('Wallet network changed while connecting. Review again.');
  }
  return address(accounts[0]);
}

export async function dispatch(transaction, account, provider = globalThis.ethereum) {
  try {
    if (await walletAccount(transaction.chainId, false, provider) !== account) {
      throw new Error('The connected account changed. Review again.');
    }
  } catch (cause) {
    throw Object.assign(new Error('Wallet verification failed before sending.', { cause }), { beforeSend: true });
  }
  const { to, value, data, chainId } = transaction;
  return provider.request({ method: 'eth_sendTransaction', params: [{
    from: account, chainId: numberToHex(chainId), to, value: numberToHex(value), data
  }] });
}
