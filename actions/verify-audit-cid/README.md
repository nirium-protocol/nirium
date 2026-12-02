# Verify Nirium Audit CID Action

This action verifies a Nirium audit document fetched from IPFS. It recomputes
`SHA-256(JSON.stringify(doc.record))`, compares that value to
`content_sha256`, and verifies an optional Stellar Ed25519 agent attestation
over `nirium-audit-v1:<content_sha256>`.

The action does not call a Nirium API. The CID and gateway are the only network
inputs.

## Usage

```yaml
jobs:
  verify-audit:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: nirium-protocol/nirium/actions/verify-audit-cid@main
        id: audit
        with:
          cid: QmSSZdtt3dQ8BqUm62zrKQ85E4BUHYiVfvDgZmHfJsqU1U
          require-signature: "true"   # recommended when your receipts are always signed
      - run: test "${{ steps.audit.outputs.verified }}" = "true"
```

With no `gateway` or `gateways` input set, the action tries a default
fallback list in order: Filebase's dedicated gateway, then `ipfs.io`, then
`dweb.link`, moving to the next one on any HTTP error or timeout. This
fixes #185: a single shared public gateway (the old sole default,
`ipfs.io`) rate-limits under load and returns `429`, which failed
verification even for a perfectly healthy CID.

## Inputs

| Name | Required | Default | Description |
| --- | --- | --- | --- |
| `cid` | yes | | IPFS CID for the Nirium audit JSON document. |
| `gateway` | no | (unset) | A single IPFS gateway, overriding the default fallback list. Values ending in `/ipfs` or `/ipfs/` are used directly. |
| `gateways` | no | (unset) | Comma- or newline-separated list of gateways to try in order. Ignored if `gateway` is set. Defaults to `https://nirium.myfilebase.com/ipfs/,https://ipfs.io/ipfs/,https://dweb.link/ipfs/` when both are unset. |
| `require-signature` | no | `false` | When `true`, the document only verifies with a valid agent signature. Leave it off and an unsigned record verifies on its hash alone, so a record that was changed, re-hashed and stripped of its signature also verifies. Turn it on when your receipts are always signed. |
| `fail-on-error` | no | `true` | When `true`, failed verification marks the step failed. |

## Outputs

| Name | Description |
| --- | --- |
| `verified` | `true` when no check failed and at least one check actually passed: the recomputed record hash (record mode) or a valid agent signature. A hash-only document without a signature is never `verified`. Read it together with `signature_valid`: in record mode an unsigned document can pass on its hash alone, which says the record matches its hash, not who declared it. With `require-signature: true`, `verified` also requires a valid signature. |
| `cid_match` | `true` when the bytes the gateway served recompute to the requested CID. A gateway whose bytes do not match is skipped; if none matches, `verified` is `false`. |
| `hash_match` | `true` when the recomputed record hash matches `content_sha256`. For a hash-only document (see `hash_only`) this is trivially true, since there is no `record` to recompute against. |
| `hash_only` | `true` when the document has no `record` field (anchored by hash alone, e.g. via `/api/audit/log` without a record body). The evidence itself was never sent to Nirium; only the signature check (below) proves the signer attested to the declared hash. |
| `signature_valid` | `valid`, `invalid`, or `absent`. |
| `signer` | Stellar `G...` public key from the agent block, when present. |
| `content_sha256` | Recomputed SHA-256 hash of `doc.record`, or the document's own declared hash when `hash_only` is `true`. |
| `cid` | Echo of the `cid` input. |
| `gateway` | Gateway used for the fetch. |
| `error` | Error detail when fetch or verification fails. |

## Verification model

The action intentionally reconstructs the signed statement from the recomputed
record hash. It does not trust embedded `valid` or `agent.statement` fields,
which prevents statement-substitution attacks where a valid old signature is
reused after the audit record is changed.

**Hash-only documents** (no `record` field, produced by `/api/audit/log`
without a record body) have nothing to recompute a hash against - the
caller's evidence never touches Nirium, only its hash does. For these, the
action verifies the signature directly over the document's own declared
`content_sha256`, and reports `hash_only: true` so callers can tell the two
cases apart. The signature proves the signer attested to that exact hash, so
a hash-only document without a valid signature is reported as not verified:
there is nothing left to check.

**The gateway is not trusted.** The action recomputes the CID from the bytes
each gateway serves (CIDv0, one UnixFS block, as the Nirium node pins every
document) and only reads a document whose bytes match the CID it asked for.
A gateway that serves anything else is skipped and the next one is tried;
`cid_match` reports the result. Only `Qm...` CIDs, the kind the node returns,
are accepted. What this action cannot verify, in
either mode, is whether the declared hash matches evidence you have not
shown it - that comparison only the holder of the original evidence can
make, by hashing it themselves and comparing.
