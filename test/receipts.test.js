import assert from 'node:assert/strict';
import test from 'node:test';
import { encodeAbiParameters, encodeEventTopics, erc20Abi } from 'viem';
import { checkReceipt } from '../src/core/receipts.js';

const account = '0x'+'12'.repeat(20), address = '0x'+'34'.repeat(20), token = '0x'+'56'.repeat(20);
const hash = '0x'+'ab'.repeat(32), blockHash = '0x'+'cd'.repeat(32);
const payment = { account,address,token,hash,chainId:11155111,firstBlock:'10',baseUnits:'25', action:'pay',
  transaction:{ to:token,data:'0x1234',value:'0' } };
function receipt(logs=[], options={}) {
  return { getChainId:async()=>11155111,getBlockNumber:async()=>12n,
    getTransaction:async()=>({hash,from:account,to:token,input:'0x1234',value:0n,blockHash}),
    getTransactionReceipt:async()=>({transactionHash:hash,status:'success',blockNumber:11n,blockHash,logs,...options}) };
}
function transfer(from,to,value) {
  return {address:token, topics:encodeEventTopics({abi:erc20Abi,eventName:'Transfer',args:{from,to}}),
    data:encodeAbiParameters([{type:'uint256'}],[value])};
}
test('exact ERC-20 delivery must match the approved transfer', async () => {
  assert.equal(await checkReceipt(payment,receipt([transfer(account,address,25n)])),'paid');
  await assert.rejects(checkReceipt(payment,receipt([transfer(account,address,24n)])),/delivery/);
  await assert.rejects(checkReceipt(payment,receipt([],{blockNumber:9n})),/predates/);
  await assert.rejects(checkReceipt(payment,receipt([],{blockNumber:12n})),/second Sepolia/);
  assert.equal(await checkReceipt(payment,receipt([],{status:'reverted'})),'failed');
});
test('funding requires a receipt for the expected token shortfall delivered to this wallet', async () => {
  const attempt = {...payment,action:'fund',fundingUnits:'18'};
  assert.equal(await checkReceipt(attempt,receipt([transfer(address,account,18n)])),'funded');
  await assert.rejects(checkReceipt(attempt,receipt([transfer(account,address,18n)])),/delivery/);
});

test('incomplete saved payment records fail reconciliation with a clear error', async () => {
  const client = receipt();
  for (const broken of [{...payment, transaction: undefined}, {...payment, account: undefined},
    {...payment, transaction: {...payment.transaction, value: undefined}}]) {
    await assert.rejects(checkReceipt(broken, client), /incomplete/);
  }
});

test('receipt reconciliation rejects mismatched transaction identity', async () => {
  const client = receipt([transfer(account,address,25n)]);
  const tx = await client.getTransaction();
  client.getTransaction = async () => ({...tx, hash: '0x' + 'ff'.repeat(32)});
  await assert.rejects(checkReceipt(payment, client), /does not match/);
});
