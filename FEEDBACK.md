# Uniswap integration feedback

PayGuard asks for an exact amount of a seller's invoice token. The connected Sepolia wallet pays in native ETH. A successful funding transaction returns tokens to that wallet, where a second invoice review precedes the seller payment.

The quote and swap endpoints let the relay compute a spending ceiling and hand an unsigned transaction to the browser. The application decodes router commands before asking the wallet to sign. Our tests cover split exact-output legs, refunds, recipient changes, expired quotes and incorrect networks. A maintained, versioned fixture for each native-input router command sequence would make client-side verification easier.

This feedback describes implementation and fixture testing. A live authenticated Uniswap response and a signed Sepolia swap were unavailable during verification. The official feedback form has not been submitted. [Developer feedback form](https://developers.uniswap.org/hackathon-feedback)
