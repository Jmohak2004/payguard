import { bytesToHex, getAddress } from 'viem';
import { CHAINS } from './inputs.js';

export function practiceNetwork() {
  return {
    async resolve({ name, chainId, token }, saved) {
      const payee = saved?.address ?? getAddress(bytesToHex(crypto.getRandomValues(new Uint8Array(20))));
      const preferences = [{ chainId, token }];
      return { name, address: payee, preferences, rawPreference: JSON.stringify(preferences) };
    },
    async metadata(chainId, token) {
      return token === 'native' ? CHAINS[chainId] : { symbol: 'TEST', decimals: 6 };
    },
    async prepare() {
      return { action: 'simulate', plan: 'Record a simulated payment in this browser. No wallet or network transaction is involved.' };
    }
  };
}
