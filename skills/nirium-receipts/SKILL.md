---
name: nirium-receipts
description: >-
  Create and verify signed receipts with Nirium's Audit Trail: record what
  a payment or action was for, who approved it and which key declared it,
  anchor it to IPFS, and let anyone check it with one command and no
  account. Covers public records, hash-only anchors for private files,
  sealed private records, verification, and what a receipt does not prove.
  Use when the user wants a verifiable receipt, an audit log for an app,
  backend or AI agent, proof that a file has not changed since a date,
  evidence behind a Stellar payment (invoice, delivery, refund, approval),
  or has a Nirium receipt CID to check.
license: Apache-2.0
metadata:
  homepage: https://nirium.xyz
  repository: https://github.com/nirium-protocol/nirium
---

# Nirium receipts: record what the ledger doesn't hold

A Stellar payment already shows who paid, who received, how much and when. It does
not show what the payment was for, who approved it, or which document it was based
on. A Nirium receipt holds that part: a small JSON record, or only the sha-256 of a
file, signed with the declarer's own Stellar key and pinned to IPFS. Changing one
byte makes verification fail.

Apps, backends and AI agents can all use it. Anchoring is free during beta and
rate-limited. No API key is needed.

## When to use it

| The user wants | Use a receipt? |
|---|---|
| To show what a payment was for, or who approved it | Yes |
| To show later that a file or contract has not changed | Yes, anchor its hash |
| To log a decision, including a payment that was refused | Yes, the ledger has no trace of it |
| To show that a payment happened, and its amount | No. Link the Stellar transaction |
| To show that a statement is true | No. A receipt shows which key declared it, not that it is true |

## Rules for the agent

1. **Never put personal or confidential data in `--record` or `record`.** It becomes
   public on IPFS and nobody can guarantee its deletion. Use a hash or a sealed record.
2. **Never print, log or commit a secret key.** The commands below read it from an
   environment variable. Signing happens locally: only the public key and the
   signature are sent.
3. **Start on testnet.** It is the CLI default. Ask the user before anchoring on mainnet.
4. **Put what matters inside the record.** `--tx`, `--tag`, `txHash`, `tag` and
   `network` are metadata outside the hash and the signature, so they prove nothing.

## Create a receipt from the terminal

Needs Node.js 22.12 or later. `AGENT_SECRET` holds the Stellar secret key of whoever
declares the record. Signing sends no transaction, so the account needs no balance.

A file, without uploading it (only its sha-256 leaves the machine):

```bash
npx nirium-cli@latest anchor --file invoice.json --sign --key-env AGENT_SECRET --save receipt.json
```

A small public record, up to 8 KB:

```bash
npx nirium-cli@latest anchor --record '{"order":"A-12","purpose":"October hosting"}' --sign --key-env AGENT_SECRET
```

Both print a CID, the receipt's identifier. Keep the original file: without it nobody
can compare the hash. Keep `receipt.json` too, because IPFS serves a receipt only
while someone pins it.

For mainnet, add `--url https://nirium-agent-mainnet.fly.dev`.

## Create a receipt from code

```bash
npm install nirium @stellar/stellar-sdk
```

```ts
import { Keypair } from '@stellar/stellar-sdk';
import { Agent } from 'nirium';

const signer = Keypair.fromSecret(process.env.AGENT_SECRET!);
const agent = new Agent({ apiKey: '', baseUrl: 'https://nirium-agent.fly.dev' }); // testnet

const receipt = await agent.anchorAuditRecord({
  record: { order: 'A-12', purpose: 'October hosting', approvedBy: 'policy-v1' },
  signer,
  signerId: 'my-agent',
});
console.log(receipt.cid, receipt.attestedBy);
```

### Private data

The bare hash of a short record can be guessed by trying likely values.
`sealRecord()` adds a random nonce, so only someone who is given the record can match it:

```ts
import { sealRecord, verifyRecordChain } from 'nirium';

const sealed = sealRecord({ order: 'A-12', customer: 'kept private' }, { chain: true });
await agent.anchorAuditRecord({ hash: sealed.sha256, signer });
// Store sealed.record yourself. Whoever you give it to can check it:
verifyRecordChain([sealed.record], [sealed.sha256]); // { ok: true, problems: [] }
```

To link several steps, pass `{ after: previous }` to the next `sealRecord()`.

## Verify a receipt

No account, and no call to Nirium's API:

```bash
npx nirium-cli@latest verify <cid> --evidence invoice.json
```

It recomputes the CID from the downloaded bytes, compares the hash with the file, and
checks the signature. It exits `0` when everything passes and `1` when anything fails,
so it works in CI. Add `--json` for machine-readable output. In a browser, open
`https://nirium.xyz/verify?cid=<cid>`.

**For a hash-only receipt, always pass `--evidence <file>` or `--hash <hex>`.** Without
one, the command checks the receipt but has nothing to compare it with.

After it passes, check that the signing key belongs to who you expect. A valid
signature says which key signed, not who owns it.

## Common mistakes

| What happens | Why | Fix |
|---|---|---|
| `HASH: MISMATCH` on a file that looks the same | The hash covers exact bytes: reformatting, key order or a final newline changes it | Compare the original file, untouched |
| `verify` fails on a receipt with no signature | Signatures are required by default | Sign it, or use `--allow-unsigned` to check integrity only |
| The order id is in `--tag` and proves nothing | `--tag` is outside the signature | Put it inside `--record` |
| CID not found right after anchoring | IPFS has not propagated it yet | Try again, or pass your own `--gateway` |

## What to tell the user

- A receipt is **tamper-evident**: a change shows. It does not stop anyone from
  making the change.
- It shows that a key declared something. It does not show that it is true.
- `anchoredAt` is written by the node, not by the ledger. If the date has to stand on
  its own, also put the hash in a Stellar transaction.
- It is not legal, tax or notarial certification.

## Reference

- Working examples (refund, delivery, partial payments, private receipt and more):
  [examples/](https://github.com/nirium-protocol/nirium/tree/main/examples)
- Verify by hand, without Nirium's tools:
  [docs/verify-audit-cid.md](https://github.com/nirium-protocol/nirium/blob/main/docs/verify-audit-cid.md)
- Fields for x402 payments and refusals:
  [docs/receipt-extensions-v1.md](https://github.com/nirium-protocol/nirium/blob/main/docs/receipt-extensions-v1.md)
- Add a post-quantum signature to a receipt: the
  [`nirium-post-quantum-receipts`](https://github.com/nirium-protocol/nirium/blob/main/skills/nirium-post-quantum-receipts/SKILL.md) skill
- Charge for an API over x402: the
  [`nirium-agentic-payments`](https://github.com/nirium-protocol/nirium/blob/main/skills/nirium-agentic-payments/SKILL.md) skill
