# Testnet providers

## Provision ENS names

1. Connect a name-owning wallet to Ethereum Sepolia (11155111). Register separate agent and seller names, or select ENSv2 names you already control. Registration uses Sepolia ETH for gas and a test payment token. ENS documents minting MockUSDC for the Sepolia registrar. Keep control of each name with its intended owner. [Sepolia ENS App](https://sepolia.app.ens.domains/) · [Sepolia deployments](https://docs.ens.domains/learn/deployments/#sepolia-ensv2) · [Registrar and MockUSDC instructions](https://docs.ens.domains/ensv2/tutorial-app-developers/)
2. Open each name in ENS Explorer. Confirm the name, its linked record set, the writer's permissions and its **current Permissioned Resolver proxy address**. A linked record set may serve multiple names. The commands below target a dedicated record set for the named seller or agent. [Sepolia ENS Explorer](https://sepolia.explorer.ens.domains/) · [Permissioned Resolver](https://docs.ens.domains/ensv2/permissioned-resolver/)
3. Generate the unsigned calls from the repository root after `npm ci`. Set the variables to your actual registered names, the seller's independently confirmed EVM address, a preferred contract address and the deployed application's HTTPS URL.

```sh
node src/providers/records-cli.js agent "$AGENT_ENS" "$APP_URL" 'Reviews invoices against independently saved seller records and requests wallet approval.'
node src/providers/records-cli.js seller "$SELLER_ENS" 296 "$PAYEE" native "$TOKEN"
```

The agent command emits two text setters, one for `agent-context` and one for `agent-endpoint[web]`. The seller command emits an address setter and a data setter for `payment-preference`. Use `11155111` in place of `296` for Sepolia settlement. For native-only preferences omit `"$TOKEN"`. The last setter replaces the entire preference list. Preserve any existing entries the seller still intends to publish. [ENSIP-26](https://docs.ens.domains/ensip/26/) · [ENSIP-31](https://docs.ens.domains/ensip/31/)

4. Enter the generated function arguments in the verified resolver proxy's write interface, or use a wallet supporting contract calldata. Set the destination to the current resolver proxy for this name, the transaction value to zero and the network to Ethereum Sepolia. Review and sign each call with the authorized account, then wait for its receipt. Verify the raw bytes and payee through an independent channel before saving the seller in PayGuard. [ENSv2 write interface](https://docs.ens.domains/ensv2/permissioned-resolver/)
5. Read back both published records using the application's live resolver. The test prints the normalized name, receiving address, preferred assets and agent discovery text. Compare these with your expected values.

```sh
SELLER_ENS="$SELLER_ENS" SELLER_CHAIN_ID=296 AGENT_ENS="$AGENT_ENS" node --test test/providers.live.js
```

### Encoding

The resolver setters take DNS wire-encoded names. The payee is a separate EVM address record under coin type `0x80000000 | chainId`, which yields `2147483944` for Hedera testnet and `2158638759` for Ethereum Sepolia. The seller can publish the address even when a particular asset is absent from the preference list. PayGuard treats missing or unreadable preferences as a reason for review. [ENSIP-11](https://docs.ens.domains/ensip/11/) · [ENSIP-31](https://docs.ens.domains/ensip/31/)

The binary preference list concatenates ERC-7930 version-one entries. Native HBAR uses `0x0001000002012800`. A Hedera token uses `0x0001000002012814` followed by its 20 address bytes. Native Sepolia ETH uses `0x0001000003aa36a700`. The parser validates the complete record before returning any preference. This application supports EVM entries and sends records with other namespaces to review. [ERC-7930](https://eips.ethereum.org/EIPS/eip-7930) · [ENSIP-24](https://docs.ens.domains/ensip/24/)

## Testnet funding

**SaucerSwap.** The adapter verifies Hedera chain 296 and reads `whbar()` on V1 router `0.0.19264`. It quotes `getAmountsIn` for the direct WHBAR-to-token path and constructs `swapETHForExactTokens` with an exact output, a deadline, the connected wallet as recipient and a maximum native input. Router quotes use eight-decimal WHBAR base units. The JSON-RPC wallet uses eighteen-decimal weibars. The adapter converts only after applying the cap in tinybars. The wallet needs to be eligible to receive the chosen HTS token, including token association when required. [Hedera plugin deployment metadata](https://github.com/hedera-dev/hak-saucerswap-plugin) · [Hedera testnet router](https://hashscan.io/testnet/contract/0.0.19264)

**Uniswap.** The relay requests a Sepolia `CLASSIC`, V3-only exact-output quote and builds a swap through Universal Router 2.1.2. The browser decodes the calldata and checks the chain, router, wallet, wrap amount, recipient, V3 path, exact output, maximum input, deadline and refund. The wallet signs the checked calldata. Missing API access, unavailable liquidity and unsupported command sequences stop the funding action. [Trading API quote](https://developers.uniswap.org/docs/api-reference/aggregator_quote) · [Swap calldata API](https://developers.uniswap.org/docs/api-reference/create_swap_transaction) · [Router deployments](https://developers.uniswap.org/docs/trading/swapping-api/supported-chains) · [Sepolia WETH](https://developers.uniswap.org/docs/protocols/v3/deployments/v3-ethereum-deployments)

## Read-only verification

`node --test test/providers.live.js` discovers a WHBAR pool through SaucerSwap's factory, obtains a live exact-output quote, and resolves ENS's published readiness name on Sepolia. No wallet connection is required. To check registered project names, supply the two variables shown above. The RPC endpoints can be overridden with `HEDERA_RPC_URL` and `SEPOLIA_RPC_URL`. A quote shows the marginal price for a specific amount at the queried block. A swap receipt requires a separate wallet-authorized transaction. [ENS readiness probe](https://docs.ens.domains/web/ensv2-readiness/)
