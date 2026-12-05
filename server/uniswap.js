import { randomUUID } from 'node:crypto';
import { ServiceError, postJson, requireFields } from './errors.js';

const native = '0x0000000000000000000000000000000000000000';
const sepolia = 11155111;
const router = '0x7e4f6c5e954da5c61b3423d81e2277431ac043f3';
const uint256 = (1n << 256n) - 1n;
const address = value => typeof value === 'string' && /^0x[0-9a-f]{40}$/i.test(value) && BigInt(value) > 2n;
const amount = value => typeof value === 'string' && /^[1-9]\d{0,77}$/.test(value) && BigInt(value) <= uint256;
const equalAddress = (a, b) => typeof a === 'string' && a.toLowerCase() === b.toLowerCase();

export function createUniswap(env, fetcher = fetch, now = Date.now) {
  const quotes = new Map();
  const post = (path, body) => {
    if (!env.UNISWAP_API_KEY) throw new ServiceError(503, 'Uniswap is not configured.');
    return postJson('https://trade-api.gateway.uniswap.org/v1/' + path, {
      'x-api-key': env.UNISWAP_API_KEY, 'x-universal-router-version': '2.1.2',
    }, body, fetcher);
  };
  return {
    async quote(body, session) {
      requireFields(body, ['tokenOut', 'amount', 'swapper', 'slippageBps']);
      if (!address(body.tokenOut) || !address(body.swapper) || !amount(body.amount) ||
          !Number.isInteger(body.slippageBps) || body.slippageBps < 1 || body.slippageBps > 100) {
        throw new ServiceError(400, 'Invalid token, amount, wallet or slippage (1–100 basis points).');
      }
      const issued = now();
      for (const [id, entry] of quotes) if (entry.expires <= issued) quotes.delete(id);
      if (quotes.size >= 128) throw new ServiceError(429, 'Quote capacity reached. Try again in a minute.');
      const result = await post('quote', {
        type: 'EXACT_OUTPUT', tokenIn: native, tokenOut: body.tokenOut,
        tokenInChainId: sepolia, tokenOutChainId: sepolia, amount: body.amount,
        swapper: body.swapper, protocols: ['V3'], slippageTolerance: body.slippageBps / 100,
      });
      const quote = result?.quote;
      if (result?.routing !== 'CLASSIC' || result.permitData || result.permitTransaction ||
          quote?.chainId !== sepolia || !equalAddress(quote.swapper, body.swapper) ||
          !equalAddress(quote.input?.token, native) || !amount(quote.input?.amount) ||
          !equalAddress(quote.output?.token, body.tokenOut) || quote.output?.amount !== body.amount ||
          (quote.output.recipient && !equalAddress(quote.output.recipient, body.swapper))) {
        throw new ServiceError(502, 'Provider quote does not match the requested testnet trade.');
      }
      const quoteId = randomUUID();
      const maxIn = (BigInt(quote.input.amount) * BigInt(10_000 + body.slippageBps) + 9_999n) / 10_000n;
      quotes.set(quoteId, { quote, session, maxIn, expires: issued + 60_000, deadline: Math.floor(issued / 1000) + 120 });
      return { routing: 'CLASSIC', quote, quoteId };
    },
    async swap(body, session) {
      requireFields(body, ['quoteId']);
      const saved = quotes.get(body.quoteId);
      if (!saved || saved.session !== session || saved.expires <= now()) {
        throw new ServiceError(409, 'Quote expired or unavailable. Request a new quote.');
      }
      // Consume before awaiting to prevent concurrent construction from the same quote.
      quotes.delete(body.quoteId);
      const { swap } = await post('swap', { quote: saved.quote, deadline: saved.deadline, simulateTransaction: true });
      const validValue = typeof swap?.value === 'string' && /^(?:\d{1,78}|0x[\da-fA-F]{1,64})$/.test(swap.value);
      if (swap?.chainId !== sepolia || !equalAddress(swap.to, router) || !equalAddress(swap.from, saved.quote.swapper) ||
          typeof swap.data !== 'string' || !/^0x(?:[0-9a-fA-F]{2}){4,32768}$/.test(swap.data) ||
          !validValue || BigInt(swap.value) <= 0n || BigInt(swap.value) > saved.maxIn) {
        throw new ServiceError(502, 'Provider returned an unexpected swap transaction.');
      }
      return { swap: { chainId: sepolia, to: swap.to, from: swap.from, data: swap.data, value: swap.value } };
    },
  };
}
