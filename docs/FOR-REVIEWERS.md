# Nirium - 10 minutes for a reviewer

Not a Claude Code session, not a deep dive. Eight things, in order of how much
you have to trust us to believe them. Every link below is something you can
check yourself right now - none of it depends on taking our word for it.
The full evidence list, with the network and date of every item, is in
[`EVIDENCE.md`](../EVIDENCE.md).

## 1. Something live, in 30 seconds

```bash
curl https://nirium-agent.fly.dev/api/nodes
```

Real JSON, no auth, right now: the live status of every execution node
(Settlement, Audit Trail, Policy Gate, Reporting, and the archived Treasury
Rebalance and Payouts), which network each runs on, and which endpoints back it.

Uptime history for the same endpoints is public at
[nirium-protocol.github.io/status](https://nirium-protocol.github.io/status)
([repo](https://github.com/nirium-protocol/status): results and history are committed
there by GitHub Actions). It shows availability, not payments or usage.

## 2. A payment receipt you can verify without us

This is the core of what Nirium builds: a signed receipt of a payment that
anyone can check without an account and without trusting our API.

The payment itself is already public on Stellar; the receipt doesn't
re-prove it. What it adds is a signed statement by the party that made the
payment, checkable without trusting us. The same mechanism covers what the
ledger can't hold at all: policy decisions (including refused payments that
were never signed), what a payment was for, and off-chain records. See
[What a receipt adds over the ledger](../README.md#what-a-receipt-adds-over-the-ledger).
Common design questions, with their limits, are in [`DESIGN-FAQ.md`](DESIGN-FAQ.md).
What broke in production, how we found it and where it stands, including the claims we got wrong and corrected, is in [`devlog.md`](devlog.md).

Open [nirium.xyz/verify](https://nirium.xyz/verify) and paste this CID, or run
it on your own machine:

```bash
npx nirium-cli@latest verify QmVWZM1i9qusiTfNAT9QdSFYJNEwQUXtnWuSkrCqRAnGEu
```

The CLI reads the record from a dedicated Filebase gateway first and falls
back to Pinata, ipfs.io and dweb.link if it fails. To open the raw record
yourself: [https://nirium.myfilebase.com/ipfs/QmVWZM1i…RAnGEu](https://nirium.myfilebase.com/ipfs/QmVWZM1i9qusiTfNAT9QdSFYJNEwQUXtnWuSkrCqRAnGEu).

It should print `SIGNATURE: VALID`, signed by
`GATT3MOLOCTDOUGS3FDNZUYV3UKDLIQE4PN7JJ4JYZBYJOOXBVJV4KXI`, and
`VERIFICATION PASSED`. That receipt was anchored on mainnet by TIA, an
external integrator, with its own key, for the payment
[`cc5740ae…b577808a`](https://stellar.expert/explorer/public/tx/cc5740aebf850194532392a1d216c2af620c70a7c46c8b36a0ea4a06b577808a)
(18 Oct 2026). TIA has anchored eight receipts on mainnet between 18 Oct
and 12 Nov 2026, with two keys of its own (each one listed in EVIDENCE). The
wallets behind its payments are also TIA's own, so we count these as
integration tests, not as paying customers.

The same page has more examples, each saying whose receipt it is: a payment a policy blocked, one held until a person approved it, a shipment
handoff signed by several keys, a proof of delivery, receipts with a
post-quantum signature, and others. Most are
testnet demos or integration tests, and the page says so.

To see why a receipt can be trusted, change one character of any receipt
and verify it again: the signature still belongs to the original, the file
no longer does, and verification fails.

The /verify page recomputes the CID and the hash in your browser from the
gateway bytes, but checks the signature on our server; the CLI checks
everything on your machine. An outside reviewer, [holistis](https://github.com/holistis),
checked two receipts with their own code and no Nirium tools on 19 Nov 2026,
and their 21 test cases now run in our CI (details in EVIDENCE, section 3).

**Post-quantum signatures.** Since 4 Dec 2026 a mainnet receipt can carry a second
signature with ML-DSA-65 (NIST FIPS 204), made with a key the signer registered on
Stellar beforehand. The earliest one:

```bash
npx nirium-cli@latest verify QmS3gaAiADPXit864n38qy2sBQpW1NmSuARxQvg6X4jEtf --require-pq
```

It should print `PQ SIGNATURE: VALID`, `PQ KEY: REGISTERED` and `VERIFICATION PASSED`.
All the post-quantum receipts listed in EVIDENCE are our own self-tests, not usage. The
second signature protects the receipt; it does not change how the payment itself is
signed. On 7 Dec 2026 Aldo Hernández (AION / KINEGuard) published a
[scoped adversarial review](https://github.com/VerifywithAION/aion-proof-lab/blob/main/docs/evidence/external/nirium/INDEPENDENT_ADVERSARIAL_REVIEW_20261207.md)
of this verification and found an ambiguity in decision receipts, which we fixed. In his
words it is not a formal audit or a certification; he also signed a letter of intent
with us, and he did not rerun his tests after the fixes (EVIDENCE, section 3).

**Project Thruput.** On SDF's research network, Futurenet, an account
can have an ML-DSA-65 key as its only key, so the payment and its receipt are both signed
with it. On 10 and 11 Dec 2026 we ran four payments and two signed refusals there, half from
an account like that and half from an ordinary Ed25519 one. All are our own self-tests on a
test network that resets.
Code and receipts: [nirium-thruput](https://github.com/nirium-protocol/nirium-thruput). Details and
limits: EVIDENCE, section 15.

## 3. Payments that settle

- **Mainnet:** the x402 payment account,
  [`GCLBBPON…ZWKBHP`](https://stellar.expert/explorer/public/account/GCLBBPON256CV7ATEHM5B54BOKNC7GX53MBINJ42MHVXGDMMZ3ZWKBHP),
  has 43 settled payments (counted on Horizon on 24 Dec 2026; the last one is
  from 9 Dec 2026). The last three, on 9 Dec 2026, are our own self-tests from a
  contract account whose only key is ML-DSA-65. Before them, the last of the
  first 40 was on 24 Nov 2026, our own test of `nirium` 0.20.0, and three on
  18 Nov 2026 were a mainnet test of the pre-sign policy hook by AgentLedger,
  whose founder works with Nirium part-time. None of them came from an external
  payer; they are our own and our integrators' tests.
- **Testnet:** the server snippet on nirium.xyz, run as published with
  `nirium` 0.20.0 on 25 Nov 2026, settled 0.05 USDC between our own test accounts as
  [`0ab43362…6025e24`](https://stellar.expert/explorer/testnet/tx/0ab43362e90d5d123ade51ea906fa760c7d042dfd4d01c5ca8815aa6e6025e24),
  and a payment through `nirium-cli` on 10 Nov 2026 settled as
  [`4b1427ae…8607ecf3`](https://stellar.expert/explorer/testnet/tx/4b1427ae8328a0c1c70daaa412f941234895a8c9f5fd85c03c49501e8607ecf3).
  Settlement on testnet goes through a hosted facilitator and sometimes
  fails on the first try; a retry settles.

Live counts, each labeled with its source: [nirium.xyz/stats](https://nirium.xyz/stats).

## 4. Treasury and Payouts

Treasury and Payouts were tested only with the team's own funds and discontinued on 30 Nov 2026. Their code is archived, not deleted; the transactions stay public in
[EVIDENCE.md](../EVIDENCE.md).

## 5. Nirium in other teams' code

**Shamba Records** ([microvault](https://github.com/Shamba-Records-Limited/microvault), a microlending
vault). They merged our [PR #261](https://github.com/Shamba-Records-Limited/microvault/pull/261), signed
records of the loan terms a borrower accepted, and their maintainer then wrote and merged
[#262](https://github.com/Shamba-Records-Limited/microvault/pull/262), which pins loan records by hash with
Nirium. Both merged 12 Dec 2026 and are off by default. They have signed two testnet records
with their own key ([first](https://nirium.xyz/verify?cid=QmNwH8xb8H9i1VwUKd6EKGBMPWj6PqbMDxkLDULSAXX3DM),
[second](https://nirium.xyz/verify?cid=QmTiKPDFq1hj8tc3qXciYt9wgpw99aRFBKiEQgooifLZZs)).
It is an integration being tried on testnet, with no mainnet use. Other teams, and how far
each one has gone, are in EVIDENCE, section 4.

**Pollar.** [`nirium-pollar-adapter`](https://github.com/nirium-protocol/nirium-pollar-adapter)
lets a wallet onboarded through [Pollar](https://pollar.xyz) (social login,
zero seed phrase) pay for x402 APIs and sign audit records without touching
a raw Stellar key. What you can check:

- **Merged, not just proposed**: [nirium-pollar-adapter PR #1](https://github.com/nirium-protocol/nirium-pollar-adapter/pull/1) (deferred-mode wallet funding) merged 29 Aug 2026.
- **Live demo**: [nirium-pollar-x402-demo.vercel.app](https://nirium-pollar-x402-demo.vercel.app) - log in with Google, pay a real x402 endpoint, holding zero XLM end to end. Testnet only. The live demo is deployed by our team. The fix for its `XDR Read Error`, caused by two Stellar SDK versions in the demo's dependencies, is in [pollar-apps#37](https://github.com/pollar-xyz/pollar-apps/pull/37), merged by Pollar on 28 Nov 2026. Pollar's own x402 guide links this demo.
- **Two mainnet transactions, both our own tests**: a payment [`25ebaf9a…`](https://stellar.expert/explorer/public/tx/25ebaf9aa7e72c1c3edcc43a1c18aaa102c12eee42c57e02fed4fda79af6605d) settled 27 Jul 2026 (evidence anchored at [`QmZiwxidm…`](https://gateway.pinata.cloud/ipfs/QmZiwxidm7pcTqNufxzFyUc7qJrCRN2TKRNwcXkg7vUUwR)), and our own test account, signed in with Google, paying $0.02 USDC on mainnet (5 Aug 2026), [`e4fa3df9…`](https://stellar.expert/explorer/public/tx/e4fa3df9cb225a4d7f64dd0082eb38218ada4b4af3378f288989a5d4b1116ed9), holding zero XLM throughout. Both detailed in [nirium-pollar-adapter's own README](https://github.com/nirium-protocol/nirium-pollar-adapter#readme).

The demo-app integration itself,
[pollar-apps#30](https://github.com/pollar-xyz/pollar-apps/pull/30), was
**merged by Pollar's own maintainer on 31 Aug 2026** (`bb277f6a`).

**Trustless Work, merged research.** Their team merged 9 of our pull requests into
[agentic-escrow-research](https://github.com/Trustless-Work/agentic-escrow-research): 4 on 21 Sep 2026
([#1](https://github.com/Trustless-Work/agentic-escrow-research/pull/1) to [#4](https://github.com/Trustless-Work/agentic-escrow-research/pull/4))
and 5 between 2 and 5 Nov 2026 ([#9](https://github.com/Trustless-Work/agentic-escrow-research/pull/9) to
[#13](https://github.com/Trustless-Work/agentic-escrow-research/pull/13)). These are merged contributions,
not an integration in use.

**One escrow cycle on mainnet, our own closed test.** On 3 Sep 2026 we ran their public
Multi-Release escrow contract once with 0.50 USDC of our own and one key holding every role:
[`4110dd16…12aefe84`](https://stellar.expert/explorer/public/tx/4110dd16df6c7cdaf50d89f7402e3e51de0ac4f63255f6601e800e3912aefe84) →
[`7b181a13…451c09c`](https://stellar.expert/explorer/public/tx/7b181a13160d6d7170f78ba9a4e15309cc0a8f6e20a1db01adfcdb667451c09c) →
[`a3aa35a2…4096ca5`](https://stellar.expert/explorer/public/tx/a3aa35a272774547d3ca4ce5a32e361641daac6cf829ecf8951b83a194096ca5) →
[`0c533088…a8192b`](https://stellar.expert/explorer/public/tx/0c533088ab6326a78b9f79c197b7636ca4662a0d72562968ddea37f370a8192b)
(deploy, fund, approve, release). The receiver got 0.4985 USDC, 0.50 minus the contract's
0.3% fee. It shows the contract flow works; it is not usage and not something we offer.

## 6. Upstream contributions

The 28 pull requests we got merged in other teams' repos for Nirium on Stellar and for
x402 core, with who merged each one and when, are in the [README's table](../README.md#merged-pull-requests-in-other-teams-repos).
Below are the bugs we found and reported in code we don't control. The
strongest kind of evidence: a maintainer with no reason to agree if it
weren't real, agreeing.

| Where | What | Status |
|---|---|---|
| [x402-foundation/x402#3171](https://github.com/x402-foundation/x402/issues/3171) | Filed by us against `@x402/core`'s reference implementation; fixed by an unrelated third-party contributor, not us | **Closed** 17 Aug 2026 - external confirmation, not self-reported |
| [stellar/js-stellar-sdk#1655](https://github.com/stellar/js-stellar-sdk/issues/1655) | Delegate-signing path (CAP-71) wasn't seeing signers outside the root node | **Closed** 28 Sep 2026 via maintainer's [PR #1747](https://github.com/stellar/js-stellar-sdk/pull/1747) |
| [stellar/js-stellar-sdk#1683](https://github.com/stellar/js-stellar-sdk/issues/1683) | `authorizeEntry`'s bare-signature fallback ignored `forAddress` | **Closed** 24 Sep 2026 via maintainer's [PR #1742](https://github.com/stellar/js-stellar-sdk/pull/1742) |
| [stellar/js-stellar-sdk#1681](https://github.com/stellar/js-stellar-sdk/issues/1681) | `signAuthEntries` couldn't represent a non-master-key signer for a plain Address credential | **Closed** 26 Sep 2026 - fixed by maintainer's [PR #1743](https://github.com/stellar/js-stellar-sdk/pull/1743) + [#1744](https://github.com/stellar/js-stellar-sdk/pull/1744), closed by us after confirming both merged |
| [stellar/js-stellar-sdk#1700](https://github.com/stellar/js-stellar-sdk/issues/1700) | `needsNonInvokerSigningBy` invisible for custom accounts beyond CAP-71 delegates | **Closed** 25 Sep 2026 - [PR #1745](https://github.com/stellar/js-stellar-sdk/pull/1745) documents the gap as a known limitation; not a code fix |
| [stellar/js-stellar-sdk#1699](https://github.com/stellar/js-stellar-sdk/issues/1699) | Same round, a 5th report - withdrawn by us after our own fix attempt showed it wasn't a bug | **Closed** `not_planned`, self-retracted, never fixed |
| [stellar/stellar-mpp-sdk#72](https://github.com/stellar/stellar-mpp-sdk/pull/72) | Follow-up to our merged [#69](https://github.com/stellar/stellar-mpp-sdk/pull/69) fix (see README's "External validation"): derives the SAC literals from asset code + network passphrase so the typo class can't recur | **Open**, not merged - filed by contributor `jeesunikim`, not us; noted here so "everything closed" isn't overclaimed |
| [Trustless-Work/trustlesswork-sdk-react#6](https://github.com/Trustless-Work/trustlesswork-sdk-react/issues/6) | SAC vs. classic-issuer ambiguity in docs | **Closed** 28 Sep 2026 |
| [stellar/smart-account-kit#7](https://github.com/stellar/smart-account-kit/issues/7) | Uncapped `@stellar/stellar-sdk` peer range let a routine install resolve a version whose API removed a method the library calls in 9+ production files - a live runtime crash | **Closed** 8 Sep 2026 via maintainer's [PR #10](https://github.com/stellar/smart-account-kit/pull/10) (caps the SDK range at `^16.3.0`) |
| [OpenZeppelin/stellar-contracts#865](https://github.com/OpenZeppelin/stellar-contracts/issues/865) | Protocol 28: non-exhaustive `match` on `ContractExecutable` fails to build once soroban-sdk moves to 28.x | **Closed** 26 Sep 2026 via maintainer's [PR #866](https://github.com/OpenZeppelin/stellar-contracts/pull/866) |
| [OpenZeppelin/stellar-contracts#844](https://github.com/OpenZeppelin/stellar-contracts/pull/844) | Proposed fix for a `fee-abstraction` expiration-check bug we filed (#840) | **Closed** - after review the maintainer treated the Lazy-mode value as intended behavior, not a bug; our reading, corrected by theirs |

**Update, 2026-09-28 (checked against the GitHub API that day):** the four
`js-stellar-sdk` rows above replace a single earlier row that grouped all
five issues (including #1699) under "closed via the maintainer's own PR
#1747" - inaccurate on two counts, caught by re-checking each issue's
closing event individually rather than trusting the grouped claim. Only
#1655 closed via #1747; #1683 via a separate PR (#1742); #1681 via two
more PRs (#1743, #1744) that we closed manually after confirming; #1700
via a docs-only PR (#1745) with no behavior change; and #1699 was never
fixed at all - withdrawn `not_planned`.

## 7. GrantFox - the real numbers, not the flattering summary

This repo's GrantFox bounty program, all three campaigns to date
(Official Campaign, FWC26, Third Campaign - the last one wrapped 30 Aug
2026), audited issue by issue against real merged PRs, not counted by
title:

**42 total bounty asks. 20 delivered with a merged PR into `nirium`
itself. 2 more delivered as real, substantive PRs against external target
repos, still open there awaiting that project's own maintainer review - not
yet merged. 4 closed and cleanly recreated as new issues, not abandoned. 16
closed with no deliverable at all, reported honestly rather than omitted.**

Verify the raw numbers yourself:

```bash
gh issue list --repo nirium-protocol/nirium --label "GrantFox OSS" --state all --limit 200 --json number | jq length
```

Board is fully closed - `gh issue list --repo nirium-protocol/nirium
--label "GrantFox OSS" --state open --limit 200` returns `[]`. Nothing
stale left open to re-litigate. **Use `--limit 200`**: `gh issue list`
defaults to 30 results, which silently truncates this exact count if you
omit it - caught 2026-09-28 re-verifying this page.

### Stellar Wave on Drips (from 18 Nov 2026)

Since Wave 11 we also publish issues on [Stellar Wave](https://www.drips.network/wave): 86 so far, labeled [`Stellar Wave`](https://github.com/nirium-protocol/nirium/issues?q=label%3A%22Stellar+Wave%22). Contributors apply with a plan and we assign by merit. Only merged work counts: 25 PRs had merged when Wave 11 closed on 25 Nov 2026, each listed in EVIDENCE; 45 of the 70 issues then published were still open; on 24 Dec 2026, 50 of the 86 are open. PRs merged after that date are listed separately: #499 the same day, after the close; #635, merged 22 Dec 2026; three in Wave 12, merged 23 Dec 2026 (#633, #664 and #665); and two merged 24 Dec 2026, after Wave 12 closed (#693 and #694). Same rule as GrantFox: contributors earn Wave points, so this is people building on the code, not product demand. The running list is in [EVIDENCE.md](../EVIDENCE.md), section 14, and on [nirium.xyz/stats](https://nirium.xyz/stats).

## 8. How we review each other's pull requests

Approvals between the two maintainers (@Eras256 and @M0nsxx) are often AI-assisted: Claude reads the diff and drafts the review comment. Until 15 Nov 2026 many of those comments were drafted in the author's own Claude session and pasted by the reviewer without saying so; from that date every review says `AI-assisted review (Claude)` in its first line, plus what the reviewer checked personally. Read an approval here as "a second maintainer took responsibility for this change", not as an independent audit. What you can verify on your own is authorship (each maintainer commits from their own account, and every AI-assisted commit carries a `Co-Authored-By` trailer). Details: [CONTRIBUTING.md](../CONTRIBUTING.md#ai-assisted-code-review).

---

*Every number and link on this page was checked live against its source
(Horizon, GitHub's API, the running API itself, `nirium-cli verify`) before
being written down - not copied from an internal doc or an earlier draft.
Last verified: 22 Nov 2026 (sections 2 to 4 and the Stellar Wave
counts in section 7 were updated on 25 Nov 2026). Re-checked on 24 Dec 2026: the example receipts in section 2,
the payment count in section 3, sections 5 and 7, the state of every row in section 6, and
every transaction linked here on Horizon. Re-checked on 21 Dec 2026:
the payment count and dates in section 3, the node list in section 1 (`/api/nodes`),
the Stellar Wave counts in section 7, and the links on this page.*
