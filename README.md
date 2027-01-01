# Nirium

[![CI](https://github.com/nirium-protocol/nirium/actions/workflows/ci.yml/badge.svg)](https://github.com/nirium-protocol/nirium/actions/workflows/ci.yml)
[![Security Gate](https://github.com/nirium-protocol/nirium/actions/workflows/security-gate.yml/badge.svg)](https://github.com/nirium-protocol/nirium/actions/workflows/security-gate.yml)
[![npm](https://img.shields.io/npm/v/nirium?label=npm%20nirium)](https://www.npmjs.com/package/nirium)
[![PyPI](https://img.shields.io/pypi/v/nirium?label=PyPI%20nirium)](https://pypi.org/project/nirium/)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue)](./LICENSE)

**Signed receipts for what the ledger can't show, and x402 payments in USDC on Stellar.** Open source and non-custodial: your key signs on your side, and Nirium never holds your funds.

For apps, backends and AI agents. This repository holds the TypeScript and Python SDKs, the CLI, the MCP server, a GitHub Action, agent skills and [more than 40 examples](./examples).

[Website](https://nirium.xyz) · [Docs](https://nirium.xyz/docs) · [Check a receipt](https://nirium.xyz/verify) · [Evidence](./EVIDENCE.md) · [For reviewers](./docs/FOR-REVIEWERS.md) · [Telegram](https://t.me/niriumprotocol) · [Discord](https://discord.gg/gAAznKrSQZ) · [X](https://x.com/niriumprotocol)

## Try it in 30 seconds

Check a real receipt. No install, no account, no key:

```bash
npx -y nirium-cli@latest verify QmZn36Bo99JnzfRGcuTtSbVbcE1WTj7egDdLWtM75eUTTU
```

```text
✔ CID:         MATCH (recomputed from the bytes served by https://nirium.myfilebase.com)
✔ HASH:        MATCH (bea08c9d834051a3...)
✔ SIGNATURE:   VALID (Signed by GAT2WJKATIGTDV3CKQKBIJLTORRF6PXQ5663BEIY3SXLR22TKN2YVAFW)
✅ VERIFICATION PASSED
```

It is an invoice we signed and paid in parts on Stellar mainnet on 20 Dec 2026, as our own test. Your computer did the check: it downloaded the record from IPFS, recomputed the hash and checked the signature. The same check in a browser: [nirium.xyz/verify](https://nirium.xyz/verify?cid=QmZn36Bo99JnzfRGcuTtSbVbcE1WTj7egDdLWtM75eUTTU).

## What it does

- **Audit Trail: signed receipts.** Your app or agent signs a record with its own key and anchors it on IPFS. Later, anyone can check that it hasn't changed and which key signed it.
- **x402 payments, both directions.** Pay for an API in USDC with `initX402()`, or charge for yours with `x402Serve()`. A payment above $1 is refused before signing unless you raise the cap.
- **A policy before signing (experimental).** Your own rule answers ALLOW, DENY or WAIT before any payment is signed, and that answer can go in a receipt.
- **Reporting.** Summaries and CSV exports of the payments and receipts that went through a node.

### What a receipt adds over the ledger

A Stellar payment is already public and can't be changed: anyone can check the payer, payee, asset and amount from the transaction hash. A receipt that only repeats those fields proves nothing new. If everything you want to prove is already in the transaction, link the transaction.

Receipts are for what the ledger doesn't hold:

- **What a policy decided**, including payments it refused and never signed, or held until a person approved them. No transaction exists for those.
- **What a payment was for**: the resource, request or delivery it paid for.
- **Documents and events that never touch the chain**: quotes, accepted terms, approvals, proof of delivery, [an invoice paid in parts](./examples/build-partial-payments), [a refund](./examples/build-refund-receipt), [a record you keep private](./examples/build-private-receipt), [a later correction](./examples/build-correction-receipt) that keeps the original.
- **Which key declared it**, through the ed25519 signature. Whose key it is has to be checked [another way](./docs/DESIGN-FAQ.md#does-a-signature-prove-who-signed).

> **What a receipt proves**
> A receipt proves the record has not changed since it was anchored and which key declared it. It does not prove the content is true. The time shown (`anchoredAt`) is the anchoring node's clock, not a ledger timestamp. A receipt is tamper-evident, not tamper-proof or immutable: anyone can check whether the data still matches its CID, but nothing prevents someone from changing a local copy.

More questions and limits: [design FAQ](./docs/DESIGN-FAQ.md).

## Quickstart: your first receipt

On testnet, with no account and no API key. Needs Node.js 22.12 or newer.

```bash
npm install nirium @stellar/stellar-sdk
```

```js
// receipt.mjs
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

The record is public, so don't put personal data in it: [anchor only its hash](./examples/build-private-receipt) instead. For mainnet, use `https://nirium-agent-mainnet.fly.dev`.

<details>
<summary>The same in Python, or from the terminal</summary>

```python
# receipt.py   (pip install nirium)
import asyncio
from nirium import Agent
from stellar_sdk import Keypair

async def main():
    agent = Agent(api_url="https://nirium-agent.fly.dev")   # testnet
    receipt = await agent.anchor_audit_record(
        record={"order": "A-12", "purpose": "October hosting", "approvedBy": "policy-v1"},
        signer=Keypair.random(),
    )
    print(receipt["cid"])

asyncio.run(main())
```

```bash
npm install -g nirium-cli
nirium config set secretKey        # hidden prompt, stored on your machine
nirium anchor --record '{"order":"A-12","purpose":"October hosting"}' --sign --save receipt.json
```

Any Stellar secret key works, funded or not: [create one](https://lab.stellar.org/account/create).

</details>

## Quickstart: pay for an API

```js
// pay.mjs
import { Agent } from 'nirium';

const agent = new Agent({ baseUrl: 'https://nirium-agent.fly.dev' }); // testnet

agent.initX402({
  secretKey: process.env.STELLAR_SECRET_KEY, // a testnet account that holds test USDC
  network: 'stellar:testnet',
  maxAmountPerPayment: '$1',                 // a higher price is refused before anything is signed
});

const response = await agent.x402Fetch('https://nirium-agent.fly.dev/api/v1/premium/market');
console.log(response.status, await response.json());
```

The first answer is `402 Payment Required`. The SDK signs a transfer of 0.05 test USDC with your key, tries again and gets the data. How to get the account and the test USDC: [pay for an x402 API in 5 minutes](./docs/quickstart-x402.md) ([en español](./docs/es/quickstart-x402.md)).

## Quickstart: charge for your API

```bash
npm install nirium express @x402/express @x402/core @x402/stellar
```

```js
// shop.mjs
import express from 'express';
import { x402Serve } from 'nirium';

const app = express();

app.use('/paid', x402Serve({
  payTo: process.env.PAY_TO,                               // your Stellar address, with a USDC trustline
  routes: { 'GET /report': '$0.02' },
  facilitatorApiKey: process.env.X402_FACILITATOR_API_KEY, // free: channels.openzeppelin.com/testnet/gen
}));

// Runs only after the payment settles.
app.get('/paid/report', (req, res) => res.json({ report: 'your data' }));

app.listen(3000);
```

Your server gets paid in USDC straight from the buyer's account to yours. Nirium is not in the path.

- **Testnet by default.** For real USDC, pass `network: 'stellar:pubnet'` and a [mainnet key](https://channels.openzeppelin.com/gen).
- **Replay protection and rate limits are off by default.** Turn them on with [`guard`](./packages/sdk/README.md#replay-and-rate-limit-guard-optional).
- **Prefer a ready project?** `npx nirium-cli@latest create x402 --name my-paid-api`.

## How a payment works

One paid request, end to end. Every step runs on the client or an independent partner. The policy step and the receipt are optional.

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

## Packages and tools

| | Install | Version | What it is |
|---|---|---|---|
| [TypeScript SDK](./packages/sdk) | `npm install nirium` | [![npm](https://img.shields.io/npm/v/nirium)](https://www.npmjs.com/package/nirium) | Receipts, x402 payments, `x402Serve()`, Reporting |
| [Python SDK](./packages/sdk-python) | `pip install nirium` | [![PyPI](https://img.shields.io/pypi/v/nirium)](https://pypi.org/project/nirium/) | Async client for receipts and x402 payments, plus a LangChain tool (`nirium[langchain]`) |
| [CLI](./packages/cli) | `npm install -g nirium-cli` | [![npm](https://img.shields.io/npm/v/nirium-cli)](https://www.npmjs.com/package/nirium-cli) | Anchor, verify, pay, charge and report from the terminal |
| [MCP server](./packages/mcp) | `npx -y nirium-mcp` | [![npm](https://img.shields.io/npm/v/nirium-mcp)](https://www.npmjs.com/package/nirium-mcp) | The same for Claude, Cursor and any MCP client. Paying is off until you set limits |
| [GitHub Action](./actions/verify-audit-cid) | `nirium-protocol/nirium/actions/verify-audit-cid@main` | | Checks a receipt in CI |
| [Agent skills](./skills) | [nirium.xyz/developers](https://nirium.xyz/developers#skills) | | Receipts, post-quantum receipts and x402 payments, also listed on [skills.stellar.org](https://skills.stellar.org) |
| [Test vectors](./vectors) | | | For writing a receipt verifier in another language |

Does your app sign users in with a social login instead of a raw key? [`nirium-pollar-adapter`](https://github.com/nirium-protocol/nirium-pollar-adapter) connects [Pollar](https://pollar.xyz)'s embedded wallet to these packages.

**Other networks.** The same receipts and pre-sign policy run on other chains, each in its own repo: [Solana](https://github.com/nirium-protocol/nirium-solana), [Avalanche](https://github.com/nirium-protocol/nirium-avalanche), [Base](https://github.com/nirium-protocol/nirium-base), [Arbitrum](https://github.com/nirium-protocol/nirium-arbitrum) and [Project Thruput's Futurenet](https://github.com/nirium-protocol/nirium-thruput). What each one was tested with: [nirium.xyz/networks](https://nirium.xyz/networks).

## Status

| Part | State |
|---|---|
| Audit Trail | On mainnet and testnet. Counts, each labeled with its source: [nirium.xyz/proof](https://nirium.xyz/proof) |
| x402 | On mainnet and testnet. 43 payments settled on mainnet, the last one on 9 Dec 2026 ([tx](https://stellar.expert/explorer/public/tx/74215875d1daefa9686a226a9f7b7445e0092b377751e8604f9aab5aaa7eb918)). All are our own and our integrators' tests; none comes from an external customer yet |
| Reporting | On mainnet and testnet |
| Post-quantum signature on receipts (ML-DSA-65, optional) | Since `nirium` 0.23.0. Tested on testnet and mainnet with our own receipts |
| Receipt extensions v1 (refusal codes, attempt ids, the seller's receipt) | Since `nirium` 0.25.0. Tested on testnet with our own payments ([docs](./docs/receipt-extensions-v1.md)) |
| Policy before signing | Experimental |
| MPP Charge | Testnet only. Use `nirium@0.19.8` until `@stellar/mpp` supports stellar-sdk 17 |
| Treasury and Payouts | Tested only with the team's own funds and discontinued on 30 Nov 2026 |

The hosted nodes ([testnet](https://nirium-agent.fly.dev/health), [mainnet](https://nirium-agent-mainnet.fly.dev/health)) never receive your key. Their uptime is public at [nirium-protocol.github.io/status](https://nirium-protocol.github.io/status).

## Evidence

Every claim, with its network, date and transaction hash, is in [EVIDENCE.md](./EVIDENCE.md), next to what it does not prove. A few to start with:

- **Other teams' code.** Shamba Records, AgentRail and TIA have Nirium in their own repositories, each at a different stage. None is a paying customer yet: [EVIDENCE, section 4](./EVIDENCE.md#4-external-users).
- **Fixes in other teams' repos.** 28 pull requests merged by their own maintainers, among them x402 core and Stellar's MPP and skills repos: [the list](./docs/upstream-contributions.md).
- **What broke and how we fixed it**, including the claims we got wrong: [devlog](./docs/devlog.md).

**Reviewing Nirium?** [Ten minutes of things you can check yourself](./docs/FOR-REVIEWERS.md).

## Examples

Good ones to start with, from [the full list](./examples/README.md):

| I want to | Example |
|---|---|
| Show an invoice was paid in parts | [build-partial-payments](./examples/build-partial-payments) |
| Keep the document private and publish only its hash | [build-private-receipt](./examples/build-private-receipt) |
| See eleven everyday cases: quotes, bookings, tickets | [build-everyday-receipts](./examples/build-everyday-receipts) |
| Give each agent a daily budget | [x402-policy-daily-budget](./examples/x402-policy-daily-budget) |
| Let Claude pay for an API with a cap | [mcp-client-spending-cap](./examples/mcp-client-spending-cap) |
| Charge for an API in Python | [fastapi-x402-seller](./examples/fastapi-x402-seller) |

## Documentation

- [Pay for an x402 API in 5 minutes](./docs/quickstart-x402.md) ([en español](./docs/es/quickstart-x402.md))
- [Verify a receipt by hand](./docs/verify-audit-cid.md), without our tools
- [Anchor from serverless functions](./docs/serverless-audit-waituntil.md)
- [Receipt extensions v1](./docs/receipt-extensions-v1.md): refusal codes, attempt ids and the seller's receipt
- [Design FAQ](./docs/DESIGN-FAQ.md): what a receipt proves and what it doesn't
- API reference: [nirium.xyz/docs](https://nirium.xyz/docs)

## Funding

Nirium received two Instaward grants from the [Stellar Community Fund](https://communityfund.stellar.org) through a regional Stellar Ambassador chapter. Both payments are on Stellar mainnet, linked in [EVIDENCE, section 11](./EVIDENCE.md#11-stellar-community-fund-grants-received-instawards).

## Contributing

Examples, framework adapters, language bindings, docs and tests are welcome: see [CONTRIBUTING.md](./CONTRIBUTING.md). We also publish issues on [Stellar Wave](https://www.drips.network/wave) (Drips), labeled [`Stellar Wave`](https://github.com/nirium-protocol/nirium/issues?q=label%3A%22Stellar+Wave%22). Wave 12 closed on 23 Dec 2026, and the issues still open can be applied for in a later Wave.

## Security

Report vulnerabilities privately: see [SECURITY.md](./SECURITY.md). No outside firm has audited Nirium's code or contracts. Every pull request runs the [Security Gate](./.github/workflows/security-gate.yml).

## Disclaimer

Experimental software. Not financial advice, not an investment product, and no guarantee of yield, dividends or appreciation. XLM and Stellar assets are volatile.

## License

Apache-2.0: see [LICENSE](./LICENSE). You can use, change and share this code and its docs. When you share them, changed or not, keep the license and the credit in [NOTICE](./NOTICE).
