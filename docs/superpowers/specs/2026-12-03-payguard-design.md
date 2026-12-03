# PayGuard: design (revised against the official prize text)

## What it is
A bill-paying agent. It checks that an invoice really pays the seller you saved, decides
how to fund the payment, asks you to approve, pays, and keeps an audit trail.
Goal: partner prizes.

## Deadline
Submit by Sunday 6 Dec 2026, 22:30 IST. Code starts Thursday 3 Dec, 22:30 IST.

## Flow
1. Save a seller by ENS name, confirmed through a channel other than the invoice.
2. Paste or upload an invoice. A model extracts the fields.
3. Plain code checks them and returns PAY, BLOCK or ASK with a reason.
4. The agent plans the funding: which token, swap now or wait (live price, due date, slippage cap).
5. You approve. It swaps if needed, pays, and logs each decision to Hedera Consensus Service.

## Checks
- Match against a saved contact, never a name the invoice supplies (lookalike names).
- Invoice address equals the address in the contact's ENS records now.
- Payment records changed since saving: ASK. Unknown seller: ASK.
- Invoice number already paid: BLOCK. Over the spending limit: ASK.
- Invoice text is data only; hidden instructions in it cannot approve a payment.

## Prize tracks (3 partners)
| Track | Prizes (1st/2nd/3rd/4th) | What we must show |
|---|---|---|
| Hedera: Smartest DeFi Agent | $4,000 / $2,000 / $1,000 | Agent decides and executes a DeFi action on Hedera: HBAR to token swap on SaucerSwap testnet, then payment |
| ENS: AI Agents with ENSv2 | $2,000 / $1,500 / $1,000 / $500 | Names registered and resolving on Sepolia; live demo link; no hard-coded values |
| Uniswap: Build with Uniswap | $1,500 / $1,000 / $500 | Swap through the Uniswap API on Sepolia |

### Hedera
Public repo; README covering setup, architecture and how the agent decides; video of
5 minutes or less showing a decision and action. Extras we take: spending limits,
human approval, HCS audit trail, live price input.

### ENS
- The agent has its own ENSv2 name with `agent-context` and `agent-endpoint[web]` (ENSIP-26).
- Sellers publish accepted chains and tokens in the `payment-preference` data record (ENSIP-31, draft).
- ENSIP-31 records name chains and tokens, not the payee. The payee address comes from the
  name's address records.
- Assumption to test first: Hedera testnet can be written as EVM chain 296.
- Live deployment is required.

### Uniswap
Public open-source repo, `FEEDBACK.md`, the developer feedback form
(https://developers.uniswap.org/hackathon-feedback) with a link to it, and a README that
points to the exact files and lines of the integration.

## Not entering
Continuity prizes (this is a new project), Most Profitable Agent (needs paying
strangers), Tachi, ParticleCS (fits the idea, but smaller pool than Uniswap).

## Non-goals and anti-goals
No mainnet money, banks, UPI, accounts system or mobile app. No hard-coded demo, no
sponsor used for show, no claim that payments become scam-proof.

## Limits to state in the README
Only works for sellers who publish records. Does not help if the seller's name was
already taken over when saved. Testnet prices are not real market prices.

## Approaches considered
Invoice verification (chosen), pay-only-if-delivered (crowded), group expense settler (weak fit).
Neither is unique; BillSettle appears to overlap on bill payment and address-change detection.

## Build order (each step ends in something that runs)
1. Thu night: spikes for the risks: ENSv2 name and records on Sepolia; one SaucerSwap
   testnet swap; one Uniswap API quote. A failed spike changes the plan that night.
2. Fri: checks with tests, ENS lookup, Hedera swap, payment and HCS log.
3. Sat: web screen, invoice extraction, funding decision, live deployment.
4. Sun until 15:00: Uniswap path; drop it if not working.
5. Sun 15:00-20:00: README, FEEDBACK.md, form, video, submit.

## Risks
- SaucerSwap testnet liquidity and token IDs come from third-party reports; verify.
- ENSv2 registration steps on Sepolia are only partly documented in what was read.
- ETHGlobal's rules on AI-written code have not been read.
