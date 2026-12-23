# RAW Wallet

UNFILTERED's wallet-agnostic Tezos Wallet UI Layer.

RAW Wallet is an interface for external Tezos wallets. It does not custody private keys, seed phrases, or user assets.

## V1 scope

- Connect external Tezos wallets through `@tezos-x/octez.connect-sdk` (Kukai, Temple, and other compatible wallets).
- Read live XTZ balance and public account data from TzKT.
- Show an NFT collection, prioritizing Sound NFTs.
- Play audio assets referenced by Sound NFT metadata (IPFS / HTTPS / Arweave URI support).
- Show recent account operations and delegation information.
- Request wallet-side authorization for XTZ transfer operations.
- Show Radio as a cassette shortcut with a Coming Soon window.

## Transaction authorization

The current transfer form submits a Tezos transaction request through `DAppClient.requestOperation`. The connected wallet presents the operation for the user to review and approve or reject. RAW does not sign with, store, or access the user's private key.

The first transaction flow supports native XTZ transfers. FA2 token transfers, NFT transfers, contract calls, and batch-operation review are not yet exposed in the UI.

## Data sources

- TzKT API: public account balance, token balances, and account operations.
- CoinGecko: XTZ market quote. USDT is displayed using the XTZ/USD and USDT/USD market rates; it is a market estimate, not a protocol oracle.
- NFT media: metadata-referenced IPFS, HTTPS, or Arweave assets.

Public API availability, rate limits, and individual NFT metadata quality can affect what is displayed.

## Development

Requires Node.js 20+.

```bash
npm install
npm run dev
npm run build
```

The GitHub Actions workflow runs a production build on pushes and pull requests.
