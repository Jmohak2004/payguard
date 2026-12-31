# Local provider relay

PayGuard can run as a static app. The optional relay keeps provider credentials on the operator’s machine and serves the built app and API from one origin. Use an operator-controlled, single-user machine. Local processes and browser extensions with access to that origin are inside the trust boundary.

## Start

Use the Node version in `.nvmrc`, then run these commands from the repository root.

```sh
npm ci
cp .env.example .env
npm run build
npm start
```

Open `http://127.0.0.1:8787`. Add credentials only for the desired integrations. Every hosted static copy has its own browser storage. Run the app on the local relay origin to use secret-backed integrations.

For development, start the relay and `npm run dev` in separate terminals. Open the exact loopback origin in `PAYGUARD_UI_ORIGIN`. The development proxy forwards `/api` to port 8787. To serve the built app on a different port, change `PAYGUARD_PORT` and use that port in the browser.

| Capability | Local variables | Data sent |
| --- | --- | --- |
| OpenAI extraction | `OPENAI_API_KEY`, optional `OPENAI_MODEL` | The selected invoice text, capped at 16 KiB |
| Uniswap V3 on Sepolia | `UNISWAP_API_KEY` | Wallet address, token contract, amount and slippage |
| Hedera Consensus Service | `HEDERA_OPERATOR_ID`, `HEDERA_OPERATOR_KEY`, `HEDERA_KEY_TYPE`, `HEDERA_TOPIC_ID` | SHA-256 digest with format version, signed and paid for by the testnet operator |

Copy credentials into the ignored `.env` file or provide them through the process environment. Provider credentials belong in server variables. Variables prefixed with `VITE_` are public build inputs.

## API

`GET /api/status` reports available capabilities, sets a same-site HttpOnly cookie and returns a per-session request token. The browser client supplies the matching cookie, Origin and `X-PayGuard-Token` on POST requests. Session credentials expire when the relay restarts. The relay binds to IPv4 loopback, checks the HTTP Host and port, and exposes no cross-origin access policy. It processes up to six provider requests concurrently and 40 requests per minute.

Wrong methods on known routes return HTTP 405. A declared `Content-Length` above 64 KiB is rejected with HTTP 413 before the body is read. When the limit is reached the relay answers HTTP 429 with `Retry-After: 60`. Static files support single `bytes` Range requests, so the walkthrough video can seek. Hashed files under `/assets/` are served as immutable. Other responses stay `no-store`.

| POST route | Accepted JSON | Response |
| --- | --- | --- |
| `/api/extract` | `{text}` | `{invoice}` with seller, number, address, decimal amount, token, chainId and due |
| `/api/uniswap/quote` | `{tokenOut,amount,swapper,slippageBps}` | CLASSIC V3 quote and an opaque local quoteId |
| `/api/uniswap/swap` | `{quoteId}` | Unsigned Sepolia transaction for the wallet to review |
| `/api/audit` | `{digest}` | Consensus sequence, topicId, and transactionId |

Extraction uses the Responses API with strict JSON Schema, no tools and `store: false`. Model output is a proposed invoice. PayGuard’s deterministic checks and wallet approval run separately. A refusal, missing field or malformed output returns HTTP 422. [Structured Outputs](https://platform.openai.com/docs/guides/structured-outputs)

The Uniswap adapter requests exact output with native Sepolia ETH and a maximum slippage of 100 basis points. Each local quote ID is session-bound, lasts 60 seconds and supports a single calldata request. Router version 2.1.2 and a short Unix timestamp deadline are pinned. The relay verifies the returned chain, recipient wallet, router, input value and transaction envelope. The browser also checks decoded calldata before showing the wallet prompt. Liquidity and wallet gas balance determine whether a particular token can be funded. [Swap API](https://developers.uniswap.org/docs/api-reference/create_swap_transaction) · [Supported chains and routers](https://developers.uniswap.org/docs/trading/swapping-api/supported-chains)

## HCS setup and recovery

Create or select a Hedera **testnet** topic that permits your testnet operator to submit messages. The SDK accepts an Ed25519 private key by default. Set `HEDERA_KEY_TYPE=ecdsa` for a compatible ECDSA operator. Funding the operator is necessary to pay HCS fees. Each submission caps the maximum transaction fee at one testnet HBAR. [Hedera topic messages](https://docs.hedera.com/hedera/sdks-and-apis/sdks/consensus-service/submit-a-message)

The relay writes the allocated transaction ID to an operator-private journal before sending. The default journal is `~/.local/state/payguard/hcs-testnet/<topic>/<operator>/`. Set `PAYGUARD_STATE_DIR` to choose a persistent directory. Concurrent retries for the same digest share one operation. After interruption the relay queries the original transaction ID. Preserve this journal across restarts and backups.

If a result stays uncertain, compare the saved transaction ID and digest against the testnet mirror node before any manual recovery. A journal entry with a saved ID and no sequence means consensus remains unconfirmed. Network history and SDK receipt retention can limit automatic recovery. On successful anchoring the topic contains a public digest and transaction metadata. A digest alone does not prove the truth of the invoice or the identity of its issuer.

## Verify

```sh
npm run test:relay
```

The suite uses temporary directories, ephemeral loopback ports and injected responses for external providers. It checks CSRF controls, origin and method restrictions, payload bounds, static-file containment, exact-output quote binding, model refusals, HCS deduplication and restart recovery. External keys and token transfers are unnecessary for this suite.
