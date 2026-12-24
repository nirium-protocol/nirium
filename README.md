# Nirium

[![CI](https://github.com/nirium-protocol/nirium/actions/workflows/ci.yml/badge.svg)](https://github.com/nirium-protocol/nirium/actions/workflows/ci.yml)
[![Security Gate](https://github.com/nirium-protocol/nirium/actions/workflows/security-gate.yml/badge.svg)](https://github.com/nirium-protocol/nirium/actions/workflows/security-gate.yml)

Open-source verifiable receipts (Audit Trail), agentic payments (x402/MPP) and Reporting for Stellar/Soroban.

This repository contains the TypeScript and Python SDKs, the MCP server, the CLI, examples and quickstarts that let any developer:

- **Anchor tamper-evident audit trails**: SHA-256 content hash pinned to IPFS, optionally carrying an ed25519 signature that proves *which key* declared the fact, not just that it is unaltered. It doesn't prove who that key belongs to. Records are pinned with Pinata. To read them back, `nirium verify` and the `verify-audit-cid` Action try a dedicated Filebase gateway first and fall back to shared public gateways, which often answer `429` under load.
- **Get paid by AI agents**: put your own API behind an x402 pay-gate in one call with `x402Serve()`, or pay for someone else's with `initX402()`.
- **Cap what your own agent can spend**: both SDKs refuse a payment above $1 of USDC by default unless you raise the cap (TypeScript through `@x402/core`, Python since 0.12.0, which also refuses a 402 offered on another network). On top of that, an experimental pre-sign policy hook (`initX402({ policy })`, shipped in 0.16.0) asks your own ALLOW/DENY policy before any payment is signed - see [`packages/sdk/README.md#pre-sign-policy-hook-experimental`](./packages/sdk/README.md#pre-sign-policy-hook-experimental) for its real scope and what it does not cover.

Software-only and non-custodial: independent partners execute settlement, the client signs every payment, and Nirium never holds client funds.

The same receipts and pre-sign policy also run on other chains, each in its own repo: [nirium-solana](https://github.com/nirium-protocol/nirium-solana), [nirium-avalanche](https://github.com/nirium-protocol/nirium-avalanche), [nirium-base](https://github.com/nirium-protocol/nirium-base) and [nirium-arbitrum](https://github.com/nirium-protocol/nirium-arbitrum), plus [nirium-thruput](https://github.com/nirium-protocol/nirium-thruput) on Project Thruput's Futurenet. What each one has been tested with, network by network: [nirium.xyz/chains](https://nirium.xyz/chains).

**Reviewing Nirium?** [`docs/FOR-REVIEWERS.md`](docs/FOR-REVIEWERS.md) is a ten-minute path through things you can check yourself. Every piece of evidence, with its network and date, is in [`EVIDENCE.md`](EVIDENCE.md). Verify any receipt with no account at [nirium.xyz/verify](https://nirium.xyz/verify), and see live usage, each row labeled with its source, at [nirium.xyz/stats](https://nirium.xyz/stats).

> **What a receipt proves**
> A receipt proves the record has not changed since it was anchored and which key declared it. It does not prove the content is true. The time shown (`anchoredAt`) is the anchoring node's clock, not a ledger timestamp. A receipt is tamper-evident, not tamper-proof or immutable: anyone can check whether the data still matches its CID, but nothing prevents someone from changing a local copy.

Design questions and limits, including what a receipt does and doesn't prove: [`docs/DESIGN-FAQ.md`](docs/DESIGN-FAQ.md).

## How a payment works

One paid request, end to end. Every step runs on the client or an independent partner; Nirium never holds the funds. The policy step and the receipt are optional.

```mermaid
sequenceDiagram
    autonumber
    participant A as Your app, backend or AI agent<br/>(nirium SDK)
    participant P as Your policy<br/>(optional, experimental)
    participant S as Paid API<br/>(x402Serve)
    participant F as x402 facilitator<br/>(independent: OpenZeppelin)
    participant X as Stellar
    participant N as Nirium Audit Trail
    participant I as IPFS
    participant V as Anyone
    A->>S: request
    S-->>A: 402 Payment Required, price in USDC
    A->>P: allow this payment?
    P-->>A: ALLOW (DENY or WAIT: nothing is signed)
    Note over A: signs with YOUR key, capped at $1 by default
    A->>S: retry with the signed payment
    S->>F: verify and settle
    F->>X: submit, facilitator pays the network fee
    S-->>A: 200 + the data
    A->>N: anchor a receipt (optional) for what the ledger can't show: the policy decision and what the call was for, a DENY too
    N->>I: pin
    N-->>A: CID
    V->>I: fetch the CID, recompute the hash, check the signature
```

### What a receipt adds over the ledger

A Stellar payment is already public and can't be changed: anyone can check the payer, payee, asset and amount from the transaction hash. A receipt that only repeats those fields proves nothing new. Audit Trail is for what the ledger doesn't hold:

- **What a policy decided**, including payments it refused and never signed (no transaction exists for those) or held until a person approved them.
- **What a payment was for**: the resource, request or delivery it paid for.
- **Documents and events that never touch the chain**: quotes, accepted terms, approvals, proof of delivery, [an invoice paid in parts](./examples/build-partial-payments), [a refund](./examples/build-refund-receipt), [a record you keep private](./examples/build-private-receipt), [everyday cases](./examples/build-everyday-receipts) such as quotes, bookings and tickets, and [a later correction](./examples/build-correction-receipt) that keeps the original.
- **Which key declared it**, through the optional ed25519 signature. Whose key it is has to be checked [another way](./docs/DESIGN-FAQ.md#does-a-signature-prove-who-signed).

If everything you want to prove is already in the transaction, link the transaction.


## Packages

| Package | Install | Version | Description |
|---|---|---|---|
| TypeScript SDK | `npm install nirium` | [![npm](https://img.shields.io/npm/v/nirium)](https://www.npmjs.com/package/nirium) | Client for the Nirium API: x402 payments (MPP experimental), Audit Trail receipts with refusal codes, attempt ids and an optional post-quantum signature, and Reporting, plus `x402Serve()` to charge for your own API. |
| Python SDK | `pip install nirium` · `pip install 'nirium[langchain]'` | [![PyPI](https://img.shields.io/pypi/v/nirium)](https://pypi.org/project/nirium/) | Async client with the same surface, plus `NiriumX402Tool` for LangChain agents. |
| MCP server | `npx nirium-mcp` | [![npm](https://img.shields.io/npm/v/nirium-mcp)](https://www.npmjs.com/package/nirium-mcp) | Receipts, Reporting and x402 tools for Claude Desktop, Cursor, and any MCP-compatible IDE. Since 0.11.0 it can pay any x402 seller within limits you set (off by default). It loads 11 tools; the 7 treasury tools (reads and exits) are opt-in and testnet only. |
| CLI | `npm install -g nirium-cli` | [![npm](https://img.shields.io/npm/v/nirium-cli)](https://www.npmjs.com/package/nirium-cli) | Scaffold and interact with Nirium from the terminal. Includes `nirium verify` to [independently verify Audit Trail CIDs](./docs/verify-audit-cid.md). |

> The source in `packages/` matches what is published (the `overrides` in `packages/sdk` and `packages/cli` were added on 2026-10-23 for this repo's own dependency audit; npm ignores a dependency's `overrides`, so they don't change what you install). `x402Serve()` stays TypeScript-only - it's Express middleware, server-side Node, with no meaningful equivalent in an async Python client. Python also ships a LangChain `BaseTool` (`pip install nirium[langchain]`) that TypeScript doesn't have.

Signing with a social-login wallet instead of a raw keypair? See [`nirium-pollar-adapter`](https://github.com/nirium-protocol/nirium-pollar-adapter), a separate package that adapts [Pollar](https://pollar.xyz)'s embedded-wallet SDK to sign x402 payments and audit records through this SDK.

## Quickstart: pay for an API (TypeScript)

```bash
npm install nirium
```

```ts
import { Agent } from 'nirium';

const agent = new Agent({ apiKey: 'sk_inst_your_key_here', baseUrl: 'https://nirium-agent.fly.dev' });
const market = await agent.getMarket();
console.log(market);
```

> **Update, 2026-10-24 (checked against the live API that day):** this
> previously showed `getMarket()` with no `apiKey` at all. `GET /api/market`
> requires auth server-side and returns 401 without one - get a key from
> `POST /api/auth/keys` or the [`/keys` console](https://nirium.xyz/keys).

## Quickstart: charge for *your* API

The other side of the counter. Wiring x402 by hand is ~25 lines of facilitator client, per-method auth headers, per-network scheme registration and a route table whose shape you have to reverse-engineer. This is the same thing with the defaults that already run in production:

```bash
npm install nirium express @x402/express @x402/core @x402/stellar
```

```ts
import express from 'express';
import { x402Serve } from 'nirium';

const app = express();

// No `network` set, so this defaults to stellar:testnet - get a free
// testnet key from channels.openzeppelin.com/testnet/gen. A mainnet key
// returns 401 against testnet; pass network: 'stellar:pubnet' plus a
// mainnet key (channels.openzeppelin.com/gen) to charge for real.
app.use('/premium', x402Serve({
    payTo: 'G...',                      // your Stellar address
    routes: { 'GET /signals': '$0.02' },
    facilitatorApiKey: process.env.X402_FACILITATOR_API_KEY,
}));

app.listen(3000);
```

Any AI agent can now pay for your endpoint in USDC: no account, no card, no subscription, no human awake.

> **Update, 2026-10-24 (checked against the source that day):** this previously
> omitted `facilitatorApiKey`/`facilitatorUrl`, `express`/`app` itself (the
> snippet called `app.use()` with no `app` ever created), and which network
> it runs against by default (testnet). Get a key from [OpenZeppelin Channels](https://channels.openzeppelin.com),
> or point `facilitatorUrl` at your own facilitator instead.

> **Off by default:** `x402Serve()` verifies and settles the payment and does
> nothing else unless you pass `guard` (nirium 0.15.0 and later): with a store,
> a payment proof can be used only once per route, and `guard.rateLimit` adds a
> per-IP limit. See [packages/sdk/README.md](./packages/sdk/README.md#replay-and-rate-limit-guard-optional)
> and [issue #91](https://github.com/nirium-protocol/nirium/issues/91) (closed),
> where the design came from a real production deployment.

See [`docs/`](./docs) for full quickstarts, including [**"Pay for an x402 API in 5 minutes"**](./docs/quickstart-x402.md) ([🇪🇸 Español](./docs/es/quickstart-x402.md)), and [**serverless Audit Trail anchoring with `waitUntil`**](./docs/serverless-audit-waituntil.md), plus [`examples/`](./examples) for 37 current example folders, among them [Express](./examples/express-x402) and [Next.js](./examples/nextjs-x402) (TypeScript), [Go](./examples/go-x402), [Rust](./examples/rust-x402), [LangChain x402](./examples/langchain-x402-agent) (Python), [resilient WebSocket signals](./examples/ws-signals-resilient), [one-click Vercel deploy](./examples/deploy-x402-vercel), [Unity/C# game paywall](./examples/unity-game-x402-gate), [RouteDock discovery manifest](./examples/routedock-manifest), [Stellar Disbursement Platform audit bridge](./examples/sdp-audit-bridge), [audit-forensic-bridge](./examples/audit-forensic-bridge), [per-agent daily spend policy](./examples/x402-policy-daily-budget), [smart settlement of a verified delivery](./examples/build-smart-settlement), and an [Open Policy Agent policy behind the pre-sign hook](./examples/x402-policy-opa), and agent tools for [OpenAI Agents](./examples/openai-agents-x402), [Google ADK](./examples/google-adk-x402), [CrewAI](./examples/crewai-x402) and the [Vercel AI SDK](./examples/vercel-ai-sdk-x402). Python: [FastAPI x402 seller](./examples/fastapi-x402-seller). Audit Trail receipts: [agent logbook](./examples/build-agent-logbook), [model provenance](./examples/build-model-provenance), [proof of delivery](./examples/build-proof-of-delivery), [logistics checkpoints](./examples/build-logistics-checkpoints), [IoT readings](./examples/build-iot-readings), [reproducible notebook](./examples/build-reproducible-notebook), [tamper-evident announcements](./examples/build-tamper-evident-announcements), [accepted terms](./examples/build-accepted-terms) and [a correction that keeps the original](./examples/build-correction-receipt). Also [DAO grants signed 2-of-3](./examples/build-autonomous-grants) and a [Soroban oracle sold over x402](./examples/build-oracle-x402). Post-quantum: [paying from an ML-DSA-65 contract account](./examples/ml-dsa-account-x402) over x402, directly from a backend or from a web page, with a receipt signed with Ed25519 and ML-DSA-65 in the same run and a verifier that checks both on chain. For real production findings (not marketing copy), see the [**devlog**](./docs/devlog.md).

## Networks

Live on **both** Stellar networks. They are not two copies of the same thing.

### Status at a glance

Uptime of nirium.xyz and the public mainnet and testnet endpoints is checked on a schedule by GitHub Actions at [nirium-protocol.github.io/status](https://nirium-protocol.github.io/status) ([repo](https://github.com/nirium-protocol/status): the results and history are committed there in public). It measures availability, not payments or usage.

| Product | Status |
|---|---|
| x402 | Live on mainnet ([market account on Stellar Expert](https://stellar.expert/explorer/public/account/GCLBBPON256CV7ATEHM5B54BOKNC7GX53MBINJ42MHVXGDMMZ3ZWKBHP); [nirium.xyz/stats](https://nirium.xyz/stats) says which payments are our own tests) |
| Audit Trail | Live on mainnet (counts on [nirium.xyz/stats](https://nirium.xyz/stats)) |
| Reporting | Live on mainnet |
| Treasury and Payouts | Tested only with the team's own funds and discontinued on 30 Nov 2026 |
| Policy hook (pre-sign `ALLOW`/`DENY`) | Experimental (TypeScript SDK; Python SDK since 0.12.9) |
| Receipt extensions v1 (refusal codes, attempt ids, the seller's receipt) | TypeScript SDK since 0.25.0; tested on testnet with our own payments ([docs](./docs/receipt-extensions-v1.md)) |
| Post-quantum signature (ML-DSA-65, optional) | Since 0.23.0; tested on testnet and mainnet with our own receipts |
| MPP Charge | Testnet only (client: use `nirium@0.19.8` until `@stellar/mpp` supports stellar-sdk 17) |

The tables below back each row with a transaction hash or a live endpoint - this one is just the summary.

**Update, 2026-10-24 (checked against the live `/api/v1/mpp/info` on both
boxes that day):** that applies to x402, Audit Trail and Reporting, not to
**MPP Charge**. MPP is implemented and `charge.enabled: true` on both
networks, but it has only ever settled on **testnet** (pull and push, 15 Oct
2026); mainnet is unverified. Don't read "live on both networks" as covering
MPP - see `packages/sdk/README.md#mpp-charge-experimental`.

**Mainnet** (real value). The API box holds **no signing key** by design, and clients sign their own payments.

| What | Verify |
|---|---|
| First real x402 payment | [`8a2487b8…d73170`](https://stellar.expert/explorer/public/tx/8a2487b8545e02324ced5d902fa350f0f5d8c2d5d2210272506a320b36d73170) |
| API | [`nirium-agent-mainnet.fly.dev/health`](https://nirium-agent-mainnet.fly.dev/health) |

**Testnet** (no real value, and where you should build).

| Contract | ID |
|---|---|
| NiriumProtocol | [`CBKCTMTCCZQIPEESLHHEZKXYSPWNO24NEG33T2XSAAAHPISBND5CNSXX`](https://stellar.expert/explorer/testnet/contract/CBKCTMTCCZQIPEESLHHEZKXYSPWNO24NEG33T2XSAAAHPISBND5CNSXX) (deployed 25 Oct 2026, replacing `CC2TU5BD…FR5L5NR5`; no agents or strategies registered yet) |

API: [`nirium-agent.fly.dev/health`](https://nirium-agent.fly.dev/health) · node catalog: [`/api/nodes`](https://nirium-agent.fly.dev/api/nodes)

Treasury and Payouts (the NiriumVault contract and the DeFindex rebalancing path) were tested only with the team's own funds and discontinued on 30 Nov 2026. Their code is archived, not deleted, and the node no longer builds, signs or sends anything on those routes.

## External validation

Live usage, read from Horizon/npm/PyPI/GitHub: https://nirium.xyz/stats

Real bugs found in code we don't control, in other people's repos, confirmed by maintainers with no reason to agree if they weren't real.

**[x402-foundation/x402#3171](https://github.com/x402-foundation/x402/issues/3171)** - `paymentRequirementsMatchAccepted()` in `@x402/core` threw a raw internal `TypeError` instead of a protocol-level error when a payment's `accepted` field was missing or null. We filed it after hitting it live against our own production endpoint. Fixed by an external contributor, [JasonColapietro](https://github.com/JasonColapietro) - not us - in [PR #3180](https://github.com/x402-foundation/x402/pull/3180). Maintainer [phdargen](https://github.com/phdargen) approved and merged it: *"Thanks for the patch @JasonColapietro, LGTM 🚀"* - commit [`ab1a31a`](https://github.com/x402-foundation/x402/commit/ab1a31ab56ef8656908562d5c2b691772c5a85a2), 55/55 tests passing, issue closed automatically as completed.

**[OpenZeppelin/relayer-plugin-x402-facilitator#47](https://github.com/OpenZeppelin/relayer-plugin-x402-facilitator/issues/47)** - a facilitator sponsor account we rely on went silent for 205+ hours. Three independent integrators (us, [AgentLedger](https://agentpayments.fi), and a third party) converged on the same diagnosis across a month of silence on two official OpenZeppelin channels - until a direct tag to maintainers verified as active elsewhere in the org broke it open: *"Apologies for the slow response... looking into it now and will update here shortly"* ([`zeljkoX`](https://github.com/zeljkoX), 9-sep-2026). **Fixed 2026-09-11** - root cause was a stale RPC URL on the hosted pubnet facilitator instance, throwing before it ever evaluated a payload. Verified with a real settlement on our own mainnet box (clean `200`, confirmed on Horizon), then independently repeated by AgentLedger on 2026-09-12 with the same result. Closed by the maintainer 2026-09-14. ~32-day outage, ~2026-08-10 → 2026-09-11.

**Update, 2026-10-24:** at the time of this outage (Aug-Sep 2026), AgentLedger was independent of Nirium, which is what makes the corroboration above worth citing. Since then, Fer - AgentLedger's founder - also joined Nirium part-time (October 2026). Mentioned here for anyone reading this as third-party validation today.

**[stellar/stellar-mpp-sdk#69](https://github.com/stellar/stellar-mpp-sdk/pull/69)** - `@stellar/mpp`'s exported `USDC_SAC_MAINNET` (54 chars) and `XLM_SAC_MAINNET` (55 chars) both fail `StrKey.isValidEd25519PublicKey()` - invalid addresses, present in every version including 0.7.1. Filed with the exact byte counts and correct addresses; PR merged the **same day**. Our own `USDC_SAC_OVERRIDE` workaround (`middleware/mpp.ts`) stays until a release actually ships the fix.

**[Trustless-Work/agentic-escrow-research](https://github.com/Trustless-Work/agentic-escrow-research)** - 4 PRs merged (#1-#4), all 4 within a 27-minute window, 21-sep-2026: bounded-authority milestone payouts, treasury rebalancing via a destination parameter that doesn't exist, direct x402 payment without escrow with real settlement verified on mainnet, and production evidence for their agentic-tool schema. Trustless Work thanked us publicly from their own account: *"We just merged our first 4 community contributions 🙏 @vaiossx @smithserrat @Niriumstellar."* Five more research notes were merged between 2 and 5 Nov 2026 (#9-#13, in the table below).

**[stellar/js-stellar-sdk#1655](https://github.com/stellar/js-stellar-sdk/issues/1655)** (and the related [#1681](https://github.com/stellar/js-stellar-sdk/issues/1681), [#1683](https://github.com/stellar/js-stellar-sdk/issues/1683), [#1700](https://github.com/stellar/js-stellar-sdk/issues/1700)) - real bugs and gaps in the SDK's delegate-signing path (`needsNonInvokerSigningBy()`/`signAuthEntries()`/`authorizeEntry()` weren't walking CAP-71 delegate trees correctly, or verifying signers other than the root node). #1655 fixed by the maintainer's [PR #1747](https://github.com/stellar/js-stellar-sdk/pull/1747); #1683 fixed by [PR #1742](https://github.com/stellar/js-stellar-sdk/pull/1742); #1681 fixed by two separate PRs, [#1743](https://github.com/stellar/js-stellar-sdk/pull/1743) and [#1744](https://github.com/stellar/js-stellar-sdk/pull/1744), closed by us once both merged. #1700 was closed after a docs-only PR, [#1745](https://github.com/stellar/js-stellar-sdk/pull/1745), documented the reported gap as a known limitation rather than changing behavior - real acknowledgment, not a code fix. The maintainer kept building on this thread in a follow-up feature request of their own ([#1759](https://github.com/stellar/js-stellar-sdk/issues/1759)). A fifth report from the same round, [#1699](https://github.com/stellar/js-stellar-sdk/issues/1699), we withdrew ourselves after our own fix attempt against the full test suite showed the behavior was intentional, not a bug - closed `not_planned`, never fixed, reported honestly rather than folded into the count above.

**Update, 2026-09-28 (checked against the GitHub API that day):** an earlier version of this entry, published the same day, said all five issues including #1699 were "confirmed and fixed by the maintainer in PR #1747 and PR #1742." That was wrong on two counts, caught the same day by re-checking each issue's closing event individually instead of trusting the grouped claim: #1699 was withdrawn as `not_planned`, never fixed; and #1681/#1700 were never closed by those two PRs - #1681 by #1743 + #1744 (closed manually by us), #1700 by a docs-only PR (#1745) that documents a known limitation instead of changing behavior. Corrected above.

**[Trustless-Work/trustlesswork-sdk-react#6](https://github.com/Trustless-Work/trustlesswork-sdk-react/issues/6)** - `trustline.address` ambiguity (SAC contract id vs. classic issuer) in their Multi-Release docs. Closed 28-sep-2026, 30 minutes after their ["Feature/version 2" PR](https://github.com/Trustless-Work/trustlesswork-sdk-react/pull/7) merged.

### Merged pull requests in other teams' repos

Checked against the GitHub API on 24 Dec 2026. Each one was merged by that repo's own maintainers (four by Stellar's triage bot). Later merges, on every network, are counted on [nirium.xyz/stats](https://nirium.xyz/stats).

| Pull request | What it does | Author | Merged by |
|---|---|---|---|
| [stellar/stellar-dev-skill#96](https://github.com/stellar/stellar-dev-skill/pull/96) | Add Nirium to the community skills | Eras256 | kaankacar, 15 Aug 2026 |
| [stellar/stellar-dev-skill#97](https://github.com/stellar/stellar-dev-skill/pull/97) | Production patterns for x402 + MPP in the agentic-payments skill | Eras256 | kaankacar, 5 Sep 2026 |
| [stellar/stellar-dev-skill#150](https://github.com/stellar/stellar-dev-skill/pull/150) | Correct the MPP production claim | Eras256 | Stellar triage bot, 15 Oct 2026 |
| [stellar/stellar-mpp-sdk#69](https://github.com/stellar/stellar-mpp-sdk/pull/69) | Fix the two invalid mainnet SAC constants | Eras256 | jeesunikim, 9 Sep 2026 |
| [pollar-xyz/pollar-apps#30](https://github.com/pollar-xyz/pollar-apps/pull/30) | Nirium x402 adapter demo | Eras256 | aleregex, 31 Aug 2026 |
| [Trustless-Work/agentic-escrow-research#1](https://github.com/Trustless-Work/agentic-escrow-research/pull/1) | Bounded-authority milestone payouts + x402 | Eras256 | techrebelgit, 21 Sep 2026 |
| [Trustless-Work/agentic-escrow-research#2](https://github.com/Trustless-Work/agentic-escrow-research/pull/2) | Authority by missing parameter (treasury rebalancing) | Eras256 | techrebelgit, 21 Sep 2026 |
| [Trustless-Work/agentic-escrow-research#3](https://github.com/Trustless-Work/agentic-escrow-research/pull/3) | Direct x402 payment without escrow | M0nsxx | techrebelgit, 21 Sep 2026 |
| [Trustless-Work/agentic-escrow-research#4](https://github.com/Trustless-Work/agentic-escrow-research/pull/4) | Production evidence for the agent-facing tool schema | Eras256 | techrebelgit, 21 Sep 2026 |
| [Trustless-Work/agentic-escrow-research#9](https://github.com/Trustless-Work/agentic-escrow-research/pull/9) | Fail-closed payment and delivery gates | Eras256 | techrebelgit, 2 Nov 2026 |
| [Trustless-Work/agentic-escrow-research#10](https://github.com/Trustless-Work/agentic-escrow-research/pull/10) | Evidence-gated milestone release (testnet pilot) | Eras256 | techrebelgit, 4 Nov 2026 |
| [Trustless-Work/agentic-escrow-research#11](https://github.com/Trustless-Work/agentic-escrow-research/pull/11) | "Enabled" is not activity (signer liveness) | Eras256 | techrebelgit, 4 Nov 2026 |
| [Trustless-Work/agentic-escrow-research#12](https://github.com/Trustless-Work/agentic-escrow-research/pull/12) | Pre-sign policy hook decision states | M0nsxx | techrebelgit, 5 Nov 2026 |
| [Trustless-Work/agentic-escrow-research#13](https://github.com/Trustless-Work/agentic-escrow-research/pull/13) | x402 and MPP Charge on one endpoint | M0nsxx | techrebelgit, 5 Nov 2026 |
| [SorobanAgents/agentrail#68](https://github.com/SorobanAgents/agentrail/pull/68) | Optional public receipts for spends and proof-of-task | Eras256 | sparkysolutions10-pixel, 17 Nov 2026 |
| [SorobanAgents/agentrail#70](https://github.com/SorobanAgents/agentrail/pull/70) | Opt-in `--receipt` flag for the sandbox demo | Eras256 | sparkysolutions10-pixel, 18 Nov 2026 |
| [stellar/stellar-dev-skill#191](https://github.com/stellar/stellar-dev-skill/pull/191) | Point the Nirium card at the renamed repo | Eras256 | Stellar triage bot, 19 Nov 2026 |
| [pollar-xyz/pollar-apps#37](https://github.com/pollar-xyz/pollar-apps/pull/37) | USDC balance, receipt links and error guidance in the Nirium adapter demo | Eras256 | OscarGauss, 28 Nov 2026 |
| [Edgadafi/remesa-liquidez#50](https://github.com/Edgadafi/remesa-liquidez/pull/50) | A receipt for each step of a remittance: verification, cash-out and dispute | Eras256 | Edgadafi, 3 Dec 2026 |
| [safetrustcr/dApp-SafeTrust#622](https://github.com/safetrustcr/dApp-SafeTrust/pull/622) | Optional reason and evidence on escrow disputes and resolutions; does not depend on Nirium | Eras256 | sotoJ24, 4 Dec 2026 |
| [Shamba-Records-Limited/microvault#261](https://github.com/Shamba-Records-Limited/microvault/pull/261) | Signed records of the loan terms a borrower accepted, off by default | Eras256 | mugane-dj, 12 Dec 2026 |
| [SorobanAgents/agentrail#123](https://github.com/SorobanAgents/agentrail/pull/123) | Receipts on by default for pipeline spend settlement | Eras256 | sparkysolutions10-pixel, 16 Dec 2026 |
| [stellar/stellar-dev-skill#216](https://github.com/stellar/stellar-dev-skill/pull/216) | Add the Nirium receipt skills to the community skills catalog | Eras256 | Stellar triage bot, 22 Dec 2026 |
| [stellar/stellar-dev-skill#217](https://github.com/stellar/stellar-dev-skill/pull/217) | Correct the Nirium Agentic Payments description | Eras256 | Stellar triage bot, 22 Dec 2026 |

Also merged in x402's own core, by the same author. These are protocol-level fixes, not changes to Nirium's code:

| Pull request | What it does | Author | Merged by |
|---|---|---|---|
| [x402-foundation/x402#3138](https://github.com/x402-foundation/x402/pull/3138) | Bazaar: raw resource URL as canonical for opaque-origin schemes | Eras256 | CarsonRoscoe, 26 Oct 2026 |
| [x402-foundation/x402#3215](https://github.com/x402-foundation/x402/pull/3215) | Core: one wildcard pattern per namespace | Eras256 | CarsonRoscoe, 26 Oct 2026 |
| [x402-foundation/x402#3338](https://github.com/x402-foundation/x402/pull/3338) | Core: enforce the settlement override ceiling | Eras256 | CarsonRoscoe, 22 Oct 2026 |
| [x402-foundation/x402#3339](https://github.com/x402-foundation/x402/pull/3339) | Stellar docs: areFeesSponsored limitation | Eras256 | CarsonRoscoe, 22 Oct 2026 |

Full history, including findings still open, in the [devlog](./docs/devlog.md).

## Funding

Nirium received Stellar Community Fund Instaward funding (two awards) via a regional Stellar Ambassador chapter, with full KYC complete (Airtable + Persona + W-8BEN). Instaward is SCF's early-stage program for prototyping and local validation, up to $15,000 per project. More info: [communityfund.stellar.org](https://communityfund.stellar.org). This isn't independently verifiable by API the way the findings above are - it's the program's own award record, not a third-party confirmation.

## Contributing

Contributions welcome: examples, framework adapters, language bindings, docs and tests. This repo ran a GrantFox bounty campaign with Trustless Work through early September 2026 - that campaign is now closed, so there are currently **no open, assigned-on-request issues** from that program. Separately, a no-cash contribution sprint, **[Niriumtober](https://nirium.xyz/build/niriumtober)**, ran from Oct 22 to Nov 2, 2026. It has ended and its issues are closed. Since 18 Nov 2026 we publish issues on [Stellar Wave](https://www.drips.network/wave) (Drips), labeled [`Stellar Wave`](https://github.com/nirium-protocol/nirium/issues?q=label%3A%22Stellar+Wave%22). Wave 11 closed on 25 Nov 2026 and Wave 12 on 23 Dec 2026; the issues left open can be applied for again in a later Wave. Apply on Drips, and see [CONTRIBUTING.md](./CONTRIBUTING.md#stellar-wave-issues-drips) for how assignment and evidence work. Other open issues are on the [issues page](../../issues).

Outside of any campaign, PRs are still welcome - examples, framework adapters, bindings, docs, tests - just note in the PR that it isn't tied to a bounty.

## Security

Report vulnerabilities privately; see [SECURITY.md](./SECURITY.md).

Dependency advisories are watched by Dependabot and the [Security Gate](./.github/workflows/security-gate.yml) workflow on every pull request.

## Disclaimer

Experimental software. Not financial advice, not an investment product, and no guarantee of yield, dividends or appreciation. Smart contracts carry risk even when audited. XLM and Stellar assets are volatile.

## License

Apache-2.0: see [LICENSE](./LICENSE).
