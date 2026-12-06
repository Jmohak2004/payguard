# Bloxchain payment vault

Governed BasicAccount on Ethereum Sepolia (11155111) holding Sepolia USDC. Built with `@bloxchain/sdk` 2.0.2 and `@bloxchain/contracts` 2.0.0. Addresses resolve via the SDK helpers from `official-deployed-addresses.json` (catalog createx-v1.1.0); none are hardcoded.

## Architecture

```mermaid
flowchart LR
  E["PayGuard engine (browser: PAY / ASK / BLOCK)"] --> R["Local relay"]
  R --> V["Vault service (server/vault)"]
  V -- "agent signs meta-tx" --> B["Broadcaster submits"]
  B --> A["Bloxchain BasicAccount"]
  A -- "USDC transfer" --> T["Seller"]
  V -- "ASK path: pending store" --> P["Pending request"]
  P -- "human Approve in Activity" --> B
```

PAY at or under the auto-limit: the agent signs and the relay broadcasts immediately. ASK (or PAY above the limit): the agent signs, the relay stores the request, and a human approves in Activity before the broadcaster submits. BLOCK never touches the chain.

## Roles

| Role | Key | Grants |
| --- | --- | --- |
| Owner | `OWNER_PRIVATE_KEY` | `OWNER_ROLE`; mints the account, signs setup batches. Setup only; the relay never needs it. |
| Broadcaster | `BROADCASTER_PRIVATE_KEY` | `BROADCASTER_ROLE`; `EXECUTE_META_REQUEST_AND_APPROVE` on `ERC20_TRANSFER` (0xa9059cbb) with handler 0xde0df793. Submits config batches and broadcasts. Pays gas. |
| Recovery | `RECOVERY_ADDRESS` | Break-glass address set at mint. No runtime grants. |
| AGENT_SIGNER | `AGENT_PRIVATE_KEY` | Custom role: `SIGN_META_REQUEST_AND_APPROVE` on `ERC20_TRANSFER` with handler 0xde0df793, plus the gate grant on selector 0xde0df793 with `handlerForSelectors: [0xde0df793]`. Signs only. |

The agent never holds Broadcaster or Owner. Without the gate grant every agent-signed call reverts with `SignerNotAuthorized`.

## Decision routing

| Decision | Vault action |
| --- | --- |
| BLOCK | None. Never touches the chain. |
| PAY at or under the auto-limit | Execute: agent signs, relay broadcasts immediately. |
| PAY above the auto-limit | Request: agent signs, stored for human approval. |
| ASK | Request: agent signs, stored for human approval. |

Routing is pure in [vault-route.js](../src/core/vault-route.js). Amounts compare as exact decimal strings against `VAULT_AUTO_LIMIT`.

## What the chain enforces vs what PayGuard enforces

The chain enforces target contract plus function selector plus signer role. Off-policy calls revert on-chain (`TargetNotWhitelisted`, `NoPermission`, `SignerNotAuthorized`, `ResourceNotFound`) and surface through `explainError`. The chain does not check the ERC20 recipient or amount. Recipient verification, the per-invoice limit, and the auto-limit stay in PayGuard's engine; ASK transfers additionally wait for a human broadcast.

## Setup

Env vars come from [.env.example](../.env.example): `SEPOLIA_RPC_URL`, `OWNER_PRIVATE_KEY` (setup only), `BROADCASTER_PRIVATE_KEY`, `AGENT_PRIVATE_KEY` (dedicated address, never owner or broadcaster), `RECOVERY_ADDRESS`, `VAULT_ADDRESS` (written by setup), `VAULT_TOKEN` (default Sepolia USDC), `VAULT_TOKEN_DECIMALS` (default 6), `VAULT_AUTO_LIMIT` (default 5), `VAULT_OFFPOLICY_TOKEN`, `PAYGUARD_STATE_DIR`.

```sh
cp .env.example .env
npm run vault:setup
```

Fund the vault with Sepolia USDC from https://faucet.circle.com and keep a little Sepolia ETH on the owner and broadcaster keys for gas. Add the printed `VAULT_ADDRESS` to `.env`, then `npm start`. Re-running setup skips the mint and any batch whose on-chain state already exists; state lands in `deployments/sepolia.json`.

## Demo

```sh
npm run vault:demo -- status
npm run vault:demo -- pay <to> <amount>
npm run vault:demo -- offpolicy <to> <amount> [--broadcast]
```

`status` shows token and ETH balances plus the whitelist and role readout. `pay` signs an allowed `VAULT_TOKEN` transfer with the agent key and broadcasts it. `offpolicy` signs a non-whitelisted token transfer; without `--broadcast` it stops at the strict-simulation rejection, with `--broadcast` it force-broadcasts once with `simulationMode: 'skip'` for a visible on-chain revert.

## Evidence

No live Sepolia transaction has been run; every hash is TBD.

| Item | Tx |
| --- | --- |
| Vault mint | TBD |
| Policy batch txs (guard, role) | TBD |
| Allowed transfer tx | TBD |
| Human-approved transfer tx | TBD |
| On-chain rejected tx | TBD |
