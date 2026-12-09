# Pay an x402 API from an ML-DSA account

The [ML-DSA Account](https://developers.stellar.org/docs/build/smart-contracts/example-contracts/ml-dsa-account)
example in `stellar/soroban-examples` is a contract account whose owner is a single
post-quantum ML-DSA-65 key (NIST FIPS 204). Since Protocol 30
([CAP-87](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0087.md)) the
network checks that signature itself, in the contract's `__check_auth`.

This example pays an x402 endpoint from that account, unchanged, and then checks the
settled transaction without any key:

- `src/ml-dsa-auth.ts`: an `authorizeEntry` replacement that signs the authorization
  entry with ML-DSA-65 (pure, empty context, over the 32-byte `signature_payload`), and a
  reader that pulls contract-account signatures back out of a transaction envelope.
- `src/scheme.ts`: an x402 `exact` client scheme for Stellar. Same steps as the Ed25519
  client in `@x402/stellar`; only the signature changes. It refuses before signing if the
  price is over your limit, the asset or payee is not allowed, or the facilitator does not
  sponsor fees.
- `src/pay.ts`: pays a URL, then runs the check below on the settled transaction.
- `src/check-tx.ts`: given a transaction hash, reads the owner key from the contract's own
  storage and verifies the 3309-byte signature. Anyone can run it on any payment.

What is and isn't post-quantum here: the **payment authorization** (the transfer out of
the account) is ML-DSA-65. The transaction's source account and fee payer are still
Ed25519; with x402 that is the facilitator, which sponsors the fee. Moving classic
accounts to post-quantum signers is a network change (SDF's Stage 2), not something an
app can do.

The contract is SDF's API reference. Its own page says it has no key rotation, recovery
or policy. Don't hold more in it than you would in a test wallet.

## Check a payment that already happened

No keys, no funds:

```sh
npm install
npm run check-tx -- 479612dd56aa647b7319bce522be0732ce039c8ec376b7436fecf26ffc18d184 mainnet
```

```json
{
  "tx": "479612dd56aa647b7319bce522be0732ce039c8ec376b7436fecf26ffc18d184",
  "network": "mainnet",
  "ledger": 65900481,
  "authorizations": [
    {
      "account": "CCLFEYCFKXFZH7JI4CXRFWCEPBCVMNLXL5HOHTD4DRLH3LHA3MWCSVCC",
      "credentialsType": "sorobanCredentialsAddressV2",
      "signatureBytes": 3309,
      "ownerKeyId": "a468a032ded629996a57422e4243ff72ec15013c0d9805ee1330bab1b3ab126c",
      "verifies": true
    }
  ]
}
```

It reads the envelope from Stellar RPC, and from Horizon once the transaction is older
than RPC's retention window. The owner key comes from the contract's instance storage,
so the check doesn't rely on anything we publish.

`npm test` runs the same check offline on a saved copy of that envelope (public data in
`test/fixtures/`), plus the failures: one changed byte, another key, the testnet payload
and a non-empty context all fail.

## Pay from your own ML-DSA account (testnet)

You need Node 22.12+, Rust, and Stellar CLI 30 or later (building the contract needs
soroban-sdk 30), and a funded testnet account in the CLI (`stellar keys generate alice --network testnet --fund`).

1. Make the owner key. Keep the seed secret: it recreates the whole keypair.

   ```sh
   npm run keygen
   ```

2. Build SDF's contract and deploy it with that public key, as its
   [page](https://developers.stellar.org/docs/build/smart-contracts/example-contracts/ml-dsa-account) shows:

   ```sh
   git clone -b main https://github.com/stellar/soroban-examples
   cd soroban-examples/ml_dsa_account
   stellar contract build
   stellar contract deploy --wasm target/wasm32v1-none/release/soroban_ml_dsa_account_contract.wasm \
     --source-account alice --network testnet -- --public_key <PUBLIC_KEY_HEX>
   ```

   We built it from commit `53536cff` (stellar-cli 30.0.1); the wasm sha-256 is
   `88d4b293bb455f88118ff2afa7108b6475e1503607e090412db085feba1b0515`, the same as both
   accounts listed below.

3. Send it testnet USDC. A contract address holds SEP-41 tokens without a trustline:

   ```sh
   stellar contract invoke --id CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA \
     --source-account alice --network testnet -- transfer \
     --from alice --to <ACCOUNT_CONTRACT> --amount 1000000
   ```

   (`alice` needs testnet USDC first: <https://faucet.circle.com>.)

4. Pay:

   ```sh
   PQ_ACCOUNT_CONTRACT=<ACCOUNT_CONTRACT> ML_DSA_SEED=<seed> \
     npm run pay -- https://nirium-agent.fly.dev/api/v1/premium/market testnet
   ```

   `MAX_AMOUNT` (smallest unit, default `1000000` = 0.1 USDC) and `PAY_TO`
   (comma-separated payees) narrow what it will sign. Mainnet also needs
   `CONFIRM_MAINNET=1`.

With a wrong key nothing is sent: the account's `__check_auth` rejects the signature when
the transaction is simulated again (`Error(Auth, InvalidAction)`), and the script stops
there.

## Add a receipt

The chain already shows who paid whom and how much. A Nirium receipt adds what it
doesn't keep: what the payment was for, signed by the payer, with a second ML-DSA-65
signature next to the Ed25519 one:

```sh
npx nirium-cli@4 anchor --record '{"purpose":"x402 GET /market","payment":{"tx":"<TX>"}}' \
  --tx <TX> --sign --pq --key-env AGENT_SECRET --pq-seed-env RECEIPT_PQ_SEED \
  -u https://nirium-agent.fly.dev
npx nirium-cli@4 verify <CID> --require-pq
```

The receipt key (`RECEIPT_PQ_SEED`) is a different key from the account owner, and
`nirium pq register` binds it to your G account first. See the
[post-quantum receipts](../../packages/cli/README.md#post-quantum-signature-on-your-receipts) section of the CLI README.

## Runs so far

All of these are our own self-tests (our funds, our own endpoint), not usage:

| Network | Transaction | Receipt |
| --- | --- | --- |
| mainnet, 9 Dec 2026 | [479612dd…](https://stellar.expert/explorer/public/tx/479612dd56aa647b7319bce522be0732ce039c8ec376b7436fecf26ffc18d184) | [QmVWPyY7…](https://gateway.pinata.cloud/ipfs/QmVWPyY7fX3c5VaCNvSKATTyz7pUW888EeyBhAt8xZ8rM1) |
| testnet, 9 Dec 2026 | [90c61387…](https://stellar.expert/explorer/testnet/tx/90c61387186feab96874893e4d8466a7623c9725ec78ead0b2eaf7368f5f6e8d) | [QmNdgYfH…](https://gateway.pinata.cloud/ipfs/QmNdgYfHiYyE456PAMF5PjZXhh3KdDKrFM3YzzPoe3m9c2) |
| testnet, 9 Dec 2026, this code | [390e7fed…](https://stellar.expert/explorer/testnet/tx/390e7fed09e2017e477eaf6ecd2c4b8b571ede9e95dc095c2cc4ab69aafc8c11) | none |

The mainnet account also paid the same endpoint twice from a web page, with the receipt
signed in the page; those runs are in [EVIDENCE.md](../../EVIDENCE.md), sections 1 and 3.

## Other ML-DSA wallets

The signature format must match the contract. SDF's example verifies with an empty
FIPS 204 context, and so does this signer. Other projects listed on SDF's page use their
own context (`nido-mldsa-v1`, `manatee-wallet/v1`), so their signatures don't verify
against this contract and this signer's don't verify against theirs. Change the context
on both sides together, never on one.
