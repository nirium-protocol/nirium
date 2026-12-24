# MPP Charge on testnet: one paid request through `initMpp()`

Pays a real [MPP Charge](https://paymentauth.org/draft-stellar-charge-00) server end to end on `stellar:testnet`: the server answers `402`, Nirium's `mppFetch()` signs the SEP-41 transfer, the server settles it on chain, and the payer gets the resource back with a `Payment-Receipt` carrying the settlement hash.

This is the evidence for [#349](https://github.com/nirium-protocol/nirium/issues/349): `initMpp()` *can* pay a Charge server on testnet. What stopped it was the published `@stellar/mpp` client, not Nirium — see [The failure](#the-failure).

## What runs

| Piece | Where |
| --- | --- |
| Charge server (upstream `@stellar/mpp/charge/server` + `mppx`) | [`src/server.ts`](src/server.ts) |
| Payer: `new Agent().initMpp()` → `agent.mppFetch()` | [`src/pay.ts`](src/pay.ts) |
| On-chain confirmation read from Horizon | [`src/verify.ts`](src/verify.ts) |
| Dependency diagnosis, no keys, no network | [`src/doctor.ts`](src/doctor.ts) |

The server prices the resource at `0.01` of testnet USDC (`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`, the Circle SAC) and never sees the payer's key. The payer is a plain Stellar keypair in `.env`, because `mppx` takes a raw secret and exposes no SEP-43 signer hook — the same limitation the SDK documents in `MppConfig`.

## The failure

With the registry versions — `nirium@0.25.1`, `@stellar/mpp@0.7.1`, `mppx@0.6.31`, `@stellar/stellar-sdk@17.5.0` — the challenge is accepted and the credential is never built:

```
unpaid request -> 402
  Payment id="…", realm="127.0.0.1", method="stellar", intent="charge", request="eyJhbW91bnQiOiIxMDAwMDAi…"
TypeError: prepared.toEnvelope(...).v1 is not a function
    at Object.createCredential (node_modules/@stellar/mpp/dist/charge/client/Charge.js:213:75)
    at async Object.wrappedFetch (node_modules/mppx/dist/client/internal/Fetch.js:82:58)
    at async payOnce (src/pay.ts:46:20)
```

`@stellar/mpp@0.7.1` was written against `@stellar/stellar-sdk` 15/16, where `TransactionEnvelope` exposed `v1()`. In sdk 17 the union's arms became properties, so `toEnvelope().v1` is a `TransactionV1Envelope` and not a function. `@stellar/mpp` also declares `peerDependencies: { "@stellar/stellar-sdk": "^15.1.0" }`, which is why `0.7.1` still installs into a sdk 17 tree at all.

Nothing in Nirium calls that code path. `initMpp()` only hands `mppx` one `stellar.charge({ secretKey, mode })` method and keeps `polyfill: false`; the envelope, the auth-entry signature and the settlement all happen inside `@stellar/mpp` + `mppx`. There is no Nirium-side workaround worth shipping: the broken call is inside the credential builder, after the challenge has been read.

The fix is upstream — [stellar/stellar-mpp-sdk#99](https://github.com/stellar/stellar-mpp-sdk/pull/99) (sdk 17 union access) and [#108](https://github.com/stellar/stellar-mpp-sdk/issues/108) ("Release request: 0.7.1 charge client breaks on stellar-sdk 17"), still open when this run was recorded. Draft PR [#533](https://github.com/nirium-protocol/nirium/pull/533) is blocked on it.

## Reproducing it

The diagnosis needs no funding and no network:

```bash
npm install --legacy-peer-deps
npm run doctor        # exits 1 and names the mismatch on registry versions
```

With the upstream fix built and installed (this rewrites `package.json` / `package-lock.json` in your working tree only):

```bash
npm run use-upstream-mpp     # builds stellar/stellar-mpp-sdk@59a6c8d, pins mppx 0.13.4
npm run doctor               # => compatible
```

`git checkout -- package.json package-lock.json && npm install --legacy-peer-deps` returns to the registry versions. Distinguishing detail: the fix needs `mppx` 0.7+, and the SDK still declares `mppx: ^0.6.31`, so both `mppx` and `@stellar/mpp` have to move together — which is why the SDK's own `mppx` dependency is documented, not changed, by this example.

Then, with two funded keys:

```bash
cp .env.example .env
npm run keys                 # fill SERVER_*, PAYER_*, MPP_SECRET_KEY into .env
npm run setup                # friendbot + USDC trustlines + 100 XLM -> USDC (testnet DEX)
npm run demo                 # starts the server, pays it, reads the settlement back
npm run verify -- <txHash>   # or re-check a settlement later
```

## The recorded run

Terminal recording of the run below: [`mpp-charge-demo.mp4`](https://github.com/Emmanuel-Ugochukwu1/nirium/releases/download/evidence-349-mpp-demo/mpp-charge-demo.mp4) ([GIF](https://github.com/Emmanuel-Ugochukwu1/nirium/releases/download/evidence-349-mpp-demo/mpp-charge-demo.gif), [asciicast](https://github.com/Emmanuel-Ugochukwu1/nirium/releases/download/evidence-349-mpp-demo/mpp-charge-demo.cast)).

`npm run demo` with the upstream fix, 2026-12-23:

```
@stellar/mpp Charge server on http://127.0.0.1:3412/signals/trading
  recipient GC3EE26E2AA5UY7G3ANMMLFYHK5OYBGZRJRGOUZ5KU36DQKJQIS6BEEO
  price     0.01 USDC (CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA)
unpaid request -> 402
  Payment id="Nx9yl6Vy8MDuZkLaL2vvBTjv7if7AwjiHsC9zFoAG-I", realm="127.0.0.1", method="stellar", intent="charge", …
HTTP 200
body  {"symbol":"XLM/USDC","signal":"buy","confidence":0.71,"paidWith":"mpp-charge"}
receipt {"method":"stellar","reference":"19616fd022848aa84b86b047149a62bf9b11acfd25afdbf88b51e64372515b51","status":"success","timestamp":"2026-12-23T07:25:29.290Z"}
settlement tx 19616fd022848aa84b86b047149a62bf9b11acfd25afdbf88b51e64372515b51
tx 19616fd022848aa84b86b047149a62bf9b11acfd25afdbf88b51e64372515b51
  successful true | ledger 6397414 | 2026-12-23T07:25:28Z
  0.0100000 USDC debited from GBTMHYTSSHVM6QQQGRU4BMDIO25GCBRHFVWNIZT6XVNRX5PJRU2ZVPN7
  0.0100000 USDC credited to GC3EE26E2AA5UY7G3ANMMLFYHK5OYBGZRJRGOUZ5KU36DQKJQIS6BEEO
recipient GC3EE26E2AA5UY7G3ANMMLFYHK5OYBGZRJRGOUZ5KU36DQKJQIS6BEEO
  USDC balance now: 0.0400000
payer GBTMHYTSSHVM6QQQGRU4BMDIO25GCBRHFVWNIZT6XVNRX5PJRU2ZVPN7
  USDC balance now: 209.4823168
```

| Item | Value |
| --- | --- |
| Settlement tx | [`19616fd0…15b51`](https://stellar.expert/explorer/testnet/tx/19616fd022848aa84b86b047149a62bf9b11acfd25afdbf88b51e64372515b51) |
| Ledger / close time | `6397414` / `2026-12-23T07:25:28Z` |
| Version pinned for the run | `@stellar/mpp` `59a6c8d` + `mppx` `0.13.4` (with the registry `0.7.1` / `0.6.31`: `TypeError`, 0 USDC moved) |
| Charge server (seller) | `GC3EE26E2AA5UY7G3ANMMLFYHK5OYBGZRJRGOUZ5KU36DQKJQIS6BEEO` |
| Payer (buyer) | `GBTMHYTSSHVM6QQQGRU4BMDIO25GCBRHFVWNIZT6XVNRX5PJRU2ZVPN7` |
| Price paid | `0.01` USDC (Circle SAC `CBIELTK6Y…DAMA`), 1 op, pull mode |

Repeat runs on the same accounts: [`9d1726f1…`](https://stellar.expert/explorer/testnet/tx/9d1726f1b679251af4d393bb79bf6de3ebbe4942e7b33137550769ef4d86a277) (first success), [`f6f84ea2…`](https://stellar.expert/explorer/testnet/tx/f6f84ea2d7224fc44890792ef397124f84af2188fb0d8d5bbd946c4164b086b2), [`85b0f58b…`](https://stellar.expert/explorer/testnet/tx/85b0f58bc98dc45ba5a5522c37e60936b7d3c49e8efb7746a3d2f7c3a9cad9a4). The receipt's `reference` is the settlement hash in every one of them, so the payer can verify a payment without trusting the server's word.

`testnet` only. Keys live in `.env`, which is git-ignored; the ones above hold testnet funds and nothing else.

## What this does not cover

- **Push mode is untested.** `initMpp({ mode: 'push' })` passes the mode through and the SDK has its own checks, but every settlement above is pull mode (no `feePayer` on the server).
- **The hosted endpoint.** `api.nirium.xyz`'s own MPP route was still rejecting MPP payments on 2026-10-01 (`402 Verification Failed`, noted in `packages/sdk/src/index.ts`). That is a server-side issue, unrelated to this client path, and not re-checked here.
- **The SDK dependency.** `packages/sdk/package.json` still pins `@stellar/mpp ^0.7.1` / `mppx ^0.6.31`, i.e. a tree that cannot sign a Charge on sdk 17. Moving it belongs with the upstream release (#108), not with this example.
- **The temporary pin.** When upstream publishes a release for sdk 17, `npm run use-upstream-mpp` becomes unnecessary and `npm install` is enough.
