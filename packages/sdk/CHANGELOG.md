# Changelog

All notable changes to the `nirium` package are documented here.

## Unreleased

- New, opt-in: `withExpectedAssetCheck(policy, expected)` refuses a payment, before signing, in an asset contract or network that is not on your list. DENY, with a reason that starts with `asset.unexpected` (code `ASSET_NOT_ALLOWED`) or `network.unexpected`. The default list is USDC on testnet and on mainnet; pass `[USDC_TESTNET]` or `[USDC_PUBNET]` to keep an agent on one network. `findUnexpectedAsset({ network, asset }, expected)` is the check on its own.
- The package now ships the full `LICENSE` text and a `NOTICE` file with the credit to keep.

## 0.25.4 - 2026-12-25

- `ResilientSignalClient` keeps the process alive while it waits to reconnect. When the connection was the only thing running, Node exited instead of reconnecting. Call `close()` to stop it.

## 0.25.3 - 2026-12-25

- `apiKey` is optional in `new Agent({ ... })`, and no empty `x-api-key` header is sent without one. Anchoring and verifying receipts, reporting and paying with x402 never needed a key, but TypeScript asked for it.
- Marked `@deprecated`: `getStrategies()`, `getSkills()` and `getSkillMarketplace()`, whose node routes answer `410` since 24 Dec 2026. The example your editor shows for `Agent` is now a signed receipt; it was a call to a closed route.
- README: starts with a signed receipt you can run with no account and no API key.

## 0.25.2 - 2026-12-25

- `checkReceiptExtensions()` reads values strictly, same as the CLI: a hash, host or time inside an array fails its check (it passed), and a value of the wrong type fails instead of throwing.
- `findFirstPqKeyRegistration()`, `checkPqKeyRegistration()` and `findPqKeyRegistration()` throw when Horizon answers without the list of operations, instead of saying the key is not registered.
- New, opt-in: `withPayeeLookalikeCheck(policy, knownPayees)` refuses a payment, before signing, to an address that has the same first and last 4 characters as a known payee but is not that payee (address poisoning). DENY, with a reason that starts with `payee.lookalike` and names the address it imitates. `findLookalikePayee(payTo, knownPayees, { chars })` is the check on its own, to call inside any policy.

## 0.25.1 - 2026-12-16

README only, no code change: documents what 0.25.0 added and was missing from the README (refusal codes, `checkReceiptExtensions`, `x402AttemptId`, payout proofs with `withPayToProof` and `checkPayToProof`), lists the receipt, private-record and post-quantum functions in API Coverage, says the MPP known issue applies from 0.20.0 on (not only 0.20.0 and 0.21.0), and moves a paragraph of the policy conformance section back to its place.

## 0.25.0 - 2026-12-16

- New: receipt extensions v1 ([docs](https://github.com/nirium-protocol/nirium/blob/main/docs/receipt-extensions-v1.md)). `x402DecisionRecord()` turns what `policy.onDecision` receives into a record to anchor, and `x402PaymentRecord()` does it for the settled payment; both carry the same `attempt` id, so "the policy allowed this" and "this paid it" can be matched. The payment record can bind the digest of the seller's own signed receipt (`sellerReceiptOf(response)`) and of the body you received. `checkReceiptExtensions()` checks all of it. Only records with `ext: "nirium-receipt-extensions-v1"` are checked.
- New: `code` and `evidence` in `X402PolicyDecision`, a closed list of refusal codes for a DENY or WAIT (`X402_DECISION_CODES`). Optional: they are recorded, never enforced.
- New, opt-in: `withPayToProof(policy)` refuses a payment whose payTo contradicts the addresses the seller publishes (the draft x402 Payout Proofs, DNS over HTTPS and a well-known file). A seller who publishes nothing is never blocked. The draft is not a standard yet.
- `canonicalJson()` is now tested against the RFC 8785 vectors, and refuses three things it used to write wrong: array holes, lone surrogates and objects that are not plain (a `Date` became `{}`). The hash of any record it wrote right does not change.

## 0.24.0 - 2026-12-12

- New: private records. `sealRecord()` wraps a record with a random 256-bit nonce and returns it with its sha256, so you anchor `{ hash }` and keep the record: a bare hash of a low-entropy record (an amount, a date) can be guessed, a sealed one cannot. `sealRecord(body, { chain: true })` and `{ after }` chain records with `seq` + `prev`; `verifyRecordChain()` reports every broken link, and checks each record against its anchored hash when you pass them. `hmacRef()` replaces payment references and other ids with a per-scope HMAC only the key holder can match. `canonicalJson()` and `privateRecordSha256()` are exported for verifiers in other languages. Format `nirium-private-record-v1`; existing receipts are unchanged. Pattern from Shamba Records' Microvault (microvault#262), written independently.

## 0.23.1 - 2026-12-08

- README only: the post-quantum section said the node stored `pq` only on testnet and that `nirium verify` would check it in a later CLI release. The node stores it on mainnet too (since 4 Dec 2026) and nirium-cli 4.1.0 checks it. No code change.

## 0.23.0 - 2026-12-04

- New, preview: post-quantum signature for audit receipts. `pqKeygen()`, `attestPq()` and `verifyPq()` sign and check `nirium-audit-v1:<content_sha256>` with ML-DSA-65 (NIST FIPS 204), the same statement the ed25519 `agent` signature covers. `pqKeyRegistrationOperation()` and `findPqKeyRegistration()` register the key's sha-256 on the payer's own account (`manage_data` `nirium-pq-v1`) and read its ledger date back from Horizon. Adds `@noble/post-quantum`, loaded only when one of these functions runs. The Nirium node stores `pq` in the anchored receipt (testnet and mainnet since 4 Dec 2026), and `nirium-cli` 4.1.0 checks it.
- `anchorAuditRecord()` takes `pqSigner` (an ML-DSA-65 key pair from `pqKeygen()`) or a ready-made `pq` block, and sends the post-quantum signature next to `agent`. Only the public key and the signature leave the process. It refuses `pq` without an ed25519 signature, before sending anything, and throws if the node does not answer `pqAttested: true` (a node that predates `pq`). `AuditAnchor` gains `pqAttested`.
- Post-quantum key registration: only the FIRST key an account registers under `nirium-pq-v1` counts. `findPqKeyRegistration()` now returns null for a key registered after another one, new `checkPqKeyRegistration()` tells `first`, `not-first` and `not-registered` apart, and new `findFirstPqKeyRegistration()` returns the account's first key. Deletions are skipped. A history longer than `maxPages` now throws instead of answering "not registered".

## 0.22.0 - 2026-12-03

- Marked `@deprecated` the methods whose node routes answer `410`: `execute()`, `executeDemo()`, `startLoop()`, `getRecentSignals()`, `createPayoutRun()`, `submitPayout()`, `onboardPayoutRecipient()`, `submitPayoutOnboard()`, `deployTreasuryVault()`, `depositToTreasuryVault()`, `buildTreasuryRebalance()`, `proposeTreasuryRebalance()` and `executeTreasuryRebalance()`. Treasury and Payouts were tested only with the team's own funds and discontinued on 30 Nov 2026. The methods stay, so existing code gets the node's error instead of a missing function.
- Not deprecated: the treasury exits (`withdrawFromTreasuryVault()`, `setTreasuryRebalanceManager()`, `submitTreasuryTx()`), the treasury reads and `getPayoutRuns()` / `getPayoutTerms()` / `getPayoutInfo()`.
- Docs no longer say "invite-only"; the `x402Fetch()` example uses `/api/v1/premium/market`.

## 0.21.0 - 2026-11-29

- `anchorAuditRecord()` takes `signer` (a Stellar Keypair or anything with `publicKey()` and `sign()`) and `signerId`: it signs `nirium-audit-v1:<content_sha256>` locally, sends only the public key and the signature, and throws if the node does not confirm the key in `attestedBy`. New exports `auditContentSha256()` and `attestAuditRecord()` for signing elsewhere. Works with stellar-sdk 17, whose `Keypair.sign()` returns a `Uint8Array`.
- Docs for `record`, `txHash` and `tag`: the context of a payment goes inside `record`; `txHash`, `network` and `tag` are node metadata outside the hash and the signature.

Known issue in 0.20.0 and 0.21.0: the MPP Charge client (`initMpp()` / `mppFetch()`) fails with `TypeError: prepared.toEnvelope(...).v1 is not a function`. It comes from `@stellar/mpp` 0.7.1, the latest release on npm, which still targets `@stellar/stellar-sdk` 15/16; upstream already moved to 17 on main (stellar/stellar-mpp-sdk#99, #102) but has not published it. x402, Audit Trail and Reporting are not affected. Until a fixed `@stellar/mpp` ships, use `nirium@0.19.8` with `@stellar/stellar-sdk@16` for MPP. Checked on testnet on 23 Nov 2026 (our own test payments, not usage): 0.20.0 + stellar-sdk 17.4.0 failed on MPP and paid over x402 (`85b41e0bade9bf5fc7656c12e50be1a67b7c593ae3c1ad0b6223cd8f84ca5e95`); 0.19.8 + stellar-sdk 16.4.1 paid over MPP (`4495861d68c78baae41f969ead2b0d8b79cfdf34055f7f908cb8beecdfcebecb`).

## 0.20.0 - 2026-11-23

Dependencies move to `@stellar/stellar-sdk` ^17.4.0 (was ^16.3.0) and `@x402/*` ^2.32.0 (was ^2.28.0), after Protocol 30 reached mainnet. `@x402/stellar` 2.32 already required stellar-sdk 17, so a fresh install of 0.19.8 carried two SDK copies; this release carries one.

No change to the public API. The pre-sign policy hook, its `ctx.authorization` fields and the conformance kit behave as before; internally they moved to stellar-sdk 17's XDR accessors.

If you pass your own `signer`: with stellar-sdk 17, `Keypair.sign()` returns a `Uint8Array`. Wrap it with `Buffer.from(...)` before `.toString('base64')`, or the `signedAuthEntry` is not valid base64. See Requirements in the README.

Checked before release with real testnet payments to Nirium's own test endpoint (our own test, not usage), from a fresh install of the packed package: without a policy `820e84f056f7723c257fb2cf2e86f10f512828f48fd20e03b825009850713238`, with an ALLOW policy `415565cb7044dbe59cf73ea1bceaa3141a714fcfba56415d8e2f8a68eb274021`. Published 0.19.8 was checked the same way and also pays.

## 0.19.8 - 2026-11-22

README: the Audit Trail note said IPFS content "cannot be deleted". Corrected: nobody can guarantee deletion from IPFS, because anyone with the CID may have kept a copy; the advice is unchanged (anchor a hash, not personal data). No code change.

## 0.19.7 - 2026-11-21

New `receiptCid(document)`: recomputes a receipt's IPFS CID (CIDv0) locally, with no IPFS node and no new dependency, so a copy you kept can be shown to be the original. Accepts the saved bytes, a string, or the `document` object.

`AuditAnchor` gains an optional `document`: the exact JSON pinned to IPFS, returned by Audit Trail nodes deployed after 21 Nov 2026. Keeping it lets you re-add the receipt to IPFS with the same CID.

## 0.19.6 - 2026-11-17

README: a short note on what a receipt adds over the ledger, with a link to the design FAQ. No code change.

## 0.19.5 - 2026-11-17

Package description and keywords updated. No code change.

## 0.19.4 - 2026-11-17

### Fixed

- `anchorAuditRecord()` now returns `contentSha256`. The node answers with `content_sha256`, and the SDK used to pass that body through unchanged, so the typed `contentSha256` field was always `undefined`. The raw `content_sha256` is kept too.

## 0.19.3 - 2026-11-16

### Changed

- README: Treasury on mainnet is now invite-only for deploy, deposit, set-rebalance-manager, rebalance and propose (the agent returns 403 to free keys since 16-nov-2026); withdraw stays open. The Propose section no longer says "no invite required". Treasury is described as moving funds between idle cash and the strategy, not as a USDC/CETES swap. MPP Charge status matches its own section (untested on mainnet). Docs only, no API change.

## 0.19.2 - 2026-11-16

### Changed

- README: the autonomous-signing section now says it is invite-only until a written legal opinion, instead of "during legal review". No lawyer is reviewing it yet. Docs only, no API change.

## 0.19.1 - 2026-11-12

### Changed

- README leads with Audit Trail: signed receipts and how to verify them with nirium verify or nirium.xyz/verify. HELP text of the 402/403 counters fixed ("Total 402", "Total 403"). Docs only, no API change.

## 0.19.0 - unreleased

### Changed

- `getPayoutRuns()` now returns `{ runs: PublicPayoutRun[] }` instead of `PayoutRun[]`. The node's public `GET /api/payroll/runs` no longer includes `runId` or the IPFS receipt `cid`: a run's receipt is the paying company's evidence, so the public history keeps only what is already public on-chain (amount, asset, recipient count, tx hash). Your own run's CID still comes back from `submitPayout()`. TypeScript code that read `runId` or `cid` from `getPayoutRuns()` will no longer compile; at runtime those fields are `undefined` once a node runs the new version.

## 0.18.0 - 2026-11-07

### Added

- `x402Serve()` routes can declare `input`, `inputSchema`, and/or `output` ([#217](https://github.com/nirium-protocol/nirium/issues/217)): when any is present, the route is announced via `@x402/extensions/bazaar`'s `declareDiscoveryExtension()` as that route's `extensions`, letting a Bazaar (Rail402 on Stellar testnet, Coinbase's CDP Bazaar where applicable) catalog it once a payment for it settles. Without those fields, a route behaves exactly as before - no `extensions` key, no new required dependency (`@x402/extensions` is dynamically loaded only when at least one route opts in). Verified end to end against Rail402's hosted testnet facilitator: a settled payment against a public `x402Serve()`-protected route got the resource listed at `GET https://testnet.rail402.dev/discovery/resources`, trust `origin_verified`.

## 0.17.0 - 2026-11-05

### Added

- `initX402({ maxAmountPerPayment })` ([#106](https://github.com/nirium-protocol/nirium/issues/106)): sets the `@x402/core` 2.28 per-payment cap (`spendControls.maxAmountPerPayment`) so APIs priced above $1 can be paid. Accepts `'$5'`, `'5'` or `5`; validated at `initX402()` time (positive amounts only, `false` is rejected). Without the option, behavior is unchanged: the default stays `$1`. Works with and without `policy`. The `X402SpendCapError` message now points to the option.

### Fixed

- The default `baseUrl` (`Agent` constructor and its JSDoc example) was `http://localhost:3001` - that's only the agent's own standalone fallback, a path the documented `pnpm dev` quickstart never takes (it runs on `3002` via `master.ts`). Now `3002`, matching the quickstart everyone actually follows.
- The `facilitatorApiKey` JSDoc comment on `X402ServeConfig` said "Mainnet lo exige; testnet no" while the runtime check two lines below throws on both networks ("the facilitator rejects unauthenticated servers on testnet too") - directly contradicting the code it described. Same false claim in the README's quickstart comment. Comment-only; behavior was already correct.

### Security

- `@stellar/mpp` > `mppx` > `viem`/`abitype`/`incur` > `zod` could resolve below 4.6.6 (patched) for `GHSA-mrhx-c7xc-m3w5`, previously only allowlisted rather than fixed. Every package on that chain already declares `zod ^4.x` in its own `peerDependencies` - nothing pinned it low, it just never got bumped. Added a scoped `overrides` entry (`mppx`, `@stellar/mpp`, `viem`) so the whole subtree resolves to a patched version; `@x402/core`'s own `zod ^3.x` is untouched. `@x402/core` itself still requires `zod ^3.24.2`, which cannot resolve to 4.x - no patched 3.x release exists, so that one dependency stays allowlisted via `audit-ci`.

## 0.16.1 - 2026-10-11

Documentation and package metadata only. `dist/` is identical to 0.16.0.

### Changed

- `package.json` `repository` now points to `nirium-protocol/nirium` with `directory: packages/sdk`, and `bugs.url` to `nirium-protocol/nirium/issues` (both pointed to the old `nirium-sdk` repo). `nirium-mcp` gets the same change in its own next release.
- README: documents the `x402Serve()` replay and rate-limit guard (`guard`, `X402GuardStore`, `createUpstashX402GuardStore`) with a tested example, credit to Edgadafi, and rewrites the "known limitation" text: without `guard` there is still no replay protection or rate limit. Documents `ResilientSignalClient`.
- README: `/premium/signals` exists only on testnet (mainnet answers 501). Removed two dead links (`/docs/api`, `/docs/mcp`), fixed the GitHub link, removed long dashes.

## 0.16.0 - 2026-10-02

### Added

- `initX402({ policy })` (experimental): pre-sign policy hook for `x402Fetch()` ([#96](https://github.com/nirium-protocol/nirium/issues/96)). The policy is asked after the Stellar authorization is built and before anything is signed; only an `ALLOW` bound to that exact authorization (`contextHash`) and still valid reaches the signer. Optional `currentVersion` re-reads the policy version right before signing and refuses a stale `ALLOW` (not atomic with signing). Refusals throw `X402PolicyError` with an `outcome`. A clock that is not a finite number refuses with `CLOCK_INVALID`. The `onDecision` receipts are `ALLOWED` (notice), then `SIGNED` only once the signer returned a signature or `SIGNER_ERROR` if it did not; the observer runs before the final clock and identity checks, and a promise it returns is not awaited and its rejection is swallowed. Without `policy`, behavior is unchanged. New exports: `X402PolicyError` and the `X402Policy*` types.
- `x402Fetch()` throws `X402SpendCapError` when `@x402/core` (2.23.0 and later) refuses a payment for being above its default per-payment cap of $1. It states the amount asked for, the cap and that the signer was not called, instead of the generic `Failed to create payment payload: ... rejected by spendControls.maxAmountPerPayment` error. Other `spendControls` rejections are unchanged. The cap itself is not exposed in `initX402()` yet. New export: `X402SpendCapError`.
- The gate accepts both auth preimage variants stellar-sdk 16 can produce, the legacy one and CAP-71 (`...WithAddress`), the latter only when bound to the signer's address.

### Fixed

- `initMpp()` threw `TypeError: Mppx.create is not a function` in 0.15.0: it called the wrong export of `mppx` with a configuration the library does not take. It now builds the client the way `mppx` and `@stellar/mpp` document (`Mppx` from `mppx/client`, `stellar.charge()` from `@stellar/mpp/charge/client`) with `polyfill: false`, so it never replaces `globalThis.fetch` (which would also have intercepted the 402s of `x402Fetch`). `MppConfig.network` is still accepted but no longer used: the network comes from the server's challenge. Checked against the agent's own MPP middleware on testnet in `pull` and `push` mode. MPP Charge is still **not** verified end to end against Nirium's hosted endpoints: the testnet one rejected the payment when tested on 2026-10-01, and the mainnet one was not tested; see the README.

### Changed

- `@stellar/stellar-sdk` ^16.3.0 and `@x402/fetch`/`@x402/stellar`/`@x402/core` ^2.28.0. Node.js >= 22.12.0 is now required, and `nirium` declares it in `engines.node` so npm warns up front. The two packages declare `>=22.0.0`, but stellar-sdk 16 pulls in the ESM-only `@noble/hashes` 2.x, and `require()` of an ES module works without a flag only from Node 22.12.0 (on 22.11 `require('nirium')` throws `ERR_REQUIRE_ESM`).

## 0.15.0 - 2026-09-24

### Added

- `x402Serve()`: optional `guard` config for replay protection and rate limiting, off by default. Providing `guard.store` turns on single-use protection against a replayed payment proof (`X-PAYMENT`/`PAYMENT-SIGNATURE`); adding `guard.rateLimit` also turns on a sliding-window rate limit per caller IP. Fails closed (503) for replay protection and open for rate limiting if the store is unavailable, matching the design already proven in a real production `x402Serve()` deployment. New exports: `X402GuardStore`, `X402GuardConfig`, `createUpstashX402GuardStore()` (a reference Upstash-backed store). See [#91](https://github.com/nirium-protocol/nirium/issues/91).

  The store interface and this feature's fail-closed/fail-open split are generalized from - and credited to - a real production integrator's own implementation: **Edgadafi/remesa-liquidez** (commit `1e0cbd5902cb224d3c6a2320cc009cf4df84f513`, `backend/src/middleware/paymentGuard.ts` and `backend/src/middleware/rateLimit.ts`). The code in this package is our own, not copied from theirs.
