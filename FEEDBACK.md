# Bloxchain (Particle CS) feedback

PayGuard routes invoice decisions through a governed Bloxchain BasicAccount on Ethereum Sepolia (11155111), built with `@bloxchain/sdk` 2.0.2 and `@bloxchain/contracts` 2.0.0. The relay's vault service signs an ERC20 `transfer` meta-tx with a dedicated agent key (`MetaTransactionSigner.signMetaTransactionWithWallet`) and a separate broadcaster key submits it with `GuardController.requestAndApproveExecution`. Setup mints the account via `BasicFactory.cloneBlox` and configures guard plus role batches. No live Sepolia transaction has been run for this feedback; all transaction evidence below is marked TBD.

What worked well: the SDK helpers for official addresses (`resolveOfficialNetwork`, `assertNetworkIsOfficial`, `getOfficialBasicMint`, `getOfficialAddress`) reading `official-deployed-addresses.json` so no Bloxchain address is hardcoded; `explainError` returns a readable name for every revert we hit; `readInnerOutcomes` plus `waitForTransactionAndAssertInner` make the inner COMPLETED/FAILED status explicit; the agent meta-tx signer path works as documented.

Friction we hit: the agent role needs an extra gate grant on the handler selector 0xde0df793 (`handlerForSelectors: [0xde0df793]`) or every agent-signed call reverts with `SignerNotAuthorized`; this is not obvious from the tutorial. The archived createx-v1 catalog (BasicFactory 0x6b6e…) still shows up in search results and older docs while the package declares createx-v1.1.0. `createMetaTxParams` takes a deadline duration in seconds (we use 3600n), not a timestamp. Strict simulation throws before broadcast, so there is no tx hash to show a rejection unless you force-broadcast once with `simulationMode: 'skip'`. Whitelisting gates the target contract per selector, not the ERC20 recipient or amount, so amount and recipient policy must live elsewhere (PayGuard's engine plus the human-broadcast step). The `GAS_ENVELOPE` batch constants understate the Sepolia factory gas overlay (`basicFactorySendGasLimit` returns 100M); we over-provision batch submits.

Suggestions: a built-in per-role spend cap and recipient allowlist for ERC20_TRANSFER; a doctor or readiness CLI (`flowReadiness`-style preflight); a pending-meta-tx queue helper (serialize, store, broadcast). The [Bloxchain builder feedback form](https://forms.gle/DKkTisEkeEeh7nay7) has not been submitted yet.

# Uniswap integration feedback

PayGuard asks for an exact amount of a seller's invoice token. The connected Sepolia wallet pays in native ETH. A successful funding transaction returns tokens to that wallet, where a second invoice review precedes the seller payment.

The quote and swap endpoints let the relay compute a spending ceiling and hand an unsigned transaction to the browser. The application decodes router commands before asking the wallet to sign. Our tests cover split exact-output legs, refunds, recipient changes, expired quotes and incorrect networks. A maintained, versioned fixture for each native-input router command sequence would make client-side verification easier.

This feedback describes implementation and fixture testing. A live authenticated Uniswap response and a signed Sepolia swap were unavailable during verification. The official feedback form has not been submitted. [Developer feedback form](https://developers.uniswap.org/hackathon-feedback)
