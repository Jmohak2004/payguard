// This utility prints record arguments and unsigned calldata. Record owners
// select their current resolver and authorize any writes in their own wallet.
import { agentRecordCalls, sellerRecordCalls } from './records.js'

const [mode, name, ...args] = process.argv.slice(2)
try {
  let calls
  if (mode === 'seller' && args.length >= 3) {
    const [chainId, payee, ...assets] = args
    calls = sellerRecordCalls({ name, chainId: Number(chainId), payee, assets })
  } else if (mode === 'agent' && args.length === 2) {
    calls = agentRecordCalls({ name, endpoint: args[0], context: args[1] })
  } else {
    throw new Error('Use seller NAME CHAIN_ID PAYEE native|TOKEN... or agent NAME HTTPS_ENDPOINT DESCRIPTION.')
  }
  console.log(JSON.stringify({ network: 'Ethereum Sepolia', chainId: 11155111, calls }, null, 2))
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
