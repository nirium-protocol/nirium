# Long-lived records: dual Ed25519 + ML-DSA-65 receipts on testnet

Certificates, board minutes, and signed reports are read years after they are written. This example registers an ML-DSA-65 (NIST FIPS 204) post-quantum key on a Stellar testnet account (`pqKeyRegistrationOperation()`), anchors a document's SHA-256 hash signed with both Ed25519 (`signer`) and ML-DSA-65 (`pqSigner`) via `anchorAuditRecord()`, and checks both signatures plus whether the post-quantum key is the account's first registered key (`checkPqKeyRegistration()`).

> **Scope:** The post-quantum signature protects the **receipt**, not any Stellar payment. Payments on Stellar are still signed with Ed25519.

## Storing the post-quantum seed

`pqKeygen()` derives the full ML-DSA-65 key pair from a 32-byte seed (`PQ_SEED`).

- Store the 32-byte seed in a password manager, encrypted secret store, HSM/KMS, or `~/.niriumrc.json` (never in git, receipts, or environment dumps).
- Keep the seed safe: verifiers accept only the **first** key registered under `manage_data` `nirium-pq-v1` on an account. Registering another key later does not replace the first one.
- Anchor only a SHA-256 `hash` (never raw personal data): nobody can guarantee that data on IPFS is deleted once pinned.

## What each receipt proves, and what it doesn't

- **Proves:** the record hasn't changed since it was anchored, and who signed it (both the Stellar Ed25519 key and the account's first registered ML-DSA-65 key).
- **Doesn't prove:** that its content is true. `anchoredAt` is the Nirium node's clock, not a ledger time (the ledger time is on the `nirium-pq-v1` registration transaction).

## Run it

Node.js 22.12 or newer.

```bash
npm install
npm test          # offline tests (no network)
npm run typecheck
npm run check     # verifies records/board-minutes.txt against records/board-minutes.receipt.json
```

Verify the receipt directly with the published CLI:

```bash
npx nirium-cli verify QmUod8RwyEjDzMfCUXAoASSmfaagnf7c1WFUrmjj5XZMrX --evidence records/board-minutes.txt --require-pq --horizon https://horizon-testnet.stellar.org
```

Anchor your own document with your own funded `stellar:testnet` key:

```bash
export STELLAR_SECRET_KEY=S...
export PQ_SEED=<64-hex-chars>   # optional; generated if omitted
npm run anchor -- --doc records/board-minutes.txt --tag wave12-long-lived-records
```

## Testnet evidence

| Item | Value |
|---|---|
| Signer (`stellar:testnet`) | `GCGYZWX74FDQJMZHMKPS2SN3VLDDNA5VYGV6RDRJ2WB5UT2MSHMAIBLG` |
| PQ registration tx (`manage_data nirium-pq-v1`) | [`afb056c58bf62660ceabd90e2d64777bb52eb289bd5b9f5099f500ef49ebe05b`](https://stellar.expert/explorer/testnet/tx/afb056c58bf62660ceabd90e2d64777bb52eb289bd5b9f5099f500ef49ebe05b) |
| Receipt CID | [`QmUod8RwyEjDzMfCUXAoASSmfaagnf7c1WFUrmjj5XZMrX`](https://nirium.xyz/verify?cid=QmUod8RwyEjDzMfCUXAoASSmfaagnf7c1WFUrmjj5XZMrX) |
| Document | [`records/board-minutes.txt`](records/board-minutes.txt) (`46d3ed24e542f82bb12ba34e43015afc811ebf592ad50a9a6894a1b8b57672a2`) |
| Tag | `wave12-long-lived-records` |
