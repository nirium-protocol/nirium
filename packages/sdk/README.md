# nirium

Signed receipts for what the ledger can't show, and x402 payments in USDC on Stellar. For apps, backends and AI agents. Non-custodial: your key signs on your side and never leaves your process.

- **Audit Trail:** sign a record (what a payment was for, why one was refused, a delivery, an approval) with your own Stellar key, anchor it and get a CID that anyone can check. See [Audit Trail](#audit-trail).
- **x402 payments, both directions:** pay for other APIs with `initX402()` and charge for your own with `x402Serve()`. An MPP Charge client is included, experimental.

**Status:** x402 and Audit Trail run on Stellar mainnet; MPP Charge is verified on testnet and untested on mainnet, and its client fails from 0.20.0 on until `@stellar/mpp` supports stellar-sdk 17 (use 0.19.8 for MPP, see [MPP Charge](#mpp-charge-experimental)); Treasury and Payouts were tested only with the team's own funds and discontinued on 30 Nov 2026. Every claim, with its network, date and transaction hash: [EVIDENCE.md](https://github.com/nirium-protocol/nirium/blob/main/EVIDENCE.md).

> **What a receipt proves**
> A receipt proves the record has not changed since it was anchored and which key declared it. It does not prove the content is true. The time shown (`anchoredAt`) is the anchoring node's clock, not a ledger timestamp. A receipt is tamper-evident, not tamper-proof or immutable: anyone can check whether the data still matches its CID, but nothing prevents someone from changing a local copy.

## Install

```bash
npm install nirium
```

## Quick Start

Your first signed receipt, on testnet, with no account and no API key:

```js
// receipt.mjs   (npm install nirium @stellar/stellar-sdk)
import { Keypair } from '@stellar/stellar-sdk';
import { Agent } from 'nirium';

// A throwaway key is fine to try it. In production, load your own from the environment.
const signer = Keypair.random();
const agent = new Agent({ baseUrl: 'https://nirium-agent.fly.dev' }); // testnet

const receipt = await agent.anchorAuditRecord({
  record: { order: 'A-12', purpose: 'October hosting', approvedBy: 'policy-v1' },
  signer,
});
console.log(receipt.cid);
```

```bash
node receipt.mjs                                # prints the CID
npx -y nirium-cli@latest verify <the CID>       # HASH: MATCH, SIGNATURE: VALID
```

Or paste the CID at [nirium.xyz/verify](https://nirium.xyz/verify). The record is public, so don't put personal data in it: see [Private records](#private-records-anchor-without-publishing). For mainnet, use `https://nirium-agent-mainnet.fly.dev`.

Next: [sign with your own key](#signed-receipts-prove-which-key-declared-it) · [pay an API](#x402-pay-per-request) · [charge for yours](#x402serve-charging-your-own-api).

## Audit Trail

Anchor evidence to IPFS and get back a CID - an integrity seal, not notarization.

```typescript
const anchor = await agent.anchorAuditRecord({
  hash: 'sha-256:9f86d081...',   // hash of your own file or event
  tag: 'invoice-batch-jul',
});
console.log(anchor.cid);
```

Anchor a **hash** rather than the data itself: nobody can guarantee that something is deleted from IPFS (anyone with the CID may have kept a copy), so raw personal data could outlive any erasure request.

### Signed receipts: prove which key declared it

The CID proves the fact was not altered. Sign it and it also proves which key declared it, not who that key belongs to: `nirium-audit-v1:<content_sha256>`, signed locally with your own Stellar key. Only the signature and the public key are sent; an invalid signature is rejected with `400` and nothing is anchored.

Pass `signer` and the SDK does the signing, and throws if the node does not confirm the same key in `attestedBy`:

```typescript
import { Keypair } from '@stellar/stellar-sdk';

const anchor = await agent.anchorAuditRecord({
  // What the payment or action was for goes INSIDE the record.
  record: { order: 'A-12', amount: '0.05', asset: 'USDC', approvedBy: 'policy-v1' },
  signer: Keypair.fromSecret(process.env.AGENT_SECRET!),
  signerId: 'my-agent',
});
console.log(anchor.cid, anchor.attestedBy);
```

**Put the context inside `record`.** Only the record (or the `hash` you give) is covered by `content_sha256` and by the signature. `txHash`, `network` and `tag` are node metadata, outside both, so an order id or a quote next to them proves nothing.

To sign somewhere else (a hardware key, another service), use `auditContentSha256()` and `attestAuditRecord()`, then pass the result as `agent`:

```typescript
import { attestAuditRecord } from 'nirium';

const agentAttestation = attestAuditRecord({ hash }, kp, 'my-agent');   // hash or record
await agent.anchorAuditRecord({ hash, agent: agentAttestation });
```

Live check, 29 Nov 2026, testnet: `signer` with a fresh key anchored [`QmbSMzGr5YofShb4pzPp43bnfMzgED5CMxivtELa6VaY2C`](https://nirium.xyz/verify?cid=QmbSMzGr5YofShb4pzPp43bnfMzgED5CMxivtELa6VaY2C); `npx nirium-cli verify` gives `HASH: MATCH`, `SIGNATURE: VALID` (agent id `sdk-selftest`) and `VERIFICATION PASSED`. A Nirium self-test, not third-party use.

### Post-quantum signature (preview)

A receipt is kept for years, and its ed25519 signature is what a large quantum computer could forge one day. You can add a second signature over the same statement with ML-DSA-65 (NIST FIPS 204). This protects the receipt only: the payment is still signed with your account's ed25519 key.

A second signature is only worth something if the ML-DSA key was tied to your account before ed25519 can be broken. So register it once, on your own account, with a `manage_data` entry `nirium-pq-v1` that holds sha-256 of the public key. The ledger dates it.

```typescript
import { pqKeygen, pqKeyRegistrationOperation, auditContentSha256, attestPq, verifyPq, checkPqKeyRegistration } from 'nirium';

const pq = pqKeygen();                 // keep pq.seed (32 bytes) secret: pqKeygen(seed) rebuilds the pair
// once: add pqKeyRegistrationOperation(pq.publicKey) to a transaction your account signs and sends

const sha = auditContentSha256({ record });
const pqAttestation = attestPq(sha, pq);                 // { alg: 'ml-dsa-65', key, signature }
verifyPq(pqAttestation, sha);                             // { ok: true }
await checkPqKeyRegistration('G...', pqAttestation.key);  // { status: 'first' | 'not-first' | 'not-registered', first }

// Or let anchorAuditRecord sign both: ed25519 (`signer`) and ML-DSA-65 (`pqSigner`).
// Only public keys and signatures are sent. It throws if the node does not confirm `pqAttested`.
const anchor = await agent.anchorAuditRecord({ record, signer: keypair, pqSigner: pq });
anchor.pqAttested;                                        // true
```

Accept the post-quantum signature only if the key is the **first** one the account registered (`status: 'first'`) and `first.registeredAt` is before the receipt was anchored. Why the first: anyone holding the account's ed25519 key can add an entry, so once ed25519 breaks an attacker could register a key of their own. The first entry was written while ed25519 still held. So register once and keep the seed: a key registered later, even to replace a lost one, does not count. `findPqKeyRegistration()` returns the registration only when the key is the first, and `findFirstPqKeyRegistration()` returns the account's first one whatever key it holds. If the account's history is too long to read, they throw rather than answer "not registered".

The secret never leaves your process. The `manage_data` entry locks one base reserve of your own XLM until you remove it; removing it does not change which key was first.

The Nirium node stores the `pq` block in anchored receipts on testnet and mainnet (since 4 Dec 2026), and `nirium verify` checks it since nirium-cli 4.1.0 (`--require-pq` to require it). Mainnet self-test, 4 Dec 2026: [`QmS3gaAi…X4jEtf`](https://nirium.xyz/verify?cid=QmS3gaAiADPXit864n38qy2sBQpW1NmSuARxQvg6X4jEtf), a Nirium self-test, not third-party use.

Live check, 4 Dec 2026, testnet: a fresh account registered its key in [`32f00413…5dc5`](https://stellar.expert/explorer/testnet/tx/32f004136998bf37f1c0b81482a01de7ed2504fe23f6441fea21e797eb865dc5); both signatures verified over the same statement, a changed record failed, and `findPqKeyRegistration()` returned that transaction. A Nirium self-test, not third-party use.

Live check of `pqSigner` and the first-key rule, 4 Dec 2026, testnet: another fresh account registered key A ([`02fd706e…e020`](https://stellar.expert/explorer/testnet/tx/02fd706e94c26dc9830736fa941d60ffe413e8ee8d1d41800cd2fd95e80ee020)) and anchored [`QmWwdPH9…wJjNBG`](https://nirium.xyz/verify?cid=QmWwdPH98fbStnEDYXCGZKpAz8u2qKU7pcba1EgKwJjNBG) with `anchorAuditRecord({ signer, pqSigner })`. It then registered key B ([`ef588465…c86b`](https://stellar.expert/explorer/testnet/tx/ef58846543245ba08f52f40b06fc78c4b1748961a37df7da9c741c0085b6c86b)) and anchored [`QmPAWPW5…Gs6j`](https://nirium.xyz/verify?cid=QmPAWPW5XzJmJY99cMQKQhMi7ma7ryb59A48cxB585Gs6j) with it. `nirium verify --require-pq` passes the first and fails the second ("registered a different post-quantum key first"). A Nirium self-test.

### Private records: anchor without publishing

`anchorAuditRecord({ record })` pins the record itself, where anyone can read it. For anything private (a loan, a customer, an approval), keep the record and anchor only its hash. A bare hash of a record with few possible values can be guessed by trying them, so `sealRecord()` adds a random 256-bit nonce. Chain records to make a later edit show up in every record after it, and put references through `hmacRef()`.

```typescript
import { sealRecord, verifyRecordChain, hmacRef } from 'nirium';

const refKey = process.env.RECORD_REF_KEY!; // 32+ bytes, stays with you
const accepted = sealRecord({ step: 'accepted', loan: 'L-1', amount: 5000 }, { chain: true });
const disbursed = sealRecord({ step: 'disbursed', loan: 'L-1', ref: hmacRef(refKey, 'L-1', 'MPESA-QX12') }, { after: accepted });

await agent.anchorAuditRecord({ hash: disbursed.sha256, signer: keypair, tag: 'loan' });
// Store accepted.record and disbursed.record yourself. Later, anyone you give them to can check:
verifyRecordChain([accepted.record, disbursed.record], [accepted.sha256, disbursed.sha256]); // { ok: true, problems: [] }
```

Only the hash and your signature leave your process; the body and the nonce never do. The chained, nonce-salted shape follows the pattern Shamba Records' Microvault shipped in its own record pinning.

### Keep your own copy

The receipt lives on IPFS only while someone pins it. `anchorAuditRecord()` returns the exact `document` that was pinned (nodes deployed after 21 Nov 2026); save it, and `receiptCid()` shows any time that your copy is the original. If IPFS ever loses it, add the same bytes again (`ipfs add --cid-version=0`) and you get the same CID.

```typescript
import { receiptCid } from 'nirium';
import fs from 'node:fs';

const anchor = await agent.anchorAuditRecord({ hash, tag: 'invoice-batch-jul' });
if (anchor.document) {
  const bytes = JSON.stringify(anchor.document);   // exactly what was pinned, no trailing newline
  fs.writeFileSync('receipt.json', bytes);
  console.log(receiptCid(fs.readFileSync('receipt.json')) === anchor.cid);   // true
}
```

### Verify any receipt, without trusting Nirium

```bash
npx nirium-cli verify <cid> --hash <64-hex-sha256>
```

`nirium verify` fetches the document from IPFS, recomputes the hash and checks the ed25519 signature against the declared Stellar key. You can also paste a CID at [nirium.xyz/verify](https://nirium.xyz/verify), with no account. More in [docs/verify-audit-cid.md](https://github.com/nirium-protocol/nirium/blob/main/docs/verify-audit-cid.md).

**What a receipt adds over the ledger:** a Stellar payment is already public, so a receipt that only repeats payer, payee and amount proves nothing new; link the transaction instead. Receipts are for what the ledger doesn't hold: policy decisions (including refused payments that were never signed), what a payment was for, off-chain records, and which key declared them. More in the [design FAQ](https://github.com/nirium-protocol/nirium/blob/main/docs/DESIGN-FAQ.md).

## API Coverage

| Category | Methods |
|---|---|
| Health | `ping()`, `health()`, `systemHealth()` |
| Execution (closed with Treasury, 30 Nov 2026) | `execute()`, `executeDemo()` |
| Market | `getTickers()`, `getMarket()`, `getStats()`, `getLoopStatus()`, `startLoop()`, `stopLoop()`, `triggerScan()` |
| Signals (the hosted signal feed closed on 1 Dec 2026) | `createSubscription()`, `getSubscriptions()`, `deleteSubscription()`, `getSubscriptionStats()`, `getRecentSignals()` |
| Skills and strategies (closed with Treasury; the lists answer `410` since 24 Dec 2026) | `getSkills()`, `installSkill()`, `uninstallSkill()`, `getSkillMarketplace()`, `executeSkillAction()`, `getStrategies()` |
| Webhooks | `registerWebhook()`, `getWebhooks()`, `deleteWebhook()`, `testWebhook()` |
| Auth | `getAuthToken()`, `createAuthKey()`, `getAuthKeys()`, `revokeAuthKey()` |
| Revenue | `getRevenue()`, `getInfo()` |
| Nodes | `getNodes()` |
| Payouts (discontinued 30 Nov 2026) | `createPayoutRun()`, `submitPayout()`, `onboardPayoutRecipient()`, `submitPayoutOnboard()`, `getPayoutRuns()`, `getPayoutTerms()`, `getPayoutInfo()` |
| Treasury (discontinued 30 Nov 2026) | `getTreasuryInfo()`, `getTreasuryVault()`, `getTreasuryVaults()`, `getTreasuryStrategyAsset()`, `deployTreasuryVault()`, `depositToTreasuryVault()`, `withdrawFromTreasuryVault()`, `setTreasuryRebalanceManager()`, `buildTreasuryRebalance()`, `proposeTreasuryRebalance()`, `executeTreasuryRebalance()`, `submitTreasuryTx()` |
| Audit Trail | `anchorAuditRecord()`, `getAuditInfo()` |
| Reporting | `getReportingSummary()`, `getReportingExport()`, `getReportingExportUrl()` |
| Receipts (functions, not `Agent` methods) | `auditContentSha256()`, `attestAuditRecord()`, `receiptCid()`, `x402DecisionRecord()`, `x402PaymentRecord()`, `sellerReceiptOf()`, `checkReceiptExtensions()`, `x402AttemptId()`, `X402_DECISION_CODES`, `withPayToProof()`, `checkPayToProof()`, `evaluatePayToProofs()`, `payToProofMessage()`, `dohResolver()` |
| Private records | `sealRecord()`, `verifyRecordChain()`, `privateRecordSha256()`, `hmacRef()`, `canonicalJson()` |
| Post-quantum (preview) | `pqKeygen()`, `pqKeyId()`, `attestPq()`, `verifyPq()`, `pqKeyRegistrationOperation()`, `findFirstPqKeyRegistration()`, `checkPqKeyRegistration()`, `findPqKeyRegistration()` |
| Admin | `configureLLM()` |
| WebSocket | `subscribe()`, `onLog()`, `disconnect()` |
| x402 Payments | `initX402()`, `x402Fetch()`; functions, not `Agent` methods: `withPayeeLookalikeCheck()`, `findLookalikePayee()`, `withExpectedAssetCheck()`, `findUnexpectedAsset()` |
| MPP Charge client (experimental, see below) | `initMpp()`, `mppFetch()` |

## Authentication

Receipts, reporting and x402 payments need no key. The routes marked "API key" in the [access table](#endpoint-access-model) do; get one at [nirium.xyz/keys](https://nirium.xyz/keys).

```typescript
const agent = new Agent({
  apiKey: process.env.NIRIUM_API_KEY,
  baseUrl: 'https://nirium-agent.fly.dev',
});
```

`apiKey` is optional since 0.25.3; TypeScript asks for it in earlier versions, where an empty string works.

## Payment Protocols

### x402: Pay-Per-Request
```typescript
agent.initX402({
  secretKey: 'S...',           // Stellar secret key
  network: 'stellar:testnet',
});

const response = await agent.x402Fetch('https://nirium-agent.fly.dev/api/v1/premium/market');
const data = await response.json();
```

#### Per-payment cap

`@x402/core` 2.23.0 and later refuse any payment above a default cap of **$1** per request (a default asset such as USDC), before anything is signed. `x402Fetch()` now says so with an `X402SpendCapError` instead of a generic error:

```typescript
import { X402SpendCapError } from 'nirium';

try {
  await agent.x402Fetch(url);
} catch (e) {
  if (e instanceof X402SpendCapError) {
    console.log(e.formattedAmount, e.cap, e.signerCalled); // '2 USDC' '$1' false
  }
}
```

The error carries `url`, `amount` (atomic units, the cheapest offer when the server lists several), `formattedAmount`, `asset`, `network` and `cap`, and `signerCalled` is always `false`: nothing was signed or sent. The cap is enforced by `@x402/core`. Other `spendControls` rejections (for example a non-default asset) still surface as the original error.

To pay an API priced above $1, raise the cap explicitly with `maxAmountPerPayment` (a USD amount: `'$5'`, `'5'` or `5`; it applies to default assets such as USDC):

```typescript
agent.initX402({ secretKey: 'S...', network: 'stellar:pubnet', maxAmountPerPayment: '$5' });
```

Why the default stays at $1: an agent pays whatever a server's 402 asks for, without a human in the loop, so a low cap limits the damage from a mispriced or malicious endpoint. Raising it is a choice the integrator makes on purpose; omitting the option keeps `@x402/core`'s $1. It must be a positive amount, checked when `initX402()` runs; `false` (no cap) is not accepted. The option also applies when a `policy` is set, and a payment above the cap is refused before the policy or the signer is reached.

#### Pre-sign policy hook (experimental)

Pass `policy` to `initX402()` and every `x402Fetch()` asks your policy before anything is signed. The question is asked after the Stellar authorization is built, so the policy sees exactly what would be signed: amount, destination, asset, nonce, expiration ledger and network, decoded from the bytes.

**Experimental, new in 0.16.0.** The shape of `policy` (the context object, the outcomes, the records `onDecision` receives) can still change in a minor release before 1.0.0. Its scope is the agent-side cases that [#96](https://github.com/nirium-protocol/nirium/issues/96) groups as G1 (they come from the harness of @CodeDeityX), and nothing beyond them. What it does not cover is listed in the last paragraph of this section: code in the same process that holds the raw signer (L02 in that discussion), and pending-capacity reservation (L01: concurrent requests that observe the same remaining capacity). Neither is solved.

```typescript
import { X402PolicyError } from 'nirium';

agent.initX402({
  signer: walletSigner,
  network: 'stellar:pubnet',
  policy: {
    evaluate: async (ctx) => {
      const ok = BigInt(ctx.authorization.amount) <= myLimit;
      return ok
        ? { decision: 'ALLOW', contextHash: ctx.contextHash, policyVersion: 'v7', expiresAt: Date.now() + 2_000 }
        : { decision: 'DENY', reason: 'over limit' };
    },
    // Optional: the policy version in force right now.
    currentVersion: async () => myPolicyStore.version(),
  },
});

try {
  await agent.x402Fetch(url);
} catch (e) {
  if (e instanceof X402PolicyError) console.log(e.outcome); // DENY, WAIT, TIMEOUT, STALE, ...
}
```

Only an `ALLOW` that echoes this authorization's `contextHash`, and is still valid, reaches the signer. Everything else signs nothing: `DENY`, `WAIT`, an exception, no answer before the deadline (`timeoutMs`, default 5 s, never more than half the payment's `maxTimeoutSeconds`), a malformed answer, an `ALLOW` past its `expiresAt`, a signer whose address changed while the policy was being asked, or a clock (`now`) that does not return a finite number (`CLOCK_INVALID`). Without `policy`, `x402Fetch()` behaves exactly as before.

**Stale ALLOW.** With `currentVersion` set, it is read after the `ALLOW` and right before signing, and the `ALLOW` signs only if its `policyVersion` matches. A rejected, empty or late read signs nothing. This check is **not atomic with signing**: the version can change after it is read, or while the signer runs. It narrows the window to the synchronous step between the read and the signer call; it does not close it. `expiresAt` is checked again after the read.

**Receipts (`onDecision`).** A payment whose `ALLOW` is accepted produces an `ALLOWED` record. `ALLOWED` does **not** mean every check has passed: it is a notice, sent before the policy-version read and the final clock and identity checks. What follows it is either a refusal from those checks (`STALE`, `EXPIRED`, `TIMEOUT`, `CLOCK_INVALID`, `SIGNER_CHANGED`, ...) or the signer's result: `SIGNED` (the signer returned a signature) or `SIGNER_ERROR` (it rejected, threw, or returned no `signedAuthEntry`; its own error is rethrown untouched). `SIGNED` therefore means a signature exists. The observer cannot change the outcome. A synchronous throw from it is swallowed. If it returns a promise (or any thenable), that is not awaited, so it cannot delay a payment, and its rejection is swallowed so it never becomes an unhandled rejection. It runs before the final clock and identity checks, so what it changes there is detected.

**Rejected before the policy is consulted.** An authorization that is not a single `transfer(from, to, amount)` matching the selected payment requirements (asset, destination, amount, network, no sub-invocations, `from` equal to the signer) is refused without calling `evaluate`. A CAP-71 preimage must be bound to the signer's own address.

**Signature check.** The hook only checks that the signer returned a non-empty `signedAuthEntry`; it does not verify the signature itself. That check comes from `@stellar/stellar-sdk`: `authorizeEntry` verifies the signature against sha256 of the preimage before it enters the transaction (verified in 16.3.0, the version this package requires). A signature over different bytes, or by a different key, never reaches the merchant; a test in this package pins that.

**What this does not do.** It is a check on the agent side, not account-level enforcement: code in the same process that holds the raw signer can still call it directly (the L02 limit in #96; so can code that replaces its `signAuthEntry`, which is looked up at call time), and nothing on-chain enforces the policy. It does not solve pending-capacity reservation (L01 in #96: concurrent requests that observe the same remaining capacity): two calls evaluated at the same time can each fit a limit that together they exceed, and an aggregate cap has to be held by your policy. Discussed in [#96](https://github.com/nirium-protocol/nirium/issues/96), where @CodeDeityX laid out the agent-side cases this hook is built against.

**Conformance test for your engine.** The SDK ships one shared test any engine can run ([#226](https://github.com/nirium-protocol/nirium/issues/226)). It puts your hook through the real gate and the real `@stellar/stellar-sdk` signing path, with no RPC and no network, and checks seven cases. An `ALLOW` that echoes the exact `contextHash` must sign exactly once. `DENY`, `WAIT`, an `ALLOW` with a wrong `contextHash`, an `ALLOW` past its `expiresAt`, a malformed answer and an answer after the timeout must each sign nothing. You give it one payment your engine allows and one it denies, plus one it answers `WAIT` to if it ever does. The last four cases start from your engine's own `ALLOW` and change it the way each case names. It is experimental like the hook and is not exported from the package index, so import it from `dist`:

```typescript
// test/conformance.test.ts, run with `node --test` (via tsx for TypeScript)
import { runPolicyConformance } from 'nirium/dist/x402-policy-conformance.js';

runPolicyConformance({
  name: 'my engine',
  createHook: () => myEngine.hook(), // called once per case: return a fresh one
  allow: { amount: '2500000' },      // base units; payTo, asset, url, method are optional
  deny: { amount: '50000000' },
  // wait: { amount: '1', payTo: 'G...' }, // only if your engine answers WAIT
});
```

**What passing means.** Your engine answers correctly (allows what it should, denies what it should, binds its `ALLOW` to the exact `contextHash`) and the gate fails closed around it. It does **not** validate your policy logic: it only checks the two or three payments you give it, and several cases (wrong hash, expired, malformed, timeout) mostly exercise the gate on top of your engine's `ALLOW`. Test the rules themselves with your own tests.

Your hook is used as-is, so a class instance works: its prototype methods (`currentVersion`, `onDecision`) are called on the instance. The timeout case runs the gate with `timeoutMs` 100 (change it with `runPolicyConformance(target, { timeoutMs })`); your engine still gets its own `timeoutMs` (default 5000 ms) to answer, so a slow remote engine does not fail that case.

Each case is a `node:test` test. To use another runner, `policyConformanceCases(target)` returns the cases as `{ name, run }`. [`examples/x402-policy-daily-budget`](../../examples/x402-policy-daily-budget) runs it in CI.

### Decision and payment records

`onDecision` gives you what your policy answered, including refusals that signed nothing. Turn it into a record and anchor it:

```ts
import { Agent, x402DecisionRecord, x402PaymentRecord, sellerReceiptOf, withPayToProof } from 'nirium';

let signed; // the context of the payment that was signed
const policy = withPayToProof({          // optional: refuse a payTo the seller does not publish
  evaluate: async (ctx) => BigInt(ctx.authorization.amount) > 500000n
    ? { decision: 'DENY', code: 'AMOUNT_OVER_LIMIT', reason: 'above 0.05 USDC' }
    : { decision: 'ALLOW', contextHash: ctx.contextHash },
  onDecision: (r) => {
    if (r.outcome === 'SIGNED') signed = r.context;
    if (r.outcome === 'DENY') agent.anchorAuditRecord({ record: x402DecisionRecord(r), signer }).catch(console.error);
  },
});

// after x402Fetch() returns `res`, with the settled transaction hash in `tx`:
const body = new Uint8Array(await res.arrayBuffer());
const record = x402PaymentRecord({ context: signed, tx, sellerReceipt: sellerReceiptOf(res), responseBody: body });
await agent.anchorAuditRecord({ record, signer });
```

Both records carry the same `attempt` id. Keep the body and the seller's receipt: the record holds only their hashes, and `nirium verify <cid> --response-body body.bin` compares them. `sellerReceiptOf` does not check the seller's signature, and returns undefined when the seller sends no receipt. Format: [docs/receipt-extensions-v1.md](https://github.com/nirium-protocol/nirium/blob/main/docs/receipt-extensions-v1.md).

#### Refusal codes

A `DENY` or `WAIT` can carry one code from a closed list (`X402_DECISION_CODES`). Free text stays in `reason`; the code is what software reads, and `nirium verify` checks that it is on the list and matches the outcome.

| Code | Outcome | Meaning |
|---|---|---|
| `AMOUNT_OVER_LIMIT` | DENY | The amount is above the payer's per-payment limit |
| `NEEDS_APPROVAL` | WAIT | The amount needs a person to approve it |
| `ASSET_NOT_ALLOWED` | DENY | The token is not on the payer's allowlist |
| `PAYTO_NOT_ALLOWED` | DENY | The destination is not on the payer's allowlist |
| `PAYTO_MISMATCH` | DENY | The seller publishes payout proofs and this payTo is not in them (see below) |
| `FEE_PAYER_NOT_ALLOWED` | DENY | The fee payer is not an allowed facilitator |
| `OTHER` | DENY or WAIT | Anything else; see `reason` |

#### Check the extensions in your own code

```ts
import { checkReceiptExtensions, x402AttemptId } from 'nirium';

const r = checkReceiptExtensions(doc.record, { sellerReceipt, responseBody: body });
if (!r.ok) console.log(r.checks.filter((c) => !c.ok));   // which check failed, and why

x402AttemptId(doc.record.payment);   // recompute the attempt id yourself
```

`present: false` means the record does not declare `ext: "nirium-receipt-extensions-v1"`, so nothing was checked and it reads as it always did. This checks the record's own fields only: the hash, the signature and the anchor are what `nirium verify <cid>` adds on top. The seller's own signature on its receipt is not checked.

#### Refuse an asset or network you did not expect

The seller's 402 names the asset contract and the network. Anyone can issue a token whose symbol is USDC, so check the contract address, not the name. `withExpectedAssetCheck(policy, expected)` answers `DENY` before anything is signed when the `(network, asset contract)` pair is not on your list: `asset.unexpected` for another contract, `network.unexpected` for a network with nothing on the list.

```ts
import { withExpectedAssetCheck, USDC_TESTNET } from 'nirium';

agent.initX402({
  secretKey: process.env.STELLAR_SECRET,
  policy: withExpectedAssetCheck(myPolicy, [USDC_TESTNET]), // testnet USDC and nothing else
});
```

Without a list it accepts USDC on testnet **and** on mainnet, so pass one pair to keep an agent on one network. It runs before your policy and reads the list once. `findUnexpectedAsset({ network, asset }, expected)` is the check on its own.

**What `x402Fetch()` already does.** Before your policy runs, `@x402/core` refuses any asset but USDC, so listing another token here does not make it payable. The network in `initX402()` does not limit which network a seller can ask for: a 402 for the other one normally fails while the payment is simulated, because your RPC does not have that contract. This rule does not depend on that, but it only runs once the payment is built.

#### Payout proofs before signing (draft)

`withPayToProof(policy)` asks the seller's domain whether the payTo of a 402 is one it publishes, following the draft [x402 Payout Proofs](https://github.com/x402-foundation/x402/issues/4320) (`x402payto1`, not a standard yet). The seller publishes a DNS TXT record at `_x402-payto.<host>` or a file at `https://<host>/.well-known/x402-payto.json`. Only a `mismatch` (the seller publishes proofs and this payTo is not in them) turns into `DENY` with `PAYTO_MISMATCH`, and the receipt records where and when the proof was read. A seller who publishes nothing is never blocked.

```ts
import { checkPayToProof, dohResolver } from 'nirium';

const proof = await checkPayToProof({ url, payTo, network: 'stellar:pubnet' });
proof.outcome; // verified | mismatch | forwarded | absent | malformed | unchecked
```

DNS goes through DNS over HTTPS (Cloudflare by default; `dohResolver({ url })` or your own `resolveTxt` replaces it). `evaluatePayToProofs()` judges answers you fetched yourself, and `payToProofMessage(domain, address, issued)` builds the message a seller signs. Only the exact host counts, and the proof binds through whoever controls the domain.

#### Refuse a payee that looks like a known one

Address poisoning: an attacker sends dust from an address with the same first and last characters as one your wallet already paid, and waits for it to be copied from the history. `withPayeeLookalikeCheck(policy, knownPayees)` answers `DENY` before anything is signed when the payTo has the same first and last 4 characters as a known payee but is a different address. The reason starts with `payee.lookalike` and names the address it imitates.

```ts
import { withPayeeLookalikeCheck, findLookalikePayee } from 'nirium';

agent.initX402({
  secretKey: process.env.STELLAR_SECRET,
  policy: withPayeeLookalikeCheck(myPolicy, ['GA22MHPW...', 'GAZ3P265...']), // full addresses
});

findLookalikePayee(payTo, knownPayees);              // the address it imitates, or undefined
findLookalikePayee(payTo, knownPayees, { chars: 6 }); // match 6 characters at each end
```

It runs before your policy and reads `knownPayees` once; if your list grows, call `findLookalikePayee` inside your own `evaluate`. **It is not an allowlist:** an address that resembles no known payee goes on to your policy, and a match on only one end does not count.

### MPP Charge (experimental)

```typescript
agent.initMpp({ secretKey: 'S...', mode: 'pull' }); // 'pull' (default) or 'push'

const response = await agent.mppFetch('https://your-mpp-server.example/resource');
```

`initMpp()` builds an MPP Charge client: the server answers `402` with a challenge, the client signs a USDC transfer on Stellar, and the server verifies and settles it. The network comes from the server's challenge, so `network` in the config is accepted but unused.

**Testnet: verified. Mainnet: not tested. Still experimental, not for production.**

- **Known issue since 0.20.0, still open in this version:** this client fails with `prepared.toEnvelope(...).v1 is not a function`, because `@stellar/mpp` 0.7.1 (the latest on npm) does not support `@stellar/stellar-sdk` 17 yet. For MPP, use `nirium@0.19.8` with `@stellar/stellar-sdk@16` until a fixed `@stellar/mpp` is published; 0.19.8 paid Nirium's testnet endpoint over MPP on 23 Nov 2026 ([`4495861d…`](https://stellar.expert/explorer/testnet/tx/4495861d68c78baae41f969ead2b0d8b79cfdf34055f7f908cb8beecdfcebecb)). x402 and Audit Trail are not affected.
- On 15 October 2026 (UTC) we paid Nirium's hosted **testnet** endpoint with this client (`nirium@0.16.1`), once in `pull` and once in `push` mode. Both settled on Stellar testnet and the server returned the resource: [`b8c4ed56…`](https://stellar.expert/explorer/testnet/tx/b8c4ed568f6eb41321b97d251d7f3727c57570a226d187e3675a9df03496e3ed) (pull), [`96d43d6f…`](https://stellar.expert/explorer/testnet/tx/96d43d6f4cf38fbd3a4df2c2bb6625e650c0d0509184d86c1e42c7e6ebdf242c) (push). The `402 Verification Failed` we saw on 1 October no longer reproduces.
- We have **not tested the mainnet endpoint** (it would spend real USDC), so we cannot tell you it works there.
- In `push` mode the payment settles on-chain before the server verifies it, so a request the server rejects is **not refunded**.
- For paid endpoints in production, use x402 (`initX402()`). The `get_mpp_*` tools of the MCP server were not re-tested.

### x402Serve(): Charging Your Own API

`initX402()` above lets you *pay* for someone else's API. This is the other side: charging for yours.

```typescript
import { x402Serve } from 'nirium';

app.use('/premium', x402Serve({
  payTo: 'G...',                 // your Stellar address - where payments land
  routes: { 'GET /report': '$0.02' },
  facilitatorApiKey: '...',      // required on both networks; OpenZeppelin Channels by default
}));

// Your own route. Without it, a buyer pays and gets a 404.
app.get('/premium/report', (req, res) => res.json({ report: 'your data' }));
```

Runs on **your own server**, not Nirium's - `x402Serve()` is Express middleware you run in your own server code; Nirium doesn't operate, host, or route through anything here, is never in the payment path, and never sees your end users' requests.

**Known limitation:** by default `x402Serve()` does not protect against replay and does not rate-limit callers. It is turned on by passing `guard` (see below).

#### Getting listed in an x402 Bazaar (optional)

Add `input`, `inputSchema`, and/or `output` to a route to declare its discovery metadata ([`@x402/extensions/bazaar`](https://www.npmjs.com/package/@x402/extensions)'s `declareDiscoveryExtension()`). A facilitator that reads the Bazaar extension (for example [Rail402](https://docs.rail402.dev/bazaar/discovery) on Stellar testnet) catalogs the route the first time a payment for it settles, so agents can discover it by searching instead of needing the URL hardcoded:

```typescript
app.use('/premium', x402Serve({
  payTo: 'G...',
  routes: {
    'GET /report': {
      price: '$0.02',
      description: 'Daily sales report',
      input: { days: 7 },
      inputSchema: { properties: { days: { type: 'integer', maximum: 31 } } },
      output: { example: { rows: [{ day: '2026-12-24', orders: 42 }] } },
    },
  },
  facilitatorApiKey: '...',
}));
```

Without `input`/`inputSchema`/`output`, a route behaves exactly as before - no `extensions` key, no new required dependency (`@x402/extensions` is only ever loaded if at least one route uses them).

#### Replay and rate-limit guard (optional)

Without `guard`, `x402Serve()` verifies and settles the payment and does nothing else. It does not stop the same signed payment from being sent twice, and it does not limit how often one caller can hit a route. Pass `guard` to get both:

- **Replay guard:** each payment proof can be used once per method and route (`replayTtlMs`, 15 minutes by default). A second use gets `409 payment_replayed`. If the request does not end in a 2xx, the claim is released, so a normal retry still works. If the store is down, the replay check refuses the request (`503`) instead of letting it through.
- **Rate limit:** optional, per caller IP (`req.ip`; set Express `trust proxy` if you run behind a proxy). Past `max` requests in `windowMs` the caller gets `429 rate_limited` with a `Retry-After` header. If the store is down, rate limiting lets traffic through.

The guard needs a store with three methods (`X402GuardStore`: `claimOnce`, `release`, `slidingWindowHit`). Two options:

```typescript
import { x402Serve, createUpstashX402GuardStore, type X402GuardStore } from 'nirium';

// Option 1: Upstash (Redis over REST). Shared between several servers.
const store = createUpstashX402GuardStore({
  url: process.env.UPSTASH_REDIS_REST_URL!,
  token: process.env.UPSTASH_REDIS_REST_TOKEN!,
});

// Option 2: your own store. This one lives in memory, so it only works for a
// single process. For more than one server, back the same three methods with a shared store.
function createMemoryGuardStore(): X402GuardStore {
  const claims = new Map<string, number>();                    // key -> expires at
  const hits = new Map<string, { t: number; member: string }[]>();
  return {
    async claimOnce(key, ttlMs) {
      const now = Date.now();
      if ((claims.get(key) ?? 0) > now) return false;
      claims.set(key, now + ttlMs);
      return true;
    },
    async release(key) { claims.delete(key); },
    async slidingWindowHit(key, windowMs, member) {
      const now = Date.now();
      const list = (hits.get(key) ?? []).filter((h) => h.t > now - windowMs);
      list.push({ t: now, member });
      hits.set(key, list);
      return list.length;
    },
  };
}

app.use('/premium', x402Serve({
  payTo: 'G...',
  routes: { 'GET /report': '$0.02' },
  facilitatorApiKey: '...',
  guard: {
    store, // or createMemoryGuardStore()
    rateLimit: { max: 60, windowMs: 60_000 }, // optional
  },
}));
```

No in-memory store ships with the package, and you do not need Upstash: any store that implements the three methods works. The design comes from a real production integration by Edgadafi ([Edgadafi/remesa-liquidez](https://github.com/Edgadafi/remesa-liquidez)); see [issue #91](https://github.com/nirium-protocol/nirium/issues/91). The code here is ours. Thanks, Edgadafi.

**Usage telemetry - opt-in, off by default:** set `NIRIUM_X402SERVE_TELEMETRY=true` to send a small, non-blocking usage ping to Nirium - your `payTo` address, a SHA-256 hash of your `facilitatorApiKey` (never the key itself), network, route/request counts, and this SDK's version. It never blocks, delays, or fails a payment if the ping fails, times out, or isn't sent at all. Disabled by default since v0.14.0 - it's the only channel that would otherwise connect Nirium to how a specific integrator is using this locally-run function, and that isn't a decision this package should make for you.

**Compliance is yours.** `x402Serve()` is a general-purpose library, not a service Nirium provides to your end users. You choose what to charge for, who your `payTo` is, and which jurisdiction you operate in - you remain solely responsible for complying with the financial, tax, and consumer-protection laws that apply to your own use of it.

### Resilient WebSocket client

The hosted signal feed closed on 1 Dec 2026, so there is no Nirium stream to connect to. The client stays for servers that speak the same protocol.

`ResilientSignalClient` is a WebSocket client for `/ws/signals` that reconnects by itself with backoff, pings to detect dead connections, and drops duplicate signals. Create it with `{ url, token }`, call `connect()`, and listen with `onSignal()`, `onStatus()` and `onError()`; `close()` stops it.

### Endpoint Access Model

| Access | Endpoints |
|---|---|
| **Public** (no key) | `audit/log` and `audit/info` (receipts), `reporting/*`, `nodes`, `tickers`, `stats/global`, `loop/status`, `/health` |
| **Protected** (API key) | `market`, `loop/stop\|scan`, `subscriptions`, `webhooks` |
| **Closed** (`410`) | `execute`, `loop/start`, `signals/recent`, `skills`, `strategies`. The hosted `/ws/signals` stream closed on 1 Dec 2026 |
| **x402 Premium** | `/api/v1/premium/market` ($0.05 USDC), paid on both networks. `/premium/signals` and `/premium/execute` were closed on 1 Dec 2026 and answer `410` without charging. |
| **MPP Charge** | `/api/v1/mpp/market` (`/mpp/signals` closed on 1 Dec 2026; testnet verified with settled payments on 15 Oct 2026, mainnet untested, see [MPP Charge](#mpp-charge-experimental)) |

### x402 Metrics: Observability Wrapper

Wrap your `x402Serve` handler with `x402Metrics` to get Prometheus-format counters, histograms, and revenue tracking - no changes to your payment logic.

```typescript
import express from 'express';
import { x402Serve, x402Metrics } from 'nirium';

const app = express();

const { handler, metricsHandler } = x402Metrics(
  x402Serve({
    payTo: 'G...',
    routes: { 'GET /report': '$0.02' },
    facilitatorApiKey: 'oz_...',
  }),
);

app.use('/premium', handler);
app.get('/metrics', metricsHandler); // no payment required

app.listen(3000);
```

Scrape the endpoint with curl:

```bash
curl -s http://localhost:3000/metrics
```

Output:

```
# HELP x402_challenges_total Total 402 payment challenges issued
# TYPE x402_challenges_total counter
x402_challenges_total{route="GET /report"} 12
# HELP x402_verify_success_total Total successful payment verifications
# TYPE x402_verify_success_total counter
x402_verify_success_total{route="GET /report"} 8
# HELP x402_verify_fail_total Total failed payment verifications
# TYPE x402_verify_fail_total counter
x402_verify_fail_total{route="GET /report"} 2
# HELP x402_settle_success_total Total successful settlements
# TYPE x402_settle_success_total counter
x402_settle_success_total{route="GET /report"} 8
# HELP x402_settle_fail_total Total failed settlements
# TYPE x402_settle_fail_total counter
x402_settle_fail_total{route="GET /report"} 1
# HELP x402_infra_errors_total Total facilitator/infrastructure errors (5xx)
# TYPE x402_infra_errors_total counter
x402_infra_errors_total{route="GET /report"} 1
# HELP x402_rejections_total Total 403 rejections from protected-request hooks
# TYPE x402_rejections_total counter
x402_rejections_total{route="GET /report"} 1
# HELP x402_revenue_total Revenue collected per route and asset
# TYPE x402_revenue_total counter
x402_revenue_total{route="GET /report",asset="USDC"} 160000
# HELP x402_settlement_latency_seconds Request latency in seconds (approximate settlement time)
# TYPE x402_settlement_latency_seconds histogram
x402_settlement_latency_seconds_bucket{route="GET /report",le="0.1"} 5
x402_settlement_latency_seconds_bucket{route="GET /report",le="0.5"} 7
x402_settlement_latency_seconds_bucket{route="GET /report",le="1"} 8
x402_settlement_latency_seconds_bucket{route="GET /report",le="2.5"} 8
x402_settlement_latency_seconds_bucket{route="GET /report",le="5"} 8
x402_settlement_latency_seconds_bucket{route="GET /report",le="10"} 8
x402_settlement_latency_seconds_bucket{route="GET /report",le="+Inf"} 8
x402_settlement_latency_seconds_sum{route="GET /report"} 3.42
x402_settlement_latency_seconds_count{route="GET /report"} 8
```

No payer addresses or PII are included in metrics output - aggregates only.

## Treasury and Payouts (discontinued)

Treasury and Payouts were tested only with the team's own funds and discontinued on 30 Nov 2026. The methods are still in this package, but the node no longer builds, signs or sends anything for them (it answers `410`).

## Requirements

- Node.js >= 22.12.0. `@stellar/stellar-sdk` 17 and `@x402/stellar` 2.32 both declare `>=22.12.0`: stellar-sdk depends on `@noble/hashes` 2.x, which is ESM-only, and this package is published as CommonJS, so `require('nirium')` only works without a flag from Node 22.12.0 (on 22.11 it throws `ERR_REQUIRE_ESM`)
- Bring your own signer? With `@stellar/stellar-sdk` 17, `Keypair.sign()` returns a `Uint8Array`, and `Uint8Array.toString('base64')` does not throw: it returns a comma-separated list. Return `Buffer.from(keypair.sign(...)).toString('base64')` as `signedAuthEntry`
- TypeScript >= 5.0

## Links

- [Documentation](https://nirium.xyz/docs)
- [Build examples](https://nirium.xyz/build)
- [Verify a receipt](https://nirium.xyz/verify)
- [GitHub](https://github.com/nirium-protocol/nirium)

## License

Apache 2.0 - Nirium Protocol. You can use, change and share this code and its docs. When you share them, changed or not, keep the license and the credit in [NOTICE](https://github.com/nirium-protocol/nirium/blob/main/NOTICE).
