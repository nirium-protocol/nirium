# Pay from an ML-DSA account, with a post-quantum receipt

The [ML-DSA Account](https://developers.stellar.org/docs/build/smart-contracts/example-contracts/ml-dsa-account)
example in `stellar/soroban-examples` is a contract account whose owner is a single
post-quantum ML-DSA-65 key (NIST FIPS 204). Since Protocol 30
([CAP-87](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0087.md)) the
network checks that signature itself, in the contract's `__check_auth`.

This example uses that account, unchanged, in every way an app would pay from it:

| Case | Command | What it shows |
| --- | --- | --- |
| x402 API, from a script or agent | `npm run pay` | pays a 402 endpoint; the facilitator sponsors the fee |
| Payment refused by your limits | `npm run pay` with a low `MAX_AMOUNT` | nothing is signed; the refusal can still get a receipt |
| Direct payment from a backend, no x402 | `npm run direct` | your G account sends and pays the fee, the ML-DSA account authorizes the transfer |
| Payment from a web page | `npm run web` | the same x402 flow in the browser, receipt signed in the page |
| Check any payment, no keys | `npm run check-tx` | reads the owner key from the contract and verifies the 3309-byte signature |
| Check any receipt, no keys | `npm run verify-receipt` | eight checks, from the IPFS bytes to the transaction |

Each payment can carry a [Nirium](https://nirium.xyz) receipt made **in the same run**:
the payment and the receipt come from the same code path, a few seconds apart, and the
receipt names the transaction it belongs to.

## What is post-quantum here, and what isn't

- **The payment authorization** (the transfer out of the account) is ML-DSA-65, checked by
  the network.
- **The receipt** carries two signatures over the same statement: Ed25519 from your G
  account, and ML-DSA-65 from a receipt key bound to that account. Nirium receipts have
  had the second signature since 4 Dec 2026 (SDK `nirium` 0.23, CLI `nirium-cli` 4).
- **Not post-quantum:** the transaction's source account and fee payer are still Ed25519
  (the facilitator with x402, your backend account with `direct`). Moving classic accounts
  to post-quantum signers is a network change (SDF's Stage 2), not something an app can do.

The contract is SDF's API reference. Its own page says it has no key rotation, recovery
or policy. Don't hold more in it than you would in a test wallet.

## The files

- `src/ml-dsa-auth.ts`: an `authorizeEntry` replacement that signs the authorization entry
  with ML-DSA-65 (pure, empty context, over the 32-byte `signature_payload`), and a reader
  that pulls contract-account signatures back out of an envelope. No Node-only APIs.
- `src/scheme.ts`: an x402 `exact` client scheme for Stellar. Same steps as the Ed25519
  client in `@x402/stellar`; only the signature changes. It refuses before signing if the
  price is over your limit, the asset or payee is not allowed, or the facilitator does not
  sponsor fees.
- `src/pay.ts`, `src/direct.ts`, `src/web.ts`: the three ways to pay.
- `src/receipt-record.ts`: what goes in the receipt (shared by Node and the browser).
- `src/receipt.ts` (Node, through the `nirium` SDK) and `src/receipt-browser.ts` (Web Crypto
  and `fetch` only): sign and anchor the receipt.
- `src/register-key.ts`: binds the receipt key to your G account, once.
- `src/check-tx.ts`, `src/verify-receipt.ts`: the checks anyone can run.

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
  "envelopeFrom": "rpc",
  "transfers": [
    {
      "asset": "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75",
      "from": "CCLFEYCFKXFZH7JI4CXRFWCEPBCVMNLXL5HOHTD4DRLH3LHA3MWCSVCC",
      "to": "GCLBBPON256CV7ATEHM5B54BOKNC7GX53MBINJ42MHVXGDMMZ3ZWKBHP",
      "amount": "500000"
    }
  ],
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

## Check a receipt

```sh
npm run verify-receipt -- QmVWPyY7fX3c5VaCNvSKATTyz7pUW888EeyBhAt8xZ8rM1
```

```
PASS  CID: https://nirium.myfilebase.com served bytes that hash to QmVWPyY7…
PASS  record hash: sha-256 of the record matches the anchored …
PASS  ed25519 signature: by GAWKJSO3…
PASS  ML-DSA-65 signature: key b2d3c189…
PASS  ML-DSA key registration: first key of GAWKJSO3…, registered … (before the receipt)
PASS  on-chain check (Soroban): CCQQ2G3Q….verify_receipt returned key b2d3c189…
PASS  payment matches the record: 0.05 of USDC from CCLFEYCF… to GCLBBPON…
PASS  payment authorized with ML-DSA-65: owner key a468a032…
```

What each line checks, without trusting the gateway, the document or us:

1. **CID**: the bytes from IPFS hash back to the CID you asked for (it tries four gateways).
2. **Record hash**: the record inside hashes to the anchored `content_sha256`.
3. **Ed25519**: the G account signed `nirium-audit-v1:<hash>`. The statement is rebuilt from
   the hash, never read from the document.
4. **ML-DSA-65**: the receipt key signed the same statement.
5. **Key registration**: that ML-DSA key is the earliest one the G account registered on
   chain (a `nirium-pq-v1` data entry holding the key's sha-256), registered before the
   receipt. A key added later can't be passed off as the account's.
6. **On chain**: a Soroban contract, `pq-receipt-check`, verifies the same signature with
   the network's own ML-DSA host function. It runs as a simulation: no fee, nothing signed.
   Contracts: `CCQQ2G3Q4SAJ5QSC3Z754HGGGQ72F6T5T27IILN3VES3WTATN2HRTFVX` (mainnet),
   `CBQKCPCCGJ2OTGLUZ5XTKIRFJ3UHITDKMOUGOUKKKUT4O3X5CDFXAGC2` (testnet).
7. **Payment**: the transaction moved exactly the amount, asset, payer and payee the record
   says.
8. **Authorization**: that transfer was authorized by the ML-DSA account, and its owner key
   is the one the record names.

A refusal receipt has no transaction, so it stops after check 6. The same receipts also
open with `npx nirium-cli@4 verify <CID> --require-pq` and at <https://nirium.xyz/verify>.

The chain already shows who paid whom and how much. The receipt adds what it doesn't
keep: what the payment was for (the request and a hash of what came back), which limits
applied, which code made it, and refusals, which never reach the chain at all. It is
tamper-evident: change one byte and the checks above fail.

## Set up your own account (testnet)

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

4. For receipts, register a receipt key on a G account you control, once. It is a
   different key from the account owner:

   ```sh
   AGENT_SECRET=S... npm run register-key -- testnet
   ```

   If you don't pass `RECEIPT_PQ_SEED`, it makes one and prints it once: keep it with
   `AGENT_SECRET`. If that G account already registered another key, it stops, because
   only the earliest one counts.

## Pay an x402 API

```sh
PQ_ACCOUNT_CONTRACT=<ACCOUNT_CONTRACT> ML_DSA_SEED=<seed> \
AGENT_SECRET=S... RECEIPT_PQ_SEED=<receipt seed> \
  npm run pay -- https://nirium-agent.fly.dev/api/v1/premium/market testnet --receipt
```

`MAX_AMOUNT` (smallest unit, default `1000000` = 0.1 USDC) and `PAY_TO` (comma-separated
payees) narrow what it will sign. Leave out `--receipt` to pay without one. Mainnet also
needs `CONFIRM_MAINNET=1`.

If the price is over `MAX_AMOUNT`, the asset or payee isn't allowed, or the facilitator
won't sponsor the fee, nothing is signed and it exits with code 3. With `--receipt`, the
refusal gets its own receipt (`"type": "decision"`): what was asked, what the limit was,
and why it said no. A block explorer can't show you that, because nothing reached the
chain.

With a wrong owner key nothing is sent either: the account's `__check_auth` rejects the
signature when the transaction is simulated again (`Error(Auth, InvalidAction)`), and the
script stops there.

## Pay directly from a backend (no x402)

```sh
PQ_ACCOUNT_CONTRACT=<ACCOUNT_CONTRACT> ML_DSA_SEED=<seed> AGENT_SECRET=S... \
  npm run direct -- <G or C payee> 100000 testnet --receipt --purpose "invoice 1042"
```

Your G account (`AGENT_SECRET`) is the transaction source and pays the fee; the ML-DSA
account authorizes the transfer out of itself. The same G account signs the receipt, so
`RECEIPT_PQ_SEED` is needed only with `--receipt`.

## Pay from a web page (testnet only)

```sh
npm run web
```

Open <http://127.0.0.1:4173>, fill in the account, its seed, a URL and a limit, and pay.
It bundles `src/web.ts` with esbuild and runs the same scheme and signer as `pay.ts` in the
browser. With a receipt key filled in, the page signs the receipt itself (Ed25519 and
ML-DSA-65, Web Crypto for hashing) and anchors it on the Nirium testnet node.

The page keeps the seeds in memory and sends them nowhere, but a page that holds a raw
seed is a demo, not a wallet. In a real app the ML-DSA key lives in the user's wallet or
your backend's key store, and the page only asks for a signature.

## Tests

`npm test` runs offline on public mainnet data in `test/fixtures/`: the envelope of
`479612dd…` and its receipt `QmVWPyY7…`. It checks the payment signature, the receipt's CID,
hash and both signatures, and that the receipt matches the transaction. It also checks that
these fail: one changed byte in either signature, another key, the testnet payload, a
non-empty context, and a record with another amount, payee or owner key.

## Runs so far

All of these are our own self-tests (our funds, our own endpoint), not usage. Every
receipt below passes `npm run verify-receipt`.

| Network | Case | Transaction | Receipt |
| --- | --- | --- | --- |
| mainnet | x402 | [479612dd…](https://stellar.expert/explorer/public/tx/479612dd56aa647b7319bce522be0732ce039c8ec376b7436fecf26ffc18d184) | [QmVWPyY7…](https://nirium.myfilebase.com/ipfs/QmVWPyY7fX3c5VaCNvSKATTyz7pUW888EeyBhAt8xZ8rM1) |
| mainnet | direct, backend | [40c83bad…](https://stellar.expert/explorer/public/tx/40c83bad316962ae67208a6546c99d625e6a22e676b4e3fd57078fc5b5c56cb7) | [QmbV7NPA…](https://nirium.myfilebase.com/ipfs/QmbV7NPANnBJLZTAetQ5tXam5BeP9zTmKRnG1gbc7SXwXn) |
| mainnet | x402, web page | [74215875…](https://stellar.expert/explorer/public/tx/74215875d1daefa9686a226a9f7b7445e0092b377751e8604f9aab5aaa7eb918) | [QmQrSk2N…](https://nirium.myfilebase.com/ipfs/QmQrSk2NxaSMWqCKbjQH5jbhLCV4mzNAwHrQVjVgaTcbFg) |
| testnet | x402 | [5e3d6066…](https://stellar.expert/explorer/testnet/tx/5e3d60661a0e0893573ac252e56e8fd9c1ef1d10890bd7ee7f37015564c50361) | [QmbLhkkk…](https://nirium.myfilebase.com/ipfs/QmbLhkkkbnQ56UYu8YmHaheowuD6vEpW6b4W6onzs6rtbB) |
| testnet | x402, refused | none | [QmZ1N8Cr…](https://nirium.myfilebase.com/ipfs/QmZ1N8CrHWmum5c2df2Z6W19UMz3LTfHKfLBic3UrKuVNW) |
| testnet | direct, backend | [177d369b…](https://stellar.expert/explorer/testnet/tx/177d369b3d04f16aaa7b9edc27a3d04ccb2ed01b10aaecf2db498b3ec870a845) | [QmWSPf16…](https://nirium.myfilebase.com/ipfs/QmWSPf16PYxadqhqCLc7UAp4ACDBnL6THFE33YPcFLavz9) |
| testnet | x402, web page | [50cbc273…](https://stellar.expert/explorer/testnet/tx/50cbc273244c8d48bf747aac253f2de945f7a32ed6205cb8805d47df547169ad) | [QmdTVSrs…](https://nirium.myfilebase.com/ipfs/QmdTVSrs68HbjyGD97or85X5D2DaEVa4W1PrzLKbhzAGVK) |
| testnet | x402, web page, refused | none | [QmcBMx9K…](https://nirium.myfilebase.com/ipfs/QmcBMx9KfDkiW3T3Wpj8i9nzbDsS54D9fqimz2n5em7pYs) |

All on 9 Dec 2026. The testnet runs came from this code. The mainnet runs came the same
day from the scripts this example grew out of, on the same account (`CCLFEYCF…`, owner key
`a468a032…`); see [EVIDENCE.md](../../EVIDENCE.md), sections 1 and 3.

## What this example doesn't cover

- **Selling.** Nothing changes for an x402 seller: the facilitator settles a payment from
  an ML-DSA account like any other.
- **Nirium's pre-sign policy hook** works on Ed25519 and SEP-43 wallet signers today. Here
  the limits live in the scheme itself (`MAX_AMOUNT`, `PAY_TO`, allowed assets).
- **MPP** (Machine Payments Protocol): not tried with this account.
- **Key rotation, recovery, several signers:** not in SDF's contract.

## Other ML-DSA wallets

The signature format must match the contract. SDF's example verifies with an empty
FIPS 204 context, and so does this signer. Other projects listed on SDF's page use their
own context (`nido-mldsa-v1`, `manatee-wallet/v1`), so their signatures don't verify
against this contract and this signer's don't verify against theirs. Change the context
on both sides together, never on one.
