# Upstream contributions

What we fixed or reported in other teams' code while building Nirium on Stellar. States checked against the GitHub API on 25 Dec 2026 (UTC). Merges on every network are counted on [nirium.xyz/proof](https://nirium.xyz/proof).

- [Merged pull requests](#merged-pull-requests): 28
- [Bugs we reported](#bugs-we-reported): what the maintainers did with each one, including the ones where we were wrong

## Merged pull requests

Each one was merged by that repo's own maintainers, four of them by Stellar's triage bot.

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

Protocol-level fixes in x402's own core, by the same author:

| Pull request | What it does | Author | Merged by |
|---|---|---|---|
| [x402-foundation/x402#3338](https://github.com/x402-foundation/x402/pull/3338) | Core: enforce the settlement override ceiling | Eras256 | CarsonRoscoe, 22 Oct 2026 |
| [x402-foundation/x402#3339](https://github.com/x402-foundation/x402/pull/3339) | Stellar docs: areFeesSponsored limitation | Eras256 | CarsonRoscoe, 22 Oct 2026 |
| [x402-foundation/x402#3138](https://github.com/x402-foundation/x402/pull/3138) | Bazaar: raw resource URL as canonical for opaque-origin schemes | Eras256 | CarsonRoscoe, 26 Oct 2026 |
| [x402-foundation/x402#3215](https://github.com/x402-foundation/x402/pull/3215) | Core: one wildcard pattern per namespace | Eras256 | CarsonRoscoe, 26 Oct 2026 |

## Bugs we reported

| Where | What we found | What happened |
|---|---|---|
| [x402-foundation/x402#3171](https://github.com/x402-foundation/x402/issues/3171) | `paymentRequirementsMatchAccepted()` in `@x402/core` threw a raw `TypeError` when a payment had no `accepted` field. We hit it on our own mainnet endpoint | Fixed on 17 Aug 2026 by a contributor we don't know, JasonColapietro, in [#3180](https://github.com/x402-foundation/x402/pull/3180) |
| [x402-foundation/x402#3169](https://github.com/x402-foundation/x402/issues/3169) | A double percent-encoded path got past `isValidRouteTemplate()` | Fixed on 9 Sep 2026 by the maintainers' [#3213](https://github.com/x402-foundation/x402/pull/3213) |
| [x402-foundation/x402#3148](https://github.com/x402-foundation/x402/issues/3148) | We reported a missing `payment-error` header. We were wrong: no x402 SDK sends it. A request for stable reason codes remains | Open |
| [OpenZeppelin/relayer-plugin-x402-facilitator#47](https://github.com/OpenZeppelin/relayer-plugin-x402-facilitator/issues/47) | The hosted mainnet facilitator stopped settling for about 32 days (10 Aug to 11 Sep 2026) | Fixed by the maintainer: the instance pointed at an old RPC URL. Confirmed with a payment of ours and, on 12 Sep, with one by [AgentLedger](https://agentpayments.fi) |
| [stellar/stellar-mpp-sdk#68](https://github.com/stellar/stellar-mpp-sdk/issues/68) | `USDC_SAC_MAINNET` and `XLM_SAC_MAINNET` were 54 and 55 characters long, not valid addresses | Our fix, [#69](https://github.com/stellar/stellar-mpp-sdk/pull/69), was merged on 9 Sep 2026. A maintainer's [#72](https://github.com/stellar/stellar-mpp-sdk/pull/72), which derives the constants so the mistake can't come back, is open |
| [stellar/js-stellar-sdk#1655](https://github.com/stellar/js-stellar-sdk/issues/1655) | `needsNonInvokerSigningBy()` and `signAuthEntries()` didn't see signers below the first level of a CAP-71 delegate tree | Fixed on 28 Sep 2026 by the maintainer's [#1747](https://github.com/stellar/js-stellar-sdk/pull/1747) |
| [stellar/js-stellar-sdk#1683](https://github.com/stellar/js-stellar-sdk/issues/1683) | The bare-signature fallback of `authorizeEntry` ignored `forAddress` | Fixed on 24 Sep 2026 by the maintainer's [#1742](https://github.com/stellar/js-stellar-sdk/pull/1742) |
| [stellar/js-stellar-sdk#1681](https://github.com/stellar/js-stellar-sdk/issues/1681) | `signAuthEntries` couldn't sign for an account with a key other than its master key | Fixed by the maintainer's [#1743](https://github.com/stellar/js-stellar-sdk/pull/1743) and [#1744](https://github.com/stellar/js-stellar-sdk/pull/1744); we closed it on 26 Sep 2026 |
| [stellar/js-stellar-sdk#1700](https://github.com/stellar/js-stellar-sdk/issues/1700) | Custom accounts beyond CAP-71 delegates are invisible to `needsNonInvokerSigningBy` | Documented as a known limitation in [#1745](https://github.com/stellar/js-stellar-sdk/pull/1745), 25 Sep 2026. Not a code change |
| [stellar/js-stellar-sdk#1699](https://github.com/stellar/js-stellar-sdk/issues/1699) | Large-integer conversions that wrap negative values | We withdrew it: our own attempt at a fix showed the behavior was intended |
| [stellar/smart-account-kit#7](https://github.com/stellar/smart-account-kit/issues/7) | An open-ended `@stellar/stellar-sdk` range let an install pick a version that crashes the library | Fixed on 8 Sep 2026 by the maintainer's [#10](https://github.com/stellar/smart-account-kit/pull/10) |
| [OpenZeppelin/stellar-contracts#865](https://github.com/OpenZeppelin/stellar-contracts/issues/865) | A `match` that stops compiling with soroban-sdk 28 | Fixed on 26 Sep 2026 by the maintainer's [#866](https://github.com/OpenZeppelin/stellar-contracts/pull/866) |
| [OpenZeppelin/stellar-contracts#840](https://github.com/OpenZeppelin/stellar-contracts/issues/840) | We read an expiration check in `fee-abstraction` as a bug and proposed [#844](https://github.com/OpenZeppelin/stellar-contracts/pull/844) | Closed without merging: the maintainer explained that the behavior is intended |
| [Trustless-Work/trustlesswork-sdk-react#6](https://github.com/Trustless-Work/trustlesswork-sdk-react/issues/6) | The docs didn't say whether `trustline.address` is the token contract or the classic issuer | Closed on 28 Sep 2026 with their version 2 |

**Who AgentLedger is.** During the facilitator outage of August and September 2026, AgentLedger was independent of Nirium. Its founder joined Nirium part-time in October 2026.

**Correction, 28 Sep 2026.** This list once said that five js-stellar-sdk issues were fixed by #1747 and #1742. Only #1655 and #1683 were. The other three are described above.

How each finding was made, with the wrong turns: [devlog](./devlog.md).
