# RAW Wallet

UNFILTERED's wallet-agnostic Tezos Wallet UI Layer.

RAW Wallet does not custody keys or seed phrases. It connects to external Tezos wallets through `octez.connect`, reads public on-chain data, and requests wallet-side confirmation for operations.

## V1 scope

- Connect external Tezos wallets (Kukai / Temple compatibility via octez.connect)
- Live XTZ balance and market estimate
- NFT collection with Sound NFT prioritization
- On-chain sound player
- Activity and delegation overview
- Wallet-side transaction authorization
- Radio cassette shortcut opens a Coming Soon window

## Development

```bash
npm install
npm run dev
```

The first release targets Tezos Mainnet. Public data is read from TzKT; wallet permissions and operation confirmations are handled by the connected wallet.
