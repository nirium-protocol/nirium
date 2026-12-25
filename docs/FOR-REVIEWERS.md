# Nirium in ten minutes, for a reviewer

Eight things you can check yourself, most of them with one link or one command. Every piece of evidence, with its network, date and what it does not prove, is in [EVIDENCE.md](../EVIDENCE.md).

## 1. Check a receipt without us

A signed receipt that anyone can check, with no account and without trusting our API, is the core of what Nirium builds. Paste this CID at [nirium.xyz/verify](https://nirium.xyz/verify), or run it on your own machine:

```bash
npx -y nirium-cli@latest verify QmVWZM1i9qusiTfNAT9QdSFYJNEwQUXtnWuSkrCqRAnGEu
```

It should print `SIGNATURE: VALID`, signed by `GATT3MOLOCTDOUGS3FDNZUYV3UKDLIQE4PN7JJ4JYZBYJOOXBVJV4KXI`, and `VERIFICATION PASSED`. TIA, an outside team, anchored that receipt on mainnet with its own key on 18 Oct 2026, for the payment [`cc5740ae…b577808a`](https://stellar.expert/explorer/public/tx/cc5740aebf850194532392a1d216c2af620c70a7c46c8b36a0ea4a06b577808a). TIA anchored eight receipts on mainnet between 18 Oct and 12 Nov 2026, with two keys of its own (each one is in EVIDENCE). The wallets behind its payments are also TIA's, so we count these as integration tests, not as customers.

**To see why a receipt can be trusted,** change one character of any receipt and verify it again. The signature still belongs to the original, the file no longer does, and the check fails.

**What it adds.** The payment itself is already public on Stellar, and the receipt doesn't prove it again. It holds what the ledger can't: a policy decision (including a refused payment that was never signed), what a payment was for, records off the chain, and which key declared them. See [what a receipt adds over the ledger](../README.md#what-a-receipt-adds-over-the-ledger) and the [design FAQ](DESIGN-FAQ.md).

**Who does the check.** The CLI checks everything on your machine. It reads the record from a Filebase gateway first, then Pinata, ipfs.io and dweb.link; the raw file is [here](https://nirium.myfilebase.com/ipfs/QmVWZM1i9qusiTfNAT9QdSFYJNEwQUXtnWuSkrCqRAnGEu). The /verify page recomputes the CID and the hash in your browser, but checks the signature on our server.

**Outside checks.** [holistis](https://github.com/holistis) checked two receipts with their own code and no Nirium tools on 19 Nov 2026, and their 21 test cases now run in our CI (EVIDENCE, section 3).

The same page has more examples, each one saying whose receipt it is: a payment a policy blocked, one held until a person approved it, a shipment signed at each handoff, a proof of delivery. Most are testnet demos or integration tests, and the page says so.

## 2. Post-quantum signatures

Since 4 Dec 2026 a mainnet receipt can carry a second signature with ML-DSA-65 (NIST FIPS 204), made with a key the signer registered on Stellar beforehand. The earliest one:

```bash
npx -y nirium-cli@latest verify QmS3gaAiADPXit864n38qy2sBQpW1NmSuARxQvg6X4jEtf --require-pq
```

It should print `PQ SIGNATURE: VALID`, `PQ KEY: REGISTERED` and `VERIFICATION PASSED`. The second signature protects the receipt; it does not change how the payment is signed. Every post-quantum receipt in EVIDENCE is our own self-test, not usage.

On 7 Dec 2026 Aldo Hernández (AION / KINEGuard) published a [scoped adversarial review](https://github.com/VerifywithAION/aion-proof-lab/blob/main/docs/evidence/external/nirium/INDEPENDENT_ADVERSARIAL_REVIEW_20261207.md) of this verification and found an ambiguity in decision receipts, which we fixed. In his words it is not a formal audit or a certification. He also signed a letter of intent with us, and he did not rerun his tests after the fixes (EVIDENCE, section 3).

**Project Thruput.** On Futurenet, SDF's research network, an account can have an ML-DSA-65 key as its only key, so the payment and its receipt are both signed with it. On 10 and 11 Dec 2026 we ran four payments and two signed refusals there, half from an account like that and half from an ordinary Ed25519 one. All are self-tests on a network that resets. Code and receipts: [nirium-thruput](https://github.com/nirium-protocol/nirium-thruput); limits: EVIDENCE, section 15.

## 3. Payments that settle

- **Mainnet:** the x402 account, [`GCLBBPON…ZWKBHP`](https://stellar.expert/explorer/public/account/GCLBBPON256CV7ATEHM5B54BOKNC7GX53MBINJ42MHVXGDMMZ3ZWKBHP), has 43 settled payments (counted on Horizon on 24 Dec 2026). The last three, on 9 Dec 2026, are our own self-tests from a contract account whose only key is ML-DSA-65. Three on 18 Nov 2026 tested the pre-sign policy hook and came from AgentLedger, whose founder works with Nirium part-time. **None came from an external payer:** they are our own and our integrators' tests.
- **Testnet:** the server snippet on nirium.xyz, run as published on 25 Nov 2026, settled 0.05 USDC between our own test accounts as [`0ab43362…6025e24`](https://stellar.expert/explorer/testnet/tx/0ab43362e90d5d123ade51ea906fa760c7d042dfd4d01c5ca8815aa6e6025e24), and a payment through `nirium-cli` on 10 Nov 2026 settled as [`4b1427ae…8607ecf3`](https://stellar.expert/explorer/testnet/tx/4b1427ae8328a0c1c70daaa412f941234895a8c9f5fd85c03c49501e8607ecf3). Testnet settles through a hosted facilitator that sometimes fails on the first try; a retry settles.

Live counts, each labeled with its source: [nirium.xyz/proof](https://nirium.xyz/proof).

## 4. The hosted nodes

```bash
curl https://nirium-agent.fly.dev/api/nodes
```

The status of each part, the network it runs on and its endpoints, with no key. Uptime history for the same endpoints is committed in public by GitHub Actions: [nirium-protocol.github.io/status](https://nirium-protocol.github.io/status). It shows availability, not payments or usage.

Treasury and Payouts were tested only with the team's own funds and discontinued on 30 Nov 2026. Their code is archived, not deleted, and the transactions stay listed in [EVIDENCE.md](../EVIDENCE.md).

## 5. Nirium in other teams' code

**Shamba Records** ([microvault](https://github.com/Shamba-Records-Limited/microvault), a microlending vault). They merged our [#261](https://github.com/Shamba-Records-Limited/microvault/pull/261), signed records of the loan terms a borrower accepted, and their maintainer then wrote and merged [#262](https://github.com/Shamba-Records-Limited/microvault/pull/262), which pins loan records by hash with Nirium. Both merged on 12 Dec 2026 and are off by default. They have signed two testnet records with their own key ([first](https://nirium.xyz/verify?cid=QmNwH8xb8H9i1VwUKd6EKGBMPWj6PqbMDxkLDULSAXX3DM), [second](https://nirium.xyz/verify?cid=QmTiKPDFq1hj8tc3qXciYt9wgpw99aRFBKiEQgooifLZZs)). It is an integration being tried on testnet, with no mainnet use.

**Pollar.** [`nirium-pollar-adapter`](https://github.com/nirium-protocol/nirium-pollar-adapter) lets a wallet created with a social login through [Pollar](https://pollar.xyz) pay x402 APIs and sign records.

- Pollar merged the [demo app](https://github.com/pollar-xyz/pollar-apps/pull/30) on 31 Aug 2026 and [its fixes](https://github.com/pollar-xyz/pollar-apps/pull/37) on 28 Nov 2026, and its own x402 guide links the [live demo](https://nirium-pollar-x402-demo.vercel.app). We deploy that demo, and it runs on testnet: sign in with Google and pay a real x402 endpoint while holding no XLM.
- Two mainnet payments, both our own tests: [`25ebaf9a…`](https://stellar.expert/explorer/public/tx/25ebaf9aa7e72c1c3edcc43a1c18aaa102c12eee42c57e02fed4fda79af6605d) on 27 Jul 2026 (its [receipt](https://nirium.xyz/verify?cid=QmZiwxidm7pcTqNufxzFyUc7qJrCRN2TKRNwcXkg7vUUwR) is unsigned, so only its hash can be checked) and [`e4fa3df9…`](https://stellar.expert/explorer/public/tx/e4fa3df9cb225a4d7f64dd0082eb38218ada4b4af3378f288989a5d4b1116ed9) on 5 Aug 2026.

**Trustless Work, research only.** Their team merged nine of our pull requests into [agentic-escrow-research](https://github.com/Trustless-Work/agentic-escrow-research) between 21 Sep and 5 Nov 2026. They are contributions, not an integration in use. On 3 Sep 2026 we also ran their public escrow contract once on mainnet, with 0.50 USDC of our own and one key in every role: [deploy](https://stellar.expert/explorer/public/tx/4110dd16df6c7cdaf50d89f7402e3e51de0ac4f63255f6601e800e3912aefe84), [fund](https://stellar.expert/explorer/public/tx/7b181a13160d6d7170f78ba9a4e15309cc0a8f6e20a1db01adfcdb667451c09c), [approve](https://stellar.expert/explorer/public/tx/a3aa35a272774547d3ca4ce5a32e361641daac6cf829ecf8951b83a194096ca5), [release](https://stellar.expert/explorer/public/tx/0c533088ab6326a78b9f79c197b7636ca4662a0d72562968ddea37f370a8192b). It is a closed test, not usage and not something we offer.

Other teams, and how far each one has gone: EVIDENCE, section 4.

## 6. Fixes and reports in other teams' repositories

28 of our pull requests were merged by other teams' maintainers, four of them in x402's core. We also reported 14 findings in code we don't control. Most were fixed; in three we were the ones who were wrong. Every link, who merged it and what happened: [upstream contributions](upstream-contributions.md).

## 7. Community contributions, counted

People outside the team contribute through programs that reward them. It shows people building on the code, not demand for the product, and none of it is counted as users.

- **GrantFox, June to August 2026, closed.** We published 42 issues. 20 were delivered with a pull request merged here. Two more were delivered as pull requests to other projects, still open there. Four were closed and opened again as new issues. 16 closed with nothing delivered.
- **Stellar Wave on Drips, since 18 Nov 2026.** We have published 86 issues, labeled [`Stellar Wave`](https://github.com/nirium-protocol/nirium/issues?q=label%3A%22Stellar+Wave%22); 50 were open on 24 Dec 2026. Contributors apply with a plan and we assign by merit. Only merged work counts: 32 pull requests, 25 of them by the close of Wave 11 on 25 Nov 2026.

Count the GrantFox issues yourself (`gh` stops at 30 without `--limit`):

```bash
gh issue list --repo nirium-protocol/nirium --label "GrantFox OSS" --state all --limit 200 --json number | jq length
```

The running list, pull request by pull request, is in EVIDENCE, section 14, and on [nirium.xyz/proof](https://nirium.xyz/proof).

## 8. How we review each other's pull requests

Approvals between the two maintainers (@Eras256 and @M0nsxx) are often AI-assisted: Claude reads the diff and drafts the review comment. Since 15 Nov 2026 every review says `AI-assisted review (Claude)` in its first line. Many earlier ones were drafted the same way, in the author's own Claude session, and pasted without saying so.

Read an approval here as "a second maintainer took responsibility for this change", not as an independent audit. What you can check on your own is authorship: each maintainer commits from their own account, and every AI-assisted commit carries a `Co-Authored-By` trailer. Details: [CONTRIBUTING.md](../CONTRIBUTING.md#ai-assisted-code-review).

---

*Checked against Horizon, the GitHub API, the running nodes and `nirium-cli verify` on 25 Dec 2026 (UTC). What broke along the way, including the claims we got wrong: [devlog](devlog.md).*
