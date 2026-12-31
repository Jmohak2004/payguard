# PayGuard

PayGuard checks whether an invoice pays the independently confirmed seller, prepares a testnet funding plan and asks for approval before opening a wallet. Practice mode runs locally without provider accounts. Live mode supports Hedera testnet (296) and Ethereum Sepolia (11155111).

**[Live hosted demo (Sepolia, live testnet mode)](https://payguard-pied.vercel.app)** · [Open the app](https://payguard-pied.vercel.app/app/) · [Open PayGuard](https://jmohak2004.github.io/payguard/) · [Watch the two-minute practice walkthrough](https://jmohak2004.github.io/payguard/payguard-walkthrough.mp4) · [Provider setup](docs/providers.md) · [Local relay](docs/service.md) · [Project plan and handoff](PROJECT_PLAN.md)

## Run

Use Node 24 and npm. From the repository root run:

```sh
npm ci --ignore-scripts
npm run build
npm start
```

Open **http://127.0.0.1:8787**. In **Sellers**, enter a practice ENS name, choose a network and limit, and confirm the independent identity check. In **Workspace**, select the seller, click **Use practice invoice**, then **Verify invoice**. Inspect the recipient and funding plan, approve, and open **Activity** for the receipt. Changing the payee or submitting the same paid invoice demonstrates a block. Raising the amount above the saved limit demonstrates a review request.

Use **Remove** on a saved seller to delete it. Its pending approvals stop working. Save and confirm the seller again before paying its invoices.

For development use `npm run dev`. The Vite server proxies local API calls to port 8787. Copy `.env.example` to `.env` before configuring any optional providers. Browser-exposed `VITE_SEPOLIA_RPC` and `VITE_HEDERA_RPC` can override the public RPC URLs at build time. Keep provider secrets in the local relay. Only the contents of `dist/` belong on a static web host.

## Invoice input

Paste JSON, enter one labeled field per line, or import a UTF-8 TXT or JSON file up to 16 KiB. Required fields are `seller`, `number`, `address`, `chainId`, `token`, `amount` and `due`. Use an exact decimal string for the amount and YYYY-MM-DD for the date. The asset is `native` or a token contract address. **Use practice invoice** generates a valid copy for the selected practice seller. In live mode a separate checkbox authorizes sending free text to the configured extraction service.

### International invoices

Use **Invoice format → Insert blank template** for a new draft. The local text parser recognizes the following labels. JSON uses the English keys exactly as shown. Each field may occur once, including across languages.

| English | Español | Français |
| --- | --- | --- |
| seller | vendedor | vendeur |
| number | número | numéro |
| address | dirección | adresse |
| chainId | red | réseau |
| token | activo | actif |
| amount | importe | montant |
| due | vencimiento | échéance |

For example, replace the recipient with your independently confirmed practice address before verifying this Spanish invoice.

```text
vendedor: design-studio.eth
número: INV-2028-02
dirección: 0x1212121212121212121212121212121212121212
red: 296
activo: native
importe: 0.125
vencimiento: 2028-02-29
```

Keep ASCII identifiers, decimal points and ISO dates in every language. Review shows the original amount alongside the browser’s local format when they differ. The due date follows UTC calendar days. Expired approvals require a new review. Editing or importing a draft resets AI extraction consent.

### Check multiple invoices

In **Workspace**, open **Check multiple invoices** and select up to 50 UTF-8 TXT or JSON files, each at most 16 KiB. The check runs locally against the current environment’s saved sellers and payment history. It uses the same labels and exact decimal rules as single-file import. One unreadable file does not prevent the others from being checked.

- **Show flagged files only** highlights malformed inputs, duplicate bills, existing reservations, missing seller routes, recipient differences, and amount or precision issues. All copies of the same seller and invoice number are flagged across networks.
- **Load for review** puts one readable invoice in the editor. Clear any existing draft first. Independently select the saved seller and use **Verify invoice** for current records and funding. The batch check cannot authorize a payment.
- **Clear file list** discards the in-memory batch. **Clear invoice** separately clears the editor. Switching environments clears both. Selecting another batch replaces the entire list.

### Reconcile and export

1. Open **Activity** and select **Needs follow-up** to find pending and dispatching attempts. Select **Payments** to include completed attempts. **Paid** and **Simulated** show one outcome across all networks.
2. Search by seller or invoice. Both date boundaries include the entire UTC day. Changing the history timestamp display affects only the displayed time.
3. Expand the totals to see paid and simulated amounts grouped separately by chain and asset. Funding swaps and unresolved attempts do not contribute.
4. Export filtered payments as CSV, including matches beyond the first 25 visible records. Import identifiers and amounts as text in spreadsheets. The full JSON export ignores filters and includes all events and payments in the selected environment.
5. Use **Download payment record** for a single attempt. Check its status and environment before sharing. Downloads may contain addresses and transaction details. A simulated or pending record does not establish settlement. Transaction hashes in payment rows and receipts link to Etherscan on Sepolia and HashScan on Hedera testnet.

## How payment works

| Stage | Behavior |
| --- | --- |
| Confirm seller | Save the independently obtained ENS name, payment chain, asset and per-invoice limit. Live mode reads a chain-specific address, asset metadata and the binary payment-preference record. |
| Verify | BLOCK covers recipient mismatches and duplicate or pending bills. ASK covers missing or changed records, unresolved funding and invoices over the saved limit. Only PAY can produce an approval. |
| Plan | Pay from an existing balance when possible. A token shortfall within 48 hours of the UTC due date triggers an exact-output native-to-token quote. The plan shows a 0.50% slippage cap and estimated network fee. Earlier shortfalls wait for a later review. |
| Approve | The desk binds a single-use approval to the invoice, saved contact revision, wallet and transaction. It checks current records again and atomically reserves the invoice number before wallet submission. Funding a shortfall and paying the seller require separate approvals. |
| Reconcile | Pending or unknown wallet outcomes remain reserved. Activity can verify a recovered transaction hash against the approved call, amount and wallet. Token delivery requires matching transfer logs. |
| Audit | Each decision appends a SHA-256-linked event to local storage. A configured local relay submits the digest to a Hedera testnet topic and records its consensus receipt. Pending digests can be retried from Activity. |

The UI and decision engine run in the browser. IndexedDB serializes competing tabs for the same origin. The optional loopback Node service handles model extraction, authenticated Uniswap requests and HCS operator signing. Invoice payment keys stay with the user's wallet. The system assumes a trusted browser and local operator. [Transaction authorization guidance](https://cheatsheetseries.owasp.org/cheatsheets/Transaction_Authorization_Cheat_Sheet.html)

## Bloxchain payment vault

Every approval is a Bloxchain transaction on a governed Sepolia vault: PAY within the limit executes from the governed vault; ASK becomes a pending on-chain request in the vault that the owner approves or cancels on-chain; BLOCK never touches the chain. [Vault setup, roles and demo](docs/bloxchain-vault.md)

## Live ENS identity (Ethereum Sepolia, ENSv2)

- Agent: [payguard.eth](https://sepolia.app.ens.domains/payguard.eth). Seller: [north-studio.eth](https://sepolia.app.ens.domains/north-studio.eth).
- Registration: [payguard.eth](https://sepolia.etherscan.io/tx/0x062a0108b1e468e3ca5a3401e4ea5f3bb64a2e5b8a7fff09608b89cb40223c96), [north-studio.eth](https://sepolia.etherscan.io/tx/0x30959db48bff2ed5761737ebb5b7f7929834f264f517a2d9efda0964eb4491de); records: [multicall](https://sepolia.etherscan.io/tx/0x3cca9ad793f064e6c13f9dbd495e7b8b7d8fff10bf0ce9673df4e02bab903634); resolver proxy [0xDEE21EE3025C27A673E6E75878b56BF13B6E1546](https://sepolia.etherscan.io/address/0xDEE21EE3025C27A673E6E75878b56BF13B6E1546).
- The vault paid the ENS-resolved seller: [0x65a0…adde](https://sepolia.etherscan.io/tx/0x65a09850f991ef9002f300546095eb1eb919092e7103401a3ab2c8031406adde). Evidence and scripts: [docs/bloxchain-vault.md](docs/bloxchain-vault.md), `scripts/ens-register.js`, `deployments/ens-sepolia.json`.
- Hosted demo: [https://payguard-pied.vercel.app](https://payguard-pied.vercel.app) (workspace at [https://payguard-pied.vercel.app/app/](https://payguard-pied.vercel.app/app/)), published as payguard.eth's `agent-endpoint[web]` record ([tx](https://sepolia.etherscan.io/tx/0xab82e38e12212b9510e2282095e5f1b753e418f758f0f59ff5c8206ad664df75)). Lookups and the read-only vault list are open; approve, reject and submit need a demo key. Locally, after `npm run build && npm start`, the landing page is at http://127.0.0.1:8787/ and the app is at http://127.0.0.1:8787/app/. See [docs/hosted-demo.md](docs/hosted-demo.md).
- Probe: `AGENT_ENS=payguard.eth SELLER_ENS=north-studio.eth SELLER_CHAIN_ID=11155111 node --test test/providers.live.js`.

## Integration entry points

- ENSv2 resolution and unsigned record provisioning are in [ens.js](src/providers/ens.js) and [records.js](src/providers/records.js). [ENS and provider guide](docs/providers.md)
- Hedera exact-output pricing and wallet call construction are in [saucerswap.js](src/providers/saucerswap.js). Digest anchoring and uncertain-send recovery are in [audit.js](server/audit.js).
- The Uniswap quote request starts at [server/uniswap.js line 21](https://github.com/Jmohak2004/payguard/blob/main/server/uniswap.js#L21), swap construction at [line 48](https://github.com/Jmohak2004/payguard/blob/main/server/uniswap.js#L48), browser binding at [src/providers/uniswap.js line 6](https://github.com/Jmohak2004/payguard/blob/main/src/providers/uniswap.js#L6), and command validation at [uniswap-calldata.js line 37](https://github.com/Jmohak2004/payguard/blob/main/src/providers/uniswap-calldata.js#L37). [Integration feedback](FEEDBACK.md)

## Verify

```sh
npm test
npm run test:relay # relay and provider routes only
npm run build
npx --no-install playwright install chromium
npm run test:browser
npm run test:live
npm audit --audit-level=high
npm run vault:demo -- status
```

The offline/provider-contract tests cover validation, approvals, receipts and the local relay. Playwright checks the built app, cross-tab double approvals, mobile layout and automated accessibility rules on all three primary views. The read-only live probes discover a Hedera liquidity pool and resolve the official ENS readiness name on Sepolia. Set registered project names to run the two additional probes in the provider guide. The GitHub verification workflow requires no provider credentials. [Accessibility criteria used by browser checks](https://www.w3.org/TR/WCAG22/)

## Limits and evidence

The included video shows a simulated payment. The live probes establish RPC reachability, a router quote and ENS resolution. Live Bloxchain vault transactions are in [docs/bloxchain-vault.md#evidence](docs/bloxchain-vault.md#evidence). A signed swap, a seller payment, an HCS sequence, project-owned ENS records and an authenticated model or Uniswap request each require separate provider or wallet evidence.

Seller verification depends on independently confirming the name before saving it and on the seller publishing records. An already-compromised name can pass these checks. Testnet quotes do not represent real market prices. Duplicate protection is local to one browser profile, origin and environment. Clearing site data, using another device or sending directly from a wallet bypasses that local history. Each browser origin retains its own audit chain. Anyone who controls the local store can rewrite an unanchored history. Automated checks cover selected accessibility and security properties. No independent certification has been obtained.

## AI tools used

Built with Muse Code CLI with the muse-spark-1.3 model (implementation of the Bloxchain vault integration, scripts, tests, docs drafting) and Grok Bot (research, spec, review and planning). Humans reviewed every commit.

[Original project design](docs/superpowers/specs/2026-12-03-payguard-design.md) · [MIT license](LICENSE)
