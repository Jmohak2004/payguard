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
npm run vault:demo -- pay <to|name.eth> <amount>
npm run vault:demo -- offpolicy <to|name.eth> <amount> [--broadcast]
```

`status` shows token and ETH balances plus the whitelist and role readout. `pay` signs an allowed `VAULT_TOKEN` transfer with the agent key and broadcasts it. `offpolicy` signs a non-whitelisted token transfer; without `--broadcast` it stops at the strict-simulation rejection, with `--broadcast` it force-broadcasts once with `simulationMode: 'skip'` for a visible on-chain revert.

## Evidence

Live Sepolia run (chain 11155111), all verified on-chain. Vault (Bloxchain BasicAccount) [0x06D8B78EE71cF966c66BE98Fbc2C3Df83C078821](https://sepolia.etherscan.io/address/0x06D8B78EE71cF966c66BE98Fbc2C3Df83C078821); owner/broadcaster [0x8e678dB1D4830ab35e931FfA3a00B3267B3A72D8](https://sepolia.etherscan.io/address/0x8e678dB1D4830ab35e931FfA3a00B3267B3A72D8); agent [0x6A1d13f76f6EF32b5e0aB166ECF26d59b028Af25](https://sepolia.etherscan.io/address/0x6A1d13f76f6EF32b5e0aB166ECF26d59b028Af25); demo seller [0xcF17d7bcFE7Cef047D75F97F7F71e26D6CA63650](https://sepolia.etherscan.io/address/0xcF17d7bcFE7Cef047D75F97F7F71e26D6CA63650).

| Item | Tx | Result |
| --- | --- | --- |
| Vault mint | [0x57b0…b99](https://sepolia.etherscan.io/tx/0x57b0f2c871880a4327d601a5fd284c8436b70aebdd24545d918b75889ee24b99) | Account minted |
| Guard batch (whitelist USDC for ERC20 transfer) | [0x4ce6…15e87](https://sepolia.etherscan.io/tx/0x4ce6e6c15cdac60e2868f067695a1e841e1e9947a5b0dbbecf163b05d5e15e87) | USDC whitelisted |
| Role batch (AGENT_SIGNER + grants) | [0xe547…f4dc8](https://sepolia.etherscan.io/tx/0xe547716bdbf1d8251971a1167fc5e9425f7f4fc797b0f860afc827afc52f4dc8) | Role + grants applied |
| Funding 20 USDC owner→vault | [0xe958…00a301](https://sepolia.etherscan.io/tx/0xe9580005d9b2b8fab6727010a368e975566b2e6daff62c3b5fc9923c9d00a301) | Vault funded |
| Allowed agent transfer, 1 USDC via `vault:demo pay` | [0x69a2…eb048](https://sepolia.etherscan.io/tx/0x69a2b4a627eed35b27a5ce6911ce54a98ce94f6cbc853f2d9efc227ec32eb048) | 1 USDC paid |
| Relay PAY auto-execute, 1 USDC via /api/vault/submit | [0xc90b…a2114](https://sepolia.etherscan.io/tx/0xc90b94df389fbaa2e85422e2118268d7dcc2347758eb2e8c6e47b472949a2114) | Auto-executed |
| Relay ASK → human approve, 2 USDC via /api/vault/submit then /api/vault/approve | [0x34ee…0aaab8](https://sepolia.etherscan.io/tx/0x34eecff8141013864e3e1b6cfba63569397af17126ce327850262c47bf0aaab8) | Approved + executed |
| Relay BLOCK | No transaction | Returned {status:'blocked'} |
| Fee token mint (100 MockUSDC for ENS registration) | [0x3fa4…883e](https://sepolia.etherscan.io/tx/0x3fa46b8503361e6eefb9b59f85fde934e5071c7d852d20da47654aed8b1b883e) | Minted |
| ENS Permissioned Resolver proxy deploy | [0xe90f…189a](https://sepolia.etherscan.io/tx/0xe90ff81228997785405f3cbc1e23fe58088fa60ec5d738f20cf59cff01d7189a) | Resolver `0xDEE21EE3025C27A673E6E75878b56BF13B6E1546` |
| ENS register `payguard.eth` (commit [0xbe3a…0eec](https://sepolia.etherscan.io/tx/0xbe3a03bfc2861cb5c8930ef621925cc783bb11200d794eaadcebc5fb483e0eec)) | [0x062a…3c96](https://sepolia.etherscan.io/tx/0x062a0108b1e468e3ca5a3401e4ea5f3bb64a2e5b8a7fff09608b89cb40223c96) | Registered 1 year |
| ENS register `north-studio.eth` (commit [0x600a…3afc](https://sepolia.etherscan.io/tx/0x600ae780e46051b0b852241e69a50880e29eb3769a83aa543fe2bb3c73a73afc)) | [0x3095…91de](https://sepolia.etherscan.io/tx/0x30959db48bff2ed5761737ebb5b7f7929834f264f517a2d9efda0964eb4491de) | Registered 1 year |
| ENS records (seller address + payment-preference, agent-context + agent-endpoint[web]) | [0x3cca…3634](https://sepolia.etherscan.io/tx/0x3cca9ad793f064e6c13f9dbd495e7b8b7d8fff10bf0ce9673df4e02bab903634) | Published in one multicall |
| **Vault pays an ENS-resolved seller**, 1 USDC via `vault:demo pay north-studio.eth 1` | [0x65a0…adde](https://sepolia.etherscan.io/tx/0x65a09850f991ef9002f300546095eb1eb919092e7103401a3ab2c8031406adde) | `north-studio.eth` resolved live to `0xcF17d7bcFE7Cef047D75F97F7F71e26D6CA63650`, paid from the vault |
| Off-policy force-broadcast (agent-signed WETH transfer, not whitelisted) | [0xd013…4e934e0](https://sepolia.etherscan.io/tx/0xd013a2e601352447e1973bcd6c6f325043f696825eb6723f2806f861b4e934e0) | Reverted on-chain |

The first role batch attempt mined with inner status FAILED because the SDK `GAS_ENVELOPE` inner gas is too low on live Sepolia; raising the inner gas fixed it and the retry above succeeded. The off-policy transfer was first rejected by strict simulation with `TargetNotWhitelisted` (target 0xfFf9… not whitelisted for selector 0xa9059cbb) before the force-broadcast revert.

### ENS names (Ethereum Sepolia, ENSv2)

- Agent: [payguard.eth](https://sepolia.app.ens.domains/payguard.eth) publishes `agent-context` and `agent-endpoint[web]`.
- Seller: [north-studio.eth](https://sepolia.app.ens.domains/north-studio.eth) publishes the Sepolia address (coin type 2158638759) and an ENSIP-31 `payment-preference` for native and the vault token.
- Both names are owned by the vault owner and share one Permissioned Resolver proxy, `0xDEE21EE3025C27A673E6E75878b56BF13B6E1546`, which the registration script looked up fresh before writing records. Scripts: `scripts/ens-register.js`; addresses and every transaction are in `deployments/ens-sepolia.json`.
- `npm run vault:demo -- pay north-studio.eth 1` resolves the recipient from ENS at run time, then the vault pays it.
