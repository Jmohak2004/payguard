# Hosted demo (Vercel)

Live URL: [https://payguard-pied.vercel.app](https://payguard-pied.vercel.app) (landing page). The invoice workspace is at [https://payguard-pied.vercel.app/app/](https://payguard-pied.vercel.app/app/). Locally, `npm run build && npm start` serves the same split at http://127.0.0.1:8787/ and http://127.0.0.1:8787/app/.

Public Sepolia-only demo: static `dist/` plus one Node serverless function
(`api/index.js`) running the existing relay. Vercel serves static files
itself; the function only handles `/api/*` via a rewrite that keeps the
original URL visible to the relay.

## Environment

Set these in the Vercel project (never commit secrets):

- `PAYGUARD_PUBLIC=1` — same-origin POST check (`Origin === https://host`),
  `Secure` session cookies.
- `PAYGUARD_SESSION_SECRET` — 64 hex chars, shared so serverless instances
  agree on session signatures.
- `DEMO_ADMIN_TOKEN` — demo key required as `x-demo-token` for
  `/api/vault/submit`, `/api/vault/approve`, `/api/vault/reject` and
  `/api/uniswap/swap`. Wrong or missing returns
  `401 { error: 'Demo key required.', code: 'demo_token_required' }`.
  Other routes (status, vault status/requests, audit, extract) stay open.
- `PAYGUARD_STATE_DIR=/tmp/payguard` — serverless disks are ephemeral.
- `VITE_DEFAULT_MODE=testnet` — start the UI in testnet mode
  (practice remains available via the mode toggle).
- Vault keys (`SEPOLIA_RPC_URL`, `BROADCASTER_PRIVATE_KEY`,
  `AGENT_PRIVATE_KEY`, `VAULT_ADDRESS`, ...), as for the local relay.

## Demo key flow

The UI sends the stored key from tab-scoped `sessionStorage` (`payguard_demo_token`).
On a 401 with code `demo_token_required` it prompts once
(`Enter the demo key to run vault actions`) and retries once. The key is stored
after a successful response. Cancelling or a second refusal throws `Demo key required.`

## Safety

The host holds testnet keys, so only connect wallets funded with
testnet-only assets. Sepolia only; no mainnet paths exist.

## Deploy

```sh
vercel deploy --prod
```
