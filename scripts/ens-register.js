#!/usr/bin/env node
/**
 * Register PayGuard's two ENSv2 names on Ethereum Sepolia and publish the
 * records the app reads. Run: node --env-file-if-exists=.env scripts/ens-register.js
 *
 * Env: OWNER_PRIVATE_KEY (0x prefix optional), SEPOLIA_RPC_URL,
 *      AGENT_LABEL (default payguard), SELLER_LABEL (default north-studio),
 *      SELLER_PAYEE, AGENT_ENDPOINT. Never prints keys.
 * Flow: mint MockUSDC -> approve registrar -> deploy the owner's Permissioned
 * Resolver proxy -> commit, wait 60s+, register both -> look up the resolver
 * fresh -> publish records in one multicall. Output: deployments/ens-sepolia.json.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import {
  createPublicClient, createWalletClient, encodeAbiParameters, encodeFunctionData, erc20Abi,
  getAddress, http, keccak256, parseAbi, parseEventLogs, stringToHex, zeroAddress,
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { sepolia } from 'viem/chains'
import { agentRecordCalls, sellerRecordCalls } from '../src/providers/records.js'

const REGISTRAR = '0xf633e7FC17e2bbE0D0965D18ec1821dcB754a3d3'
const MOCK_USDC = '0x240b0316Df57887DBBE58b586508b19e633a14aa'
const FACTORY = '0xda70306c98e97ece36f997a21368e53298572991'
const RESOLVER_IMPL = '0x115eb53f0c60696633855f90b138178fb40b2b2c'
const ALL_ROLES = BigInt('0x' + '1'.repeat(64))
const DURATION = 31536000n
const NO_REFERRER = `0x${'0'.repeat(64)}`

const registrarAbi = parseAbi([
  'function isAvailable(string label) view returns (bool)',
  'function getRegisterPrice(string label, uint64 duration, address paymentToken) view returns (uint256 base, uint256 premium)',
  'function makeCommitment(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, bytes32 referrer) view returns (bytes32)',
  'function commit(bytes32 commitment)',
  'function register(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, address paymentToken, bytes32 referrer) returns (uint256)',
])
const factoryAbi = parseAbi([
  'function deployProxy(address implementation, uint256 salt, bytes data) returns (address)',
  'event ProxyDeployed(address indexed sender, address indexed proxyAddress, uint256 salt, address implementation)',
])
const resolverAbi = parseAbi([
  'function initialize((address account, uint256 roleBitmap)[] grants, bytes[] calls)',
  'function multicall(bytes[] data) returns (bytes[])',
])
const mockAbi = parseAbi(['function mint(address to, uint256 amount)'])

const rawKey = process.env.OWNER_PRIVATE_KEY?.trim()
if (!rawKey) throw new Error('OWNER_PRIVATE_KEY is not set.')
const account = privateKeyToAccount(rawKey.startsWith('0x') ? rawKey : `0x${rawKey}`)
const transport = http(process.env.SEPOLIA_RPC_URL || 'https://ethereum-sepolia-rpc.publicnode.com')
const client = createPublicClient({ chain: sepolia, transport })
const wallet = createWalletClient({ account, chain: sepolia, transport })
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const out = { chainId: sepolia.id, owner: account.address, transactions: {} }

async function send(label, request) {
  const hash = await wallet.writeContract(request)
  const receipt = await client.waitForTransactionReceipt({ hash })
  if (receipt.status !== 'success') throw new Error(`${label} reverted: ${hash}`)
  out.transactions[label] = { txHash: hash, explorerUrl: `https://sepolia.etherscan.io/tx/${hash}` }
  console.log(`${label}: ${hash}`)
  return receipt
}

async function pickLabel(preferred, fallbacks) {
  for (const label of [preferred, ...fallbacks]) {
    if (await client.readContract({ address: REGISTRAR, abi: registrarAbi, functionName: 'isAvailable', args: [label] })) return label
    console.log(`${label}.eth is taken, trying the next candidate`)
  }
  throw new Error(`No available label for ${preferred}.`)
}

async function main() {
  const payee = getAddress(process.env.SELLER_PAYEE || (await readFile('deployments/sepolia.json', 'utf8').then(JSON.parse)).demo.seller)
  const endpoint = process.env.AGENT_ENDPOINT || 'https://github.com/Jmohak2004/payguard'
  const vaultToken = (await readFile('deployments/sepolia.json', 'utf8').then(JSON.parse)).token
  const agentLabel = await pickLabel(process.env.AGENT_LABEL || 'payguard', ['payguard-agent', 'payguard-desk'])
  const sellerLabel = await pickLabel(process.env.SELLER_LABEL || 'north-studio', ['north-studio-in', 'atlas-studio'])
  const agentName = `${agentLabel}.eth`, sellerName = `${sellerLabel}.eth`
  console.log(`names: ${agentName} (agent), ${sellerName} (seller), payee ${payee}`)

  // Fee token: MockUSDC mint is open to anyone.
  const prices = await Promise.all([agentLabel, sellerLabel].map(label => client.readContract({
    address: REGISTRAR, abi: registrarAbi, functionName: 'getRegisterPrice', args: [label, DURATION, MOCK_USDC] })))
  const cost = prices.reduce((sum, [base, premium]) => sum + base + premium, 0n)
  const balance = await client.readContract({ address: MOCK_USDC, abi: erc20Abi, functionName: 'balanceOf', args: [account.address] })
  if (balance < cost) await send('mintMockUsdc', { address: MOCK_USDC, abi: mockAbi, functionName: 'mint', args: [account.address, 100_000_000n] })
  await send('approveRegistrar', { address: MOCK_USDC, abi: erc20Abi, functionName: 'approve', args: [REGISTRAR, cost] })

  // The owner's Permissioned Resolver proxy (one per account, shared by both names).
  const salt = BigInt(keccak256(encodeAbiParameters(
    [{ type: 'bytes32' }, { type: 'address' }, { type: 'uint256' }],
    [keccak256(stringToHex('OwnedResolver')), account.address, 0n])))
  const initData = encodeFunctionData({ abi: resolverAbi, functionName: 'initialize', args: [[{ account: account.address, roleBitmap: ALL_ROLES }], []] })
  const deployReceipt = await send('deployResolver', { address: FACTORY, abi: factoryAbi, functionName: 'deployProxy', args: [RESOLVER_IMPL, salt, initData] })
  const [deployed] = parseEventLogs({ abi: factoryAbi, eventName: 'ProxyDeployed', logs: deployReceipt.logs })
  const resolver = deployed.args.proxyAddress
  out.resolver = resolver
  console.log(`resolver proxy: ${resolver}`)

  // Commit both, wait out the 60 second minimum age, then register both.
  const labels = [agentLabel, sellerLabel]
  const secrets = labels.map(() => keccak256(stringToHex(crypto.randomUUID())))
  const args = (i) => [labels[i], account.address, secrets[i], zeroAddress, resolver, DURATION, NO_REFERRER]
  for (let i = 0; i < labels.length; i++) {
    const commitment = await client.readContract({ address: REGISTRAR, abi: registrarAbi, functionName: 'makeCommitment', args: args(i) })
    await send(`commit:${labels[i]}`, { address: REGISTRAR, abi: registrarAbi, functionName: 'commit', args: [commitment] })
  }
  console.log('waiting 70s for the commitment age...')
  await sleep(70_000)
  for (let i = 0; i < labels.length; i++) {
    await send(`register:${labels[i]}`, { address: REGISTRAR, abi: registrarAbi, functionName: 'register',
      args: [labels[i], account.address, secrets[i], zeroAddress, resolver, DURATION, MOCK_USDC, NO_REFERRER] })
  }

  // Look the resolver up fresh before writing, never trust the one we passed in.
  const live = await Promise.all([agentName, sellerName].map(name => client.getEnsResolver({ name })))
  if (live.some(addr => addr.toLowerCase() !== resolver.toLowerCase())) throw new Error(`Resolver mismatch: ${live.join(', ')}`)

  const calls = [
    ...sellerRecordCalls({ name: sellerName, chainId: sepolia.id, payee, assets: ['native', vaultToken] }),
    ...agentRecordCalls({ name: agentName, endpoint, context: 'PayGuard reviews invoices against independently saved seller records, pays small verified ones from a Bloxchain-governed vault, and asks a human to approve the rest.' }),
  ].map(call => call.data)
  await send('publishRecords', { address: resolver, abi: resolverAbi, functionName: 'multicall', args: [calls] })

  Object.assign(out, { agent: { name: agentName, endpoint }, seller: { name: sellerName, payee, preferenceAssets: ['native', vaultToken] }, updatedAt: new Date().toISOString() })
  await mkdir('deployments', { recursive: true })
  await writeFile('deployments/ens-sepolia.json', `${JSON.stringify(out, null, 2)}\n`)
  console.log(`done. AGENT_ENS=${agentName} SELLER_ENS=${sellerName}`)
}

main().catch(error => {
  console.error(`ens-register: ${error.shortMessage || error.message}`)
  process.exitCode = 1
})
