# Devlog

What broke while running Nirium, how we found it and where it stands, including the claims we got wrong. Entries stay as they were written; when something changed later, a dated update says so.

| Date | Entry |
|---|---|
| 21 Dec 2026 | [Our contract rebuilds byte for byte, and still can't carry the "verified" mark](#2026-12-21-our-contract-rebuilds-byte-for-byte-and-still-cant-carry-the-verified-mark) |
| 7 Dec 2026 | [An outside review found receipts that could be read two ways](#2026-12-07-an-outside-review-found-receipts-that-could-be-read-two-ways) |
| 29 Nov 2026 | [An upgrade broke our MPP client](#2026-11-29-an-upgrade-broke-our-mpp-client) |
| 25 Nov 2026 | [What a full read of our own pages turned up](#2026-11-25-what-a-full-read-of-our-own-pages-turned-up) |
| 21 Nov 2026 | [Our Reporting count included refused payments](#2026-11-21-our-reporting-count-included-refused-payments) |
| 20 Nov 2026 | [An outside reviewer found a receipt our CLI accepted and our Action rejected](#2026-11-20-an-outside-reviewer-found-a-receipt-our-cli-accepted-and-our-action-rejected) |
| 19 Nov 2026 | [We called receipts "immutable". They are tamper-evident](#2026-11-19-we-called-receipts-immutable-they-are-tamper-evident) |
| 17 Nov 2026 | [A receipt over on-chain fields proves nothing new](#2026-11-17-a-receipt-over-on-chain-fields-proves-nothing-new) |
| 17 Nov 2026 | [`anchorAuditRecord()` never returned its own hash](#2026-11-17-anchorauditrecord-never-returned-its-own-hash) |
| 26 Oct 2026 | [Four more fixes merged into x402](#2026-10-26-four-more-fixes-merged-into-x402) |
| 15 Oct 2026 | [We said MPP was billing in production. It wasn't](#2026-10-15-we-said-mpp-was-billing-in-production-it-wasnt) |
| 11 Sep 2026 | [A month-long mainnet outage traced to a stale RPC URL](#2026-09-11-relayer-plugin-x402-facilitator47-resolved---a-month-long-mainnet-outage-traced-to-a-stale-rpc-url) |
| 10 Sep 2026 | [Two mainnet constants that were never valid addresses](#2026-09-10-a-real-fix-mainnet-only-merged-the-same-day-it-was-filed) |
| 9 Sep 2026 | [A closed bug, and a month-long silence finally broken](#2026-09-09-a-closed-bug-and-a-month-long-silence-finally-broken) |
| 20 Aug 2026 | [Independent corroboration of the facilitator outage](#2026-08-20-independent-corroboration-on-oz47-and-the-cors-fix-confirmed-closed) |
| 20 Aug 2026 | [A real fix to someone else's code, and knowing when not to write one](#2026-08-20-a-real-fix-to-someone-elses-code-and-knowing-when-not-to-write-one) |
| 19 Aug 2026 | [A CORS bug, and an open question to OpenZeppelin](#2026-08-19-a-cors-bug-an-ecosystem-corroboration-and-an-open-question-to-openzeppelin) |
| 15 Aug 2026 | [Nirium added to Stellar's skills catalog](#2026-08-15-nirium-added-to-stellars-official-developer-skills-catalog) |
| 15 Aug 2026 | [Three more upstream findings from running x402 and MPP](#2026-08-15-three-more-upstream-findings-from-running-x402-and-mpp-in-production) |
| 13 Aug 2026 | [A rejected x402 payment settled anyway](#2026-08-13-a-rejected-x402-payment-settled-anyway-upstream-facilitator) |

What each upstream report turned into, in one table: [upstream contributions](upstream-contributions.md).

## 2026-08-13: A rejected x402 payment settled anyway (upstream facilitator)

**What we found.** On 5 August 2026, our mainnet x402 endpoint returned HTTP 402 with an empty body to a payment retry, meaning we told the caller their payment was rejected. About 30 seconds later, that same payment settled on-chain anyway, from a different account in the facilitator's relayer pool than the one that settled the caller's second, separate attempt. Net effect: the caller was charged for a request we had already told them failed, and received nothing for that charge.

**How we diagnosed it.** The report came from a third-party integrator, AgentLedger (agentpayments.fi), testing our x402 endpoint from a real client. When we investigated, they independently tested our endpoint alongside two unrelated x402 sellers on Stellar pubnet and found the same failure signature across all three: 402 with an empty `payment-required` challenge and zero settlement. Reproducible with a plain curl request against a rejected or missing payment, no signed transaction required. That cross-vendor consistency is what pointed at the facilitator layer (we use `@x402/express`'s `paymentMiddlewareFromConfig` against OpenZeppelin Channels, and never call verify or settle ourselves) rather than at any single integration, including ours.

We filed the issue against the upstream SDK:
https://github.com/x402-foundation/x402/issues/3148

**Update, 14 August 2026: we had the header wrong.** Our original report included "no `payment-error` header despite it being advertised in `access-control-expose-headers`" as part of the evidence. A community reviewer, [whawk46](https://github.com/whawk46), traced the SDK source across TypeScript, Python, and Go and found that `payment-error` is not a header any x402 SDK emits at all; it's the internal `result.type` process discriminator. We verified that independently in the installed `@x402/express@2.17.0` dist rather than take it on faith, confirmed it, and fixed our own CORS `exposedHeaders` list, which had hardcoded `payment-error`/`payment-verified` as if they were real header names. Credited in the issue thread. The header confusion is resolved; the underlying race (rejected payment settling anyway) is real and stays open, unrelated to the header.

**Where it stands today.** We cannot fix a race condition inside a facilitator we do not operate. What we built instead is `GET /api/reporting/reconcile`, which compares on-chain settlements to the treasury against payment receipts our own route handlers logged. Read honestly: it currently reports `matchable: false` for most of its history, because our receipts did not record the settlement transaction hash until we built this endpoint, so most existing receipts cannot be matched to a specific on-chain payment one to one. It compares totals in the meantime and will match individually going forward as receipts carry the hash. That gap is not fixed yet. It is the next thing to close.

**Update, 17 November 2026: still open.** The endpoint now reports 37 on-chain payments and 39 logged receipts, so even the totals don't agree. One of the 37 is a Trustless Work escrow release, not an x402 payment; we haven't traced the rest of the difference yet. Matching one to one still needs the settlement hash recorded on the paid path.

**Update, 25 December 2026: the mainnet totals agree.** The endpoint reports 44 on-chain payments and 43 receipts, and the extra one is that escrow release. The difference we couldn't trace came from counting refused attempts as payments, fixed on 21 November (see that entry). Matching one to one still needs the settlement hash.

## 2026-08-15: Three more upstream findings from running x402 and MPP in production

**Production patterns proposed back to the Stellar agentic-payments skill.** Kaan Kaçar had closed an earlier PR of ours against the same skill ([stellar/stellar-dev-skill#14](https://github.com/stellar/stellar-dev-skill/pull/14)) because the files it targeted had been restructured out from under it, and invited a fresh, smaller PR against whichever of those patterns were still missing. Re-verified each one against what's actually running in production rather than copy the old diff, and opened [stellar/stellar-dev-skill#97](https://github.com/stellar/stellar-dev-skill/pull/97) with four: multi-route pricing, recipient resolution that fails open instead of crashing, an optional dual-intent server, and a discovery endpoint. Open, awaiting review.

**Update: merged on 5 September 2026.** [stellar/stellar-dev-skill#97](https://github.com/stellar/stellar-dev-skill/pull/97). One of its claims turned out to be wrong a month later; see the 15 October entry.

**`@x402/core` leaks a raw internal error on a malformed payment payload.** `paymentRequirementsMatchAccepted()`, called from every `@x402/express` resource server on every incoming payment, destructures the client-supplied `accepted` field without checking it exists first. Send a payload that omits `accepted` (or sets it to `null`) and the 402 comes back with a raw V8 `TypeError` in the `error` field instead of a protocol-level reason. Confirmed live against our own production endpoint, and confirmed still present in the latest published release. Filed: [x402-foundation/x402#3171](https://github.com/x402-foundation/x402/issues/3171).

**Update, 17 August 2026: fixed, by someone else.** [JasonColapietro](https://github.com/JasonColapietro), unaffiliated with this team, opened [PR #3180](https://github.com/x402-foundation/x402/pull/3180) treating a missing/null `accepted` as no match instead of letting it throw, with end-to-end regression coverage for it. Maintainer [phdargen](https://github.com/phdargen) reviewed and approved it - *"Thanks for the patch @JasonColapietro, LGTM 🚀"* - before merging at commit [`ab1a31a`](https://github.com/x402-foundation/x402/commit/ab1a31ab56ef8656908562d5c2b691772c5a85a2), 55/55 tests passing. GitHub closed the issue automatically two seconds later. Closed, fixed upstream.

**OpenZeppelin's `fee-abstraction` module: an expiration check that checks the wrong thing.** Read closely because it's the module backing our facilitator's fee-sponsor mechanism. In `Lazy` approval mode, when an existing token allowance is already large enough, the crate validates that the caller's newly passed `expiration_ledger` parameter is in the future, but that value is never actually applied to the real, on-chain allowance, which keeps whatever expiration a prior `approve()` call set. The crate's own test suite demonstrates the resulting false rejection: a fee collection against a genuinely still-valid allowance panics anyway, purely because of the unrelated parameter. Filed: [OpenZeppelin/stellar-contracts#840](https://github.com/OpenZeppelin/stellar-contracts/issues/840). Open, awaiting response.

**Update, 7 September 2026: closed. We had misread it.** The maintainer explained that `expiration_ledger` limits how long the signed call itself is valid, not the allowance, so refusing an expired one is the expected result.

## 2026-08-15: Nirium added to Stellar's official developer skills catalog

Nirium is listed in Stellar's official developer skills catalog (skills.stellar.org), reviewed and merged by SDF DevRel: [stellar/stellar-dev-skill#96](https://github.com/stellar/stellar-dev-skill/pull/96). Skill source: [`skills/nirium-agentic-payments/SKILL.md`](../skills/nirium-agentic-payments/SKILL.md).

## 2026-08-19: A CORS bug, an ecosystem corroboration, and an open question to OpenZeppelin

**A real CORS bug, found by external QA, fixed same day.** External QA testing our x402 endpoint reported that any Origin outside our allowlist returned `500` - including on preflight `OPTIONS`, which killed the paid request before the browser ever attempted it. Reproduced live before touching anything: `/health` returned `200` for a disallowed Origin, the payment route returned `500`. Traced the difference to routing, not to the payment route being special: `/health` is answered by our MASTER proxy before the request reaches the Express app; the payment route sits behind our CORS middleware, whose `origin` callback called `callback(new Error(...))` on rejection. The installed `cors@2.8.6` propagates that as an uncaught error via `next(err)` for *any* route behind it, preflight or not, and with no dedicated error handler it falls through to Express's generic `500`. Fixed to `callback(null, false)` - the package then omits CORS headers without throwing, letting the real request continue normally (the browser correctly blocks reading the response) and the preflight respond cleanly instead of crashing. Re-verified live on both our testnet and mainnet boxes after deploying: disallowed Origin now returns `200`/`501` (route-appropriate, not a crash) on preflight and the real route's own status on the actual request; an allowed Origin still gets a clean `204` with full CORS headers, unchanged.

**Corroborated the reasoning-code DX gap on #3148 with a real case.** [x402-foundation/x402#3148](https://github.com/x402-foundation/x402/issues/3148) - the same finding this devlog covers in the 13 August entry - had settled into a residual ask: rejection reasons live only inside a base64-encoded `PAYMENT-REQUIRED` field, so curl-level triage requires decoding first. We hit exactly that ourselves while diagnosing the CORS bug above and a separate facilitator-sponsor outage the same week, and added a real case: during the sponsor outage, the envelope came back as a **literal empty `{}`** - a fourth distinguishable failure mode (facilitator itself down, not the payment) beyond what was already documented. [Comment](https://github.com/x402-foundation/x402/issues/3148#issuecomment-5345384386).

**Filed a question to OpenZeppelin, not a fix - status: open, no response yet.** Our facilitator sponsor account (`GA5SXMFJ...`) went silent for 205+ hours; a different account (`GD6ZLGJJ...`) appeared active on pubnet 3 days later with a matching activity pattern, but we have no way to confirm ownership from the outside. Filed [OpenZeppelin/relayer-plugin-x402-facilitator#47](https://github.com/OpenZeppelin/relayer-plugin-x402-facilitator/issues/47) as an open question, not a claim: if the new account is theirs, it's a config fix on our side (we're pointed at a retired account); if it's not, the outage is broader than just us. **Open, awaiting OpenZeppelin's response.**

**Update: fixed on 11 September 2026** (see that entry).

## 2026-08-20: A real fix to someone else's code, and knowing when not to write one

**Confirmed root cause independently before touching either issue - same discipline as the original reports, applied backward.** Before writing a fix for #3148 or #840, re-verified both from scratch against live sources instead of trusting our own prior write-ups. That split them into two different situations.

**#3148: there was no code bug left to fix.** Re-read the full thread live. We had already retracted the original finding on 14 August - the repro was broken, not the SDK, and the mechanism to distinguish a rejected payment from an unpaid one already exists (it's just base64-encoded inside `PAYMENT-REQUIRED`). What's actually open is a DX request for a stable reason-code vocabulary, which is a protocol design decision for the x402-foundation maintainers, not something we can code and PR unilaterally. Posted a concrete starting proposal instead of another PR - a five-value enum, with the two design constraints the original reviewer already raised (stable codes, not raw internals; organized around retry semantics, not exhaustiveness) - explicit that a PR only gets written if there's rough agreement on the shape. [Comment](https://github.com/x402-foundation/x402/issues/3148#issuecomment-5358178949). Open, no PR intended yet.

**#840: root cause confirmed twice, independently, before writing the fix.** First ran the crate's own cited test against `main` at the exact commit the issue names (`fbfde38`) - it panics with `Error(Contract, #5006)`, and the diagnostic log shows the real allowance was `100`, genuinely sufficient and non-expired, at the moment of the false rejection. Then wrote two new, isolated tests - not just re-running theirs - to check both directions the issue describes separately: a real allowance valid for 99 more ledgers still gets rejected on an unrelated parameter, and an arbitrary expiration value nowhere near the real allowance's actual expiration gets accepted just as readily. Both held up against real, compiled, run code. Only then wrote the fix: [OpenZeppelin/stellar-contracts#844](https://github.com/OpenZeppelin/stellar-contracts/pull/844), implementing option (a) from the issue's own suggested directions (drop the check - the SAC's own `transfer_from` expiry enforcement already covers the real allowance) over option (b) (real tightening via a conditional `approve()`), with the fork documented explicitly in the PR description in case the maintainers want the other one instead. 22/22 tests passing, `cargo clippy -D warnings` clean, `cargo +nightly fmt --check` clean. Open, awaiting review.

**Update, 7 September 2026: closed without merging.** The behavior was intended, as the update in the 15 August entry says.

Both outcomes came from the same rule: confirm root cause with real, run evidence first, and let what you find decide whether there's a fix to write at all.

## 2026-08-20: Independent corroboration on OZ#47, and the CORS fix confirmed closed

**Independent corroboration of the facilitator sponsor outage - not from us this time.** [A comment on our own OZ#47 issue](https://github.com/OpenZeppelin/relayer-plugin-x402-facilitator/issues/47#issuecomment-5352042909) - another x402 buyer on pubnet, credited here only by link, matching how it framed itself. Verified live before quoting: four of their mainnet settlements on 5-6 August had fees paid by the exact sponsor account we flagged (`GA5SXMFJ...`), each `fee_account` checked against Horizon - the account wasn't just active, it was sponsoring settled payments for a second, unrelated buyer on this same path. Two more facts stated as independently verifiable, not asked to be trusted: their own daily canary against a *different* pubnet seller (different facilitator) has settled first-attempt every day since 18 August - scoping the problem to this sponsor/config, not to pubnet or the `exact` scheme generally - and a second sponsor account has been active since 13 August, three days after the flagged one went quiet, the same three-day gap we'd already noted. Silence duration as of the comment: 234 hours. Closed with a concrete ask: document which sponsor account is current, to save the next integrator the same detour. **Still open, still awaiting OpenZeppelin's own response** - this is corroboration, not resolution.

**The CORS fix (13 August entry) holds** - confirmed independently, on both mainnet and testnet, by the same third party.

**The #3148 vocabulary proposal now has five real scenarios behind it, not two.** [Follow-up comment](https://github.com/x402-foundation/x402/issues/3148#issuecomment-5358378643), grounding the enum shape proposed the day before in measurements from another integrator running x402 against multiple pubnet sellers in production - credited without a name, no public link exists for the raw data. Three of the five we'd already confirmed ourselves (`No matching payment requirements`, `invalid_exact_stellar_payload_malformed`, the empty-`{}` facilitator-down case); two are new. The new ones matter more than the old ones: an undecodable payment header lands in the same branch as no payment at all, which is the mechanism behind why our original #3148 repro proved nothing - and, sharper, a JSON payload missing `x402Version` hits an uncaught `throw` in `findMatchingRequirements`, so **whether a caller catches it decides whether the client sees a 402 with a reason or a bare 500** - two different pubnet sellers on the same protocol version producing two different HTTP status codes for identical malformed input. That's not a documentation gap, it's proof the DX ask isn't hypothetical.

**#97 and #103, status update.** [stellar/stellar-dev-skill#97](https://github.com/stellar/stellar-dev-skill/pull/97) (the 15 August entry above) had picked up a real merge conflict against `upstream/main`, which had independently restructured the same file this PR touches. Resolved by rebase, keeping both sides' additions rather than picking one - `gh pr view` now reports `mergeStateStatus: CLEAN`. [#103](https://github.com/stellar/stellar-dev-skill/pull/103), a separate small fix (27 of 28 `ECOSYSTEM_CARDS` entries pointed at a GitHub blob HTML page instead of raw content, so `llms.txt` was shipping a rendered-HTML URL to any agent that fetched it), is also open and mergeable, no dependency on #97. Both flagged to the reviewer in one comment. Awaiting a maintainer review on all three PRs in this entry - nothing left on our side.

**Update: #103 was merged on 28 August 2026 and #97 on 5 September 2026.**

## 2026-09-09: A closed bug, and a month-long silence finally broken

**`x402#3169`, closed by the maintainer.** The double percent-encoding bypass in `isValidRouteTemplate()` we filed 15 August (`/foo/%252e%252e%252fsecret` surviving one decode, then revealing itself as `/foo/../secret` on the second) was fixed upstream and the issue closed as completed by [phdargen](https://github.com/x402-foundation/x402), via [PR #3213](https://github.com/x402-foundation/x402/pull/3213). A second PR, [#3422](https://github.com/x402-foundation/x402/pull/3422), attempted the same fix independently but never merged - closed as a duplicate, and not ours either way. Nothing left on our side.

**`relayer-plugin-x402-facilitator#47`, a response after a month.** Our mainnet x402 facilitator sponsor account (`GA5SXMFJ...`) went silent in early August; by early September it was three independent integrators (us, AgentPayments.fi, NovaCorpAI) converging on the same finding across two official OpenZeppelin channels (this issue and their support forum, filed 13 August, still unpublished in moderation weeks later) with zero response from either. Verified the repo's real commit history before escalating further: no human commit since March 2026, so the silence read as nobody-watching, not deliberate. Tagged the two maintainers who were actually active elsewhere in the OpenZeppelin org that week - `collins-w` (pushing to the Channels infra repo) and `zeljkoX` (active on a sibling repo) - by name, directly, having verified their activity via the GitHub API first rather than guessing. `zeljkoX` replied within a day: *"Apologies for the slow response and thanks for the direct tag. Thanks for the detailed report, looking into it now and will update here shortly."* The account is still dead as of this entry - a response is engagement, not a fix - but the month of silence is over. Direct, verified tags to maintainers who are demonstrably active elsewhere beat a thread or a forum post that nobody happens to be watching.

## 2026-09-10: A real fix, mainnet-only, merged the same day it was filed

**Two Stellar mainnet SAC constants that were never valid addresses.** While wiring MPP's mainnet USDC handling, `@stellar/mpp`'s exported `USDC_SAC_MAINNET` (54 characters) and `XLM_SAC_MAINNET` (55 characters, not a truncation of the real 56-character address) both failed `StrKey.isValidEd25519PublicKey()` - testnet-only bug, so it had been shipping unnoticed in every version including the then-latest 0.7.1. We'd already worked around it on our side with a manual override (`USDC_SAC_OVERRIDE` in `middleware/mpp.ts`) rather than trust the package's own constant. Filed [stellar/stellar-mpp-sdk#68](https://github.com/stellar/stellar-mpp-sdk/issues/68) with the exact byte counts and the correct addresses, then opened [PR #69](https://github.com/stellar/stellar-mpp-sdk/pull/69) fixing both. Merged the same day. The workaround stays in our own code until a release actually ships the fix - a merge is not a release - but the upstream constant itself is no longer wrong.

## 2026-09-11: `relayer-plugin-x402-facilitator#47` resolved - a month-long mainnet outage traced to a stale RPC URL

**Root cause posted by the maintainer, verified same-day with a real settlement.** `zeljkoX` replied on #47 with the actual bug: the hosted pubnet facilitator instance was pointed at an outdated RPC URL, so `verify()` threw before it ever evaluated the payload - the same failure shape we'd diagnosed by elimination weeks earlier (we'd guessed "no pubnet RPC configured"; the real bug was "a stale one configured"). Retested immediately, no mocks: real `@x402/stellar@2.17.0` client, our own mainnet box, `GET /api/v1/premium/market` ($0.05). Clean `402` → sign → `200` on the first try. Confirmed independently on Horizon, not just trusted from the 200: `successful: true`, and - worth stating plainly, since we'd posted it backwards once already and corrected it in the same thread - the fee-bump's `fee_account` (who actually paid) was the exact sponsor address named in the issue's own title, alive again, not a replacement. It had never been retired; it had been broken by the stale-RPC bug the whole time.

**A second, independent integrator repeated the exact test the next day.** [AgentLedger](https://agentpayments.fi) - one of the three integrators who'd converged on this finding back in early September - posted their own real settlement against the hosted facilitator on 2026-09-12, unmodified client, same code path that had been failing since 10 August. Same result: clean `200`, real content, tx confirmed on Horizon. Two independent teams, two independent settlements, one root cause. `zeljkoX` closed the issue 2026-09-14.

**Net outage window: ~32 days, 2026-08-10 to 2026-09-11.** The logging hook we shipped mid-outage (server-side `onAfterVerify`/`onVerifyFailure`, so a facilitator rejection lands in our own logs instead of only being visible from outside) stays in place - it was never a workaround for this specific bug, it's permanent visibility into a dependency we don't control, useful for catching the next one without needing an external report to notice first.

## 2026-10-15: We said MPP was billing in production. It wasn't.

**What we found.** On 1 October we read our mainnet billing account directly instead of trusting our own status text. It held 37 credits, all x402, not a single MPP payment. Our README, our site and the production-patterns section we had contributed to Stellar's dev skill all said MPP Charge was live and billing real USDC. The endpoint did answer with a valid 402 challenge, and we had taken that as proof. It isn't: a challenge shows the server asks for payment, not that a payment can be collected.

**What we did.** Corrected it in public instead of quietly: [stellar/stellar-dev-skill#150](https://github.com/stellar/stellar-dev-skill/pull/150), merged on 15 October, rewrote the claim in the skill, and our README now says MPP Charge is verified on testnet and untested on mainnet. Since then we only call a payment endpoint live with the hash of a recent settled payment or a query to the receiving account on the ledger.

## 2026-10-26: Four more fixes merged into x402

All four reviewed and merged by the x402 maintainers:

- [x402#3338](https://github.com/x402-foundation/x402/pull/3338) (22 Oct): a settle-time amount override was not checked against `PaymentRequirements.amount`, the amount the client agreed to. The ceiling is now enforced.
- [x402#3339](https://github.com/x402-foundation/x402/pull/3339) (22 Oct): the Stellar constructor now documents, where it is configured, that `areFeesSponsored: false` is not supported.
- [x402#3215](https://github.com/x402-foundation/x402/pull/3215) (26 Oct): network matching derives one wildcard pattern per namespace, so a facilitator that serves several chains no longer matches the wrong one.
- [x402#3138](https://github.com/x402-foundation/x402/pull/3138) (26 Oct): Bazaar discovery uses the raw resource URL for opaque-origin schemes, which fixes broken discovery URLs for MCP tools.

Two earlier ones never made it into this log: [x402#3228](https://github.com/x402-foundation/x402/pull/3228) (31 Aug, a crash in the e2e conformance suite) and [x402#3336](https://github.com/x402-foundation/x402/pull/3336) (3 Sep, a missing signer in the Stellar facilitator safety checks).

## 2026-11-17: `anchorAuditRecord()` never returned its own hash

**What broke.** The Audit Trail node answers with `content_sha256`, but the TypeScript SDK typed the field as `contentSha256` and never mapped it, so code that read the typed field always got `undefined`. Nothing failed loudly; a caller just couldn't compare the hash the node computed with its own.

**Fix.** [nirium#328](https://github.com/nirium-protocol/nirium/pull/328) maps the field and returns both names. Shipped in `nirium` 0.19.4 and the Python SDK 0.12.4.

## 2026-11-17: A receipt over on-chain fields proves nothing new

**What we got wrong.** We proposed an optional receipt hook to [Rumble Fish's Stellar facilitator](https://github.com/rumblefishdev/stellar-x402/issues/153). Their review asked what a receipt proves that the ledger doesn't, and for the fields we suggested hashing (payer, payee, amount, tx hash), the answer was nothing. A Stellar transaction already proves all of that.

**What we changed.** Our home page stopped saying "prove every payment". The README, the four package READMEs and the Pollar adapter now say what a receipt is actually for: policy decisions (including refused payments that were never signed), what a payment was for, off-chain records, and who declared them. Where only the transfer matters, link the transaction. The reasoning is in [docs/DESIGN-FAQ.md](DESIGN-FAQ.md). The same week we closed our own `upto` spec for Stellar, [x402#3098](https://github.com/x402-foundation/x402/pull/3098), in favor of Rumble Fish's [x402#3781](https://github.com/x402-foundation/x402/pull/3781), after review there settled the design.

## 2026-11-19: We called receipts "immutable". They are tamper-evident.

**What we got wrong.** About 40 places on nirium.xyz, the MCP tool description, two API responses and the Payouts terms said a receipt was "immutable", "permanent" or kept "forever". None of that is true: a changed document gets a different CID, so a change shows, but nothing prevents it, and nobody can guarantee that something is deleted from IPFS or kept there.

**What we changed.** Every one now says tamper-evident, not tamper-proof ([#402](https://github.com/nirium-protocol/nirium/pull/402) for the packages; the site and the live API on 19 and 20 Nov). The Payouts terms were edited in place with a dated note.

## 2026-11-20: An outside reviewer found a receipt our CLI accepted and our Action rejected

**What broke.** [holistis](https://github.com/holistis) ran 21 test cases against both verifiers. In one, a receipt with `record: null` and its hash and signature kept, the GitHub Action rejected it and `nirium-cli verify` passed it, reporting the hash as not checked. The CLI decided the mode with a truthy check (`doc.record ?`) where the Action checks `doc.record === undefined`.

**Fix.** [#420](https://github.com/nirium-protocol/nirium/pull/420) uses the Action's rule and adds an opt-in `--require-signature`; the 21 cases now run in the CLI's tests, credited to holistis. Shipped in `nirium-cli` 3.2.6 on 20 Nov. holistis re-ran the cases against the published package: the decision matches the Action in 21 of 21. Earlier, the same review found the Action calling an unsigned hash-only receipt verified ([#396](https://github.com/nirium-protocol/nirium/pull/396), [#399](https://github.com/nirium-protocol/nirium/pull/399)).

## 2026-11-21: Our Reporting count included refused payments

**What broke.** The Reporting card on nirium.xyz showed 42 mainnet payments while the billing account on the ledger had 39. It counted every payment log line, including three refused attempts from 6 Sep 2026.

**Fix.** It now counts only received payments and matches the ledger; EVIDENCE has a dated note. On 22 Nov, /verify started recomputing the CID and the hash in the browser from the gateway bytes, instead of trusting the copy our server read, so a gateway or our server serving a different document shows up as a mismatch.

## 2026-11-25: What a full read of our own pages turned up

**What we got wrong.** We read every public page and compared the text with the code and the live APIs. Found that day:

- /stats counted two Stellar Wave PRs ([#476](https://github.com/nirium-protocol/nirium/pull/476), [#485](https://github.com/nirium-protocol/nirium/pull/485)) as GrantFox work, because their descriptions number their runs "#1" and "#2". It showed 17 linked PRs; 15 are.
- The README of the logistics example ([#484](https://github.com/nirium-protocol/nirium/pull/484)) pasted a `verify` output whose hash was not the receipt's. We had approved it.
- /verify said a blocked-payment receipt is "the only record of the decision". AgentLedger's public ledger has it too (entry 867).
- The x402 seller example in /docs built the `Agent` without `baseUrl`, so it pointed at localhost and the anchor failed.
- `GET /api/nodes` said signals and execute settle on mainnet. They answer 501 there; only `market` charges.
- Our Restricted Jurisdictions policy (v1.4), the Terms and the disclaimers stated legal conclusions that no lawyer has reviewed, such as "lawful in most of the world".

**What we changed.** /stats, /verify, the example README ([#538](https://github.com/nirium-protocol/nirium/pull/538)) and the policy (v1.5) were corrected and checked live the same day; v1.5 is anchored on mainnet as our own notice. The /docs, Terms, disclaimers and API fixes went live on 27 Nov 2026 (policy now v1.6). The example reviews now compare every hash in a README with its receipt.

## 2026-11-29: An upgrade broke our MPP client

**What broke.** `nirium` 0.20.0 (23 Nov) moved to `@stellar/stellar-sdk` 17. `@stellar/mpp` 0.7.1, the latest on npm, still targets an older one, so `mppFetch()` fails with `prepared.toEnvelope(...).v1 is not a function`. x402, receipts and Reporting are not affected.

**Where it stands.** Upstream already moved its main branch to 17 but hasn't published it. Until then, use `nirium@0.19.8` with `@stellar/stellar-sdk@16` for MPP: that version paid our testnet endpoint on 23 Nov ([tx](https://stellar.expert/explorer/testnet/tx/4495861d68c78baae41f969ead2b0d8b79cfdf34055f7f908cb8beecdfcebecb)). The [SDK README](../packages/sdk/README.md#mpp-charge-experimental) says so.

## 2026-12-07: An outside review found receipts that could be read two ways

**What broke.** Aldo Hernández (AION / KINEGuard) published a [scoped adversarial review](https://github.com/VerifywithAION/aion-proof-lab/blob/main/docs/evidence/external/nirium/INDEPENDENT_ADVERSARIAL_REVIEW_20261207.md) of our post-quantum verification. A decision receipt on the other chains could carry a `pq` or `slh` field that its format doesn't support, and our verifiers didn't say what they had done with it.

**Fix.** Those receipts are now refused, in [Avalanche #52](https://github.com/nirium-protocol/nirium-avalanche/pull/52), [Base #9](https://github.com/nirium-protocol/nirium-base/pull/9), [Arbitrum #9](https://github.com/nirium-protocol/nirium-arbitrum/pull/9) and [Solana #38](https://github.com/nirium-protocol/nirium-solana/pull/38). In his words the review is not a formal audit or a certification. He also signed a letter of intent with us, and he did not rerun his tests after the fixes.

## 2026-12-21: Our contract rebuilds byte for byte, and still can't carry the "verified" mark

**What we found.** We rebuilt [`pq-receipt-check`](../contracts/pq-receipt-check) from a fresh clone and got the same wasm that runs on mainnet, byte for byte. Then we tried the Stellar Registry's attested build ([#646](https://github.com/nirium-protocol/nirium/pull/646)), which is what gives a contract the "verified" mark on Stellar Expert. It adds three labels to the wasm, so the hash is different: `72abb6f9…0062` against the deployed `a16a6225…4e51`. The code is the same.

**Where it stands.** A contract already on chain can't get those labels, so this one shows no mark. Anyone can check it by [rebuilding it](../contracts/pq-receipt-check#rebuild-the-deployed-wasm). Getting the mark would mean deploying a new contract, and we haven't.
