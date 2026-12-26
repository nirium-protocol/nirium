# Security Policy

## Report a vulnerability

Please don't open a public issue. Use either of these:

- A [private report on GitHub](https://github.com/nirium-protocol/nirium/security/advisories/new)
- Email: niriumprotocol@gmail.com

Tell us what is wrong, how to reproduce it and what it could lead to. If you have a fix in mind, include it.

| Within | What you get |
|---|---|
| 24 hours | Confirmation that we got your report |
| 72 hours | A first assessment |
| 7 days | A detailed answer with a plan |
| 30 days | A fix, if it is critical (our target) |

While we work on it, please don't publish it, don't use it further than you need to show it, and don't touch other people's data. We credit you when it is fixed, if you want.

## Scope

| Component | Package |
|---|---|
| TypeScript SDK | `nirium` on npm |
| Python SDK | `nirium` on PyPI |
| CLI | `nirium-cli` on npm |
| MCP server | `nirium-mcp` on npm |
| GitHub Action | [`actions/verify-audit-cid`](actions/verify-audit-cid) |
| Contract | [`contracts/pq-receipt-check`](contracts/pq-receipt-check) |

You can report problems in nirium.xyz, the hosted nodes and the other Soroban contracts the same way. Their security notes are in [`nirium-core`](https://github.com/nirium-protocol/nirium-core/blob/main/SECURITY.md).

**Out of scope:** third-party services (the Stellar network, facilitators, IPFS gateways, model providers), social engineering of the team, denial of service against testnet, and problems in dependencies that are already public.

## Audit status

**No outside firm has audited Nirium's code or contracts.** None is scheduled.

- `pq-receipt-check` runs on mainnet and testnet. It checks a signature and nothing else: it has no admin, stores nothing and holds no funds.
- The NiriumVault and NiriumProtocol contracts, in `nirium-core`, are on testnet only. They won't go to mainnet without an independent audit.
- On mainnet, the payments are x402 payments. The payer signs them and an independent facilitator settles them, never with a key held by Nirium.
- In May 2026 we reviewed our own code. It is a self-review, not an audit or a certification: [method, findings and what it left out](https://github.com/nirium-protocol/nirium-core/blob/main/INTERNAL_SECURITY_AUDIT.md).

## What the packages do to protect you

- **Your key stays with you.** The SDKs, the CLI and the MCP server sign on your machine and send only the signature and the public key.
- **A cap on every payment.** x402 clients refuse anything above $1 of USDC before signing, unless you raise the cap. The Python client also refuses a price offered on a network other than yours.
- **Unsigned receipts don't pass by default.** `nirium verify` and the Action need a valid signature unless you say otherwise.
- **Secrets stay out of your shell history.** The CLI asks for them with a hidden prompt and keeps them in `~/.niriumrc.json`, readable only by your user on Linux and macOS.
- **Paying from an AI client is off** in `nirium-mcp` until you set limits.
- **Every pull request** goes through a secret scan and a dependency audit.

What they can't do: protect a key from other code running in the same process. The policy hook before signing is experimental. `x402Serve()` stops a payment from being used twice, and limits requests, only if you turn on [`guard`](packages/sdk/README.md#replay-and-rate-limit-guard-optional).

## Past findings

| Date | What was wrong | What we did |
|---|---|---|
| 15 Nov 2026 | The Python client had no cap per payment, and could pay on another network. Reported privately | Fixed in `nirium` 0.12.0, published that day |
| 25 Oct 2026 | The testnet NiriumVault accepted any token as its creation fee. Reported privately | Only native XLM is accepted |
| 23 Oct 2026 | Seven database tables behind the hosted API could be read with the public key that the website ships to browsers. One of them held webhook signing secrets in plain text | Closed the same day and checked again with the same key. The three secrets belonged to inactive test endpoints and were changed |

## Corrections to this page

- Until 12 Oct 2026 it showed a pass count from our own checklist as if it were a rating, and listed an AML screening control that was never connected. We removed both.
- Until 23 Oct 2026 it said that Nirium ran on testnet only, and that every database table had row-level security.
- Until 21 Nov 2026 it called receipts "immutable". They are tamper-evident: a change shows, but nothing prevents it.
- Until 24 Dec 2026 it said that an outside audit was planned. None is scheduled.
- On 25 Dec 2026 the list of controls inside the contracts and the hosted API moved to `nirium-core`, where that code is.

## Contact

niriumprotocol@gmail.com, or [@niriumprotocol](https://x.com/niriumprotocol) on X for anything that is not a vulnerability.

---

*In effect since 12 May 2026. Last updated 25 December 2026.*
