---
name: nirium-post-quantum-receipts
description: >-
  Add a post-quantum signature (ML-DSA-65, NIST FIPS 204) to a Nirium
  receipt on Stellar, register the key on the signer's own account, and
  verify it from the terminal, from code or in a Soroban contract. Use
  when the user wants signed records, receipts or documents that stay
  verifiable if ed25519 is broken, asks to check a post-quantum signature
  over data (not a transaction) on Stellar, or needs --require-pq to pass.
  Not for post-quantum accounts or payments: use the official
  stellar-post-quantum skill for those.
license: Apache-2.0
metadata:
  homepage: https://nirium.xyz
  repository: https://github.com/nirium-protocol/nirium
---

# Post-quantum signatures on Nirium receipts

A receipt may be read years after it was signed. Its ed25519 signature is the part a
large quantum computer could one day forge. This adds a second signature, ML-DSA-65,
over the same statement.

**It protects the receipt, not the payment.** The payment is still signed with the
account's own key. To make an account sign transactions with ML-DSA, use the official
[`stellar-post-quantum`](https://github.com/stellar/stellar-dev-skill/tree/main/skills/stellar-post-quantum) skill.

If the user has never made a receipt, start with
[`nirium-receipts`](https://github.com/nirium-protocol/nirium/blob/main/skills/nirium-receipts/SKILL.md).

## The rule that makes it work

A second signature alone is not enough. Whoever breaks the ed25519 key could attach an
ML-DSA key of their own and sign a false receipt.

So the signer registers their ML-DSA key on their own Stellar account while ed25519 is
still safe, and **only the first key an account registers counts**. A verifier accepts
the post-quantum signature only if:

1. it is valid over the same statement as the ed25519 signature;
2. its key is the first one that account registered; and
3. it was registered before the receipt was anchored.

Tell the user before registering: **losing the seed cannot be fixed on that account.**
A replacement key will not count.

## Do it from the terminal

Needs Node.js 22.12 or later. `AGENT_SECRET` holds the Stellar secret key of the
signer. Registering is a transaction, so that account must exist and pay the fee.

```bash
npx nirium-cli@latest pq keygen      # once: creates the key, never prints the seed
npx nirium-cli@latest pq register --network stellar:testnet --key-env AGENT_SECRET   # once
npx nirium-cli@latest anchor --file invoice.json --sign --key-env AGENT_SECRET --pq
npx nirium-cli@latest verify <cid> --require-pq --horizon https://horizon-testnet.stellar.org --evidence invoice.json
```

`pq keygen` stores the seed in `~/.niriumrc.json` (mode 600). Have the user back up that
file before registering. Never print it or commit it.

A receipt that passes shows both lines:

```
✔ PQ SIGNATURE: VALID (ML-DSA-65, NIST FIPS 204, same statement)
✔ PQ KEY:      REGISTERED by G... on <date>, before the anchor (tx ...)
```

**Always pass `--horizon` for the network you expect.** Without it, `verify` looks up the key on the
network named in the receipt, and that field is not signed. A forger who breaks ed25519 could
register a key on testnet and label the receipt testnet. For mainnet:
`--horizon https://horizon.stellar.org`.

**Mainnet:** ask the user first. Register with `--network stellar:pubnet --yes-mainnet`
and anchor with `--url https://nirium-agent-mainnet.fly.dev`. The entry locks one base
reserve of the account's own XLM until it is removed.

## Do it from code

With a key that is already registered:

```ts
import { Keypair } from '@stellar/stellar-sdk';
import { Agent, pqKeygen, checkPqKeyRegistration } from 'nirium';

const signer = Keypair.fromSecret(process.env.AGENT_SECRET!);
const pqSigner = pqKeygen(Buffer.from(process.env.PQ_SEED!, 'hex')); // 32-byte seed, 64 hex chars

const { status } = await checkPqKeyRegistration(signer.publicKey(), pqSigner.publicKey, {
  horizonUrl: 'https://horizon-testnet.stellar.org',
});
if (status !== 'first') throw new Error(`This key does not count: ${status}`);

const agent = new Agent({ apiKey: '', baseUrl: 'https://nirium-agent.fly.dev' }); // testnet
const receipt = await agent.anchorAuditRecord({
  record: { order: 'A-12', purpose: 'October hosting' },
  signer,
  pqSigner,
});
console.log(receipt.cid, receipt.pqAttested); // true
```

To register from code, add `pqKeyRegistrationOperation(publicKey)` to a transaction the
account signs. Only public keys and signatures are sent to the node.

## Check it inside a Soroban contract

Since Protocol 30 (CAP-87) a contract can verify ML-DSA natively, over any bytes.
[`pq-receipt-check`](https://github.com/nirium-protocol/nirium/tree/main/contracts/pq-receipt-check)
does it for receipts, so another contract can depend on one:

```
verify_receipt(public_key: BytesN<1952>, content_sha256: BytesN<32>, signature: BytesN<3309>) -> BytesN<32>
```

- It builds the signed statement itself, so a caller cannot pass a different message.
- It traps on a bad signature. On success it returns the key id (sha-256 of the public key).
- **It does not check who owns the key.** A contract cannot read an account's history,
  so compare the returned key id with the account's first registration, or store the
  expected key id in your own contract.

It has no storage, admin or upgrade path, and no external audit. Mainnet:
`CCQQ2G3Q4SAJ5QSC3Z754HGGGQ72F6T5T27IILN3VES3WTATN2HRTFVX`. Testnet:
`CBQKCPCCGJ2OTGLUZ5XTKIRFJ3UHITDKMOUGOUKKKUT4O3X5CDFXAGC2`.

## Format

| Field | Value |
|---|---|
| Algorithm | ML-DSA-65, pure, empty context |
| Signed statement | `nirium-audit-v1:<content_sha256, lowercase hex>` |
| `pq` block | `{ "alg": "ml-dsa-65", "key": "<base64>", "signature": "<base64>" }`, next to `agent` |
| Sizes | public key 1,952 bytes, signature 3,309 bytes |
| Registration | `manage_data`, name `nirium-pq-v1`, value sha-256 of the public key |

## Common mistakes

| What happens | Why | Fix |
|---|---|---|
| "registered a different post-quantum key first" | Another key was registered on that account before | Sign with the first key |
| "No post-quantum signature (pq) in this receipt" | It was anchored without `--pq` | Anchor a new receipt. An existing one cannot be changed |
| The node rejects `pq` | It needs an ed25519 signature next to it | Add `--sign`, or `signer` in code |
| `NOT REGISTERED` with a valid signature | The key is not registered on the network `--horizon` points to | Check that it is the network you expect. If it is, do not accept the receipt |
| `checkPqKeyRegistration` throws | The history is too long to read, or Horizon failed | Treat it as unknown, never as valid |

## What to tell the user

- Say "this receipt carries a post-quantum signature". Do not say the payment or the
  account is quantum-safe.
- The first-key rule relies on reading the account's full history from Horizon.
- Published runs are Nirium self-tests. Try one:
  `npx nirium-cli@latest verify QmS3gaAiADPXit864n38qy2sBQpW1NmSuARxQvg6X4jEtf --require-pq --horizon https://horizon.stellar.org`

More: [how it works](https://nirium.xyz/blog/post-quantum-receipts-stellar).
