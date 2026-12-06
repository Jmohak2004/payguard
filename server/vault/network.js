/** Official Sepolia network addresses, resolved via the SDK helpers. No hardcoded Bloxchain addresses. */
import { createRequire } from 'node:module';
import {
  resolveOfficialNetwork,
  assertNetworkIsOfficial,
  getOfficialBasicMint,
  getOfficialAddress,
  basicFactorySendGasLimit,
} from '@bloxchain/sdk';

export const SEPOLIA_CHAIN_ID = 11155111;

const require = createRequire(import.meta.url);
const official = require('@bloxchain/contracts/official-deployed-addresses.json');

const network = resolveOfficialNetwork(official, SEPOLIA_CHAIN_ID);
assertNetworkIsOfficial(network);

/** @returns {import('@bloxchain/sdk').ResolvedOfficialNetwork} the asserted-official Sepolia network record. */
export function getSepoliaNetwork() {
  return network;
}

/** @returns {{factory: `0x${string}`, implementation: `0x${string}`}} the official BasicFactory mint addresses. */
export function getVaultFactory() {
  return getOfficialBasicMint(network);
}

/** @returns {`0x${string}`} the official GuardControllerDefinitions address. */
export function getGuardControllerDefinitions() {
  return getOfficialAddress(network, 'GuardControllerDefinitions');
}

/** @returns {`0x${string}`} the official RuntimeRBACDefinitions address. */
export function getRuntimeRbacDefinitions() {
  return getOfficialAddress(network, 'RuntimeRBACDefinitions');
}

/** @returns {bigint} the gas limit to send a BasicAccount clone with on Sepolia. */
export function getFactorySendGasLimit() {
  return basicFactorySendGasLimit(network);
}
