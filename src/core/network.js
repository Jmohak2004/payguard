import { createPublicClient, erc20Abi, http } from 'viem';
import { hederaTestnet, sepolia } from 'viem/chains';
import { resolveAgent, resolveSeller } from '../providers/ens.js';
import { CHAINS, supportedChain } from './inputs.js';

const chains = { [hederaTestnet.id]: hederaTestnet, [sepolia.id]: sepolia };
const clients = new Map();

export function publicClient(chainId) {
  supportedChain(chainId);
  if (!clients.has(chainId)) {
    const chain = chains[chainId];
    const endpoint = chainId === sepolia.id
      ? import.meta.env?.VITE_SEPOLIA_RPC || 'https://ethereum-sepolia-rpc.publicnode.com'
      : import.meta.env?.VITE_HEDERA_RPC || 'https://testnet.hashio.io/api';
    clients.set(chainId, createPublicClient({ chain, transport: http(endpoint || undefined, { timeout: 12000, retryCount: 1 }), cacheTime: 0 }));
  }
  return clients.get(chainId);
}

export async function verifiedClient(chainId) {
  const client = publicClient(chainId);
  if (await client.getChainId() !== chainId) throw new Error('RPC endpoint returned the wrong network.');
  return client;
}

export function liveRecords() {
  return {
    resolve: ({ name, chainId }) => resolveSeller({ client: publicClient(sepolia.id), name, chainId }),
    agent: name => resolveAgent({ client: publicClient(sepolia.id), name }),
    async metadata(chainId, token) {
      if (token === 'native') return CHAINS[chainId];
      const client = await verifiedClient(chainId);
      const contract = { address: token, abi: erc20Abi };
      const [symbol, decimals] = await Promise.all(['symbol','decimals'].map(functionName =>
        client.readContract({ ...contract, functionName })));
      if (!/^[A-Za-z0-9._-]{1,16}$/.test(symbol) || decimals > 36) throw new Error('Token metadata is unsupported.');
      return { symbol, decimals };
    }
  };
}
