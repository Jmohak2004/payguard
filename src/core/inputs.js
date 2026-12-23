import { getAddress, isAddress, zeroAddress } from 'viem';

export const CHAINS = Object.freeze({
  296: { name: 'Hedera testnet', symbol: 'HBAR', decimals: 8 },
  11155111: { name: 'Ethereum Sepolia', symbol: 'ETH', decimals: 18 }
});

export function supportedChain(value) {
  const id = typeof value === 'number' ? value :
    typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
  if (!Object.hasOwn(CHAINS, id)) throw new Error('Choose Hedera testnet or Ethereum Sepolia.');
  return id;
}

export function sellerName(value) {
  const name = String(value ?? '').trim().toLowerCase();
  if (name.length > 253 || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+eth$/.test(name)) {
    throw new Error('Enter a valid ASCII .eth seller name.');
  }
  return name;
}

export function address(value) {
  if (typeof value !== 'string' || !isAddress(value) || value.toLowerCase() === zeroAddress) {
    throw new Error('Enter a valid nonzero EVM address with a valid checksum or lowercase spelling.');
  }
  return getAddress(value);
}

export function asset(value) {
  return value === 'native' ? value : address(value).toLowerCase();
}

export function decimal(value) {
  if (typeof value !== 'string' || value.length > 80 || !/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value) || !/[1-9]/.test(value)) {
    throw new Error('Use a positive decimal amount written as text.');
  }
  return value;
}

export function units(value, decimals) {
  const [whole, fraction = ''] = decimal(value).split('.');
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36 || fraction.length > decimals) {
    throw new Error('Amount exceeds the precision supported by this asset.');
  }
  const n = BigInt(whole + fraction.padEnd(decimals, '0'));
  if (n >= 2n ** 256n) throw new Error('Amount exceeds the supported range.');
  return n;
}
