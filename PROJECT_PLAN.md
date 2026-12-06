# PayGuard project plan and continuation guide

The working repository is `Jmohak2004/payguard`, branch `main`. The first commit is `6a3a540` on December 3, 2026. Preserve that history. The requested release range is 48–57 new commits after that baseline. The initial checkpoint at `be35a55` contains the first 45. Use `git rev-list --count 6a3a540..HEAD` for the current number.

## Product and implementation plan

| Milestone | Implementation and acceptance condition | State |
| --- | --- | --- |
| Seller directory | Save an independently confirmed seller, chain, token and spending limit. Reject unconfirmed input. Re-read ENS and metadata before payment. | Implemented in `src/desk.js`, `src/core` and `src/providers/ens.js`. Practice, fixtures and the public ENS readiness probe have independent tests. |
| Invoice intake | Accept bounded UTF-8 text, JSON or uploaded files. Treat model output as untrusted fields. Keep approval outside extraction. | Implemented in `src/core/invoice.js`, `server/extraction.js` and `src/ui`. Live extraction requires a local API key. |
| Policy and funding | Produce PAY, ASK or BLOCK against the selected saved seller. Check address, preference changes, duplicate number and amount limit. Quote only the token shortfall near the due date. | Implemented in `policy.js` and `funding.js`. Live SaucerSwap quote verified. Exact-output Uniswap envelopes and decoded commands have local fixture coverage. |
| Approval and payment | Bind an expiring, single-use approval to each wallet action. Reserve before sending. Validate receipts and delivered units. Review again after funding. | Implemented in `wallet.js`, `settle.js`, `receipts.js` and the desk. Concurrency, expiry, cancellation and uncertain-send recovery have regression tests. Signed testnet execution requires an authorized wallet. |
| Audit | Preserve local decision digests and receipt evidence. Anchor to an existing HCS topic through a loopback relay. Recover using the original transaction ID. | Local journal, restart recovery and SDK construction tested. A real HCS consensus sequence requires an operator and topic. |
| User interface | Provide seller, invoice and activity views, separate practice/testnet stores, actionable reasons, receipt recovery and accessible controls. | Implemented and tested against the production bundle in Chromium, including a 360 px viewport, cross-tab race and automated accessibility checks. |
| Release | Ship a reproducible build, tests, demo, license, provider docs, feedback and deployment from the existing repository. | Artifacts are versioned. `.github/workflows/verify.yml` tests the build and deploys only `dist/` on successful pushes to main. The original source repository remains private. |

## Resume from a clean checkout

1. Inspect `git remote -v`, `git status -sb`, `git log -5 --oneline` and this file. Check the latest CI run on the same SHA before modifying the release. The original design is [archived here](docs/superpowers/specs/2026-12-03-payguard-design.md).
2. Use Node 24. Run `npm ci --ignore-scripts`, `npm test`, `npm run build`, `npx --no-install playwright install chromium` and `npm run test:browser`. The browser suite launches a loopback preview. Relay tests require permission to bind loopback sockets.
3. Run `npm run test:live` with network access for public read-only checks. It discovers a WHBAR pool and queries ENS on Sepolia. The configured-name probes skip without names. Run `npm audit --audit-level=high` against the current registry. At this release the SDK dependency chain had eight low-severity findings associated with elliptic. The forced downgrade proposed by npm is a breaking SDK change.
4. Use `npm start` to run the built app with the local relay. For a quick walkthrough, use the Pages demo or the [captioned recording](public/payguard-walkthrough.mp4). The hosted frontend has no provider secrets. API-backed features require the local loopback origin.
5. For publication checks run `gh run list --workflow verify.yml --limit 3`, inspect the latest run for the intended commit, then request the published index and referenced assets. Use the actual remote head and deployment result in release reports.

## Verified release checkpoint

At commit `6b80173`, a clean Node 24 install passed all 39 application and relay tests and all 10 browser tests. GitHub Actions repeated the suite on Linux, built the production bundle and deployed it from this repository. A fresh Chromium session against the public URL received HTTP 200, saved a practice seller, approved a practice invoice and observed BLOCK on a repeated invoice. The recording is 2 minutes 3 seconds. [Verified workflow run](https://github.com/Jmohak2004/payguard/actions/runs/47616917044) · [Published workspace](https://jmohak2004.github.io/payguard/)

The read-only network run passed the Hedera router quote and Sepolia readiness-name checks. Two project-name checks skipped because registered names were unavailable. Provider-contract tests use fixtures. A public deployment and these read-only results establish neither a signed payment nor contest submission.

## Outstanding external acceptance evidence

| Evidence needed | Prerequisites and next operation | Completion evidence |
| --- | --- | --- |
| Project-owned ENS seller and agent | Use the authorized name-owning wallet and provision agent text records, seller address and payment preferences as described in [the provider guide](docs/providers.md). Then set `SELLER_ENS`, `SELLER_CHAIN_ID`, and `AGENT_ENS` for the live suite. | Two additional passing probes with independently verified names, chain and payee. |
| Hedera execution and HCS | Fund a testnet wallet and authorize the invoice in the live desk. Configure the testnet topic and its authorized local operator as described in [the relay guide](docs/service.md). | A signed swap when funding is required, an independently approved seller transfer and an HCS consensus sequence matching a stored digest. |
| Sepolia Uniswap execution | Configure a local Uniswap API key and select a preferred token with adequate V3 liquidity. Review the quote and capped input, sign funding, reconcile, then review the invoice again. | The authenticated quote and separate wallet-authorized swap and payment receipts. |
| Model extraction | Configure the local model API key, opt in to sending a test invoice, inspect the extracted fields and run the usual checks. | Successful structured response from the real provider and independently verified decision. |
| Competition submission | The included recording demonstrates Practice. Capture actual live operations if entering a live track. Verify entrant eligibility, repository visibility, dates, and any required forms with the organizer. | Entrant-authorized submission and feedback confirmations. No submission or prize eligibility is asserted. |

Keep credentials, wallet keys, raw private invoices and operator state out of Git. Append public transaction IDs and test outcomes only after verifying them. The local journal is browser-profile specific. Clearing it during payment recovery can erase the evidence needed to prevent duplicate payment.
