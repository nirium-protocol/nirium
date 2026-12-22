# Conformance vectors

Test data for anyone who writes or checks Nirium records in another language.
What the fields mean: [docs/receipt-extensions-v1.md](../docs/receipt-extensions-v1.md).

## `jcs/`: canonical form

The six published RFC 8785 vectors (`input/*.json` must canonicalize to the exact bytes of
`output/*.json`). See [jcs/README.md](jcs/README.md) for where they come from.

## `receipts/`: records and their verdict

One case per file:

```json
{
  "id": "p04-seller-jws",
  "kind": "payment",
  "expect": "valid",
  "description": "what the case tests",
  "inputs": { "sellerReceipt": { }, "responseBody": "text, as UTF-8 bytes" },
  "doc": { }
}
```

- `kind`: `payment` or `decision`.
- `expect`: the verdict of the offline checks: `content_sha256`, the ed25519 signature over
  `nirium-audit-v1:<content_sha256>`, and the extensions. The transaction in them is made up.
- `inputs`: what the verifier is given besides the document.
- Every `invalid` case changes one thing and fails one check, for the reason in `description`.

The signer is a test key whose seed is public on purpose: `sha256("nirium receipt vectors: payer")`.
Seller receipts carry placeholder signatures: the vectors never test the seller's own signature.
`d04-signed-joins-payment` and `p01-payment` describe the same attempt.

## Running them

```bash
cd packages/sdk && npm run build && npm test
```

The CLI and the verify-audit-cid Action run the same files in their own tests.
`packages/sdk/test/helpers/vectors-build.mjs` writes them; the SDK test fails if they differ.
