# Receipt extensions (v1)

Optional fields for Audit Trail records of x402 payments and of the decisions a policy took about
them. The ideas, codes and formulas are the same on every chain Nirium runs on
([Solana](https://github.com/nirium-protocol/nirium-solana), [Base](https://github.com/nirium-protocol/nirium-base),
[Arbitrum](https://github.com/nirium-protocol/nirium-arbitrum), [Avalanche](https://github.com/nirium-protocol/nirium-avalanche)).
On Stellar a record is free-form: you decide what goes in it. So a record that follows this document
says so:

```json
"ext": "nirium-receipt-extensions-v1"
```

Everything here is inside `record`, covered by `content_sha256` and by the signer's signature. A
record without `ext` is exactly what it was before, and its fields mean what its author says, even if
one is called `seller` or `response`.

A verifier that knows these extensions checks each one that is present. A malformed one makes the
receipt INVALID.

## 1. Canonical form: RFC 8785 (JCS)

`canonical(record)` is the JSON Canonicalization Scheme of [RFC 8785](https://www.rfc-editor.org/rfc/rfc8785):
keys sorted by UTF-16 code units, no whitespace, numbers and strings serialized as ECMAScript
`JSON.stringify` writes them. This is what Nirium receipts have always used; it is now stated and
tested against the RFC's published vectors.

On Stellar `content_sha256` is the sha256 of `JSON.stringify(record)`. A record with `ext` MUST already
be in canonical order, so both give the same bytes; the builders do this, and the verifier checks it.

A producer or verifier MUST refuse to canonicalize, instead of guessing, when the value has:

- a number that is not finite (`NaN`, `Infinity`);
- a string or key with a lone surrogate (not valid Unicode);
- a value that JSON cannot carry: `undefined` (inside an array), a function, a symbol, a `bigint`.

Amounts stay decimal strings of base units, so no amount ever depends on number formatting.

## 2. Attempt identity (`attempt`)

One id for one payment attempt, the same in the decision receipt and in the payment receipt that
follows it, so a reader can join "the policy allowed this" with "this transfer settled it", or see
that a refused attempt never settled.

```
attempt = sha256_hex( canonical({ amount, asset, from, network, nonce, resource, to }) )
```

The seven values are the ones the payer's key authorized: base-unit amount (string), token contract,
payer, CAIP-2 network, the nonce of the Soroban authorization (decimal string), the paid URL, and the
payTo address. They are taken from what the policy decoded from the authorization, never from what the
seller said.

- Decision record: `record.intent.attempt`, recomputed from `record.intent`.
- Payment record: `record.payment.attempt`, recomputed from `record.payment`.

A record with `ext` is one payment (`payment`) or one decision (`intent` and `decision`), and its
`attempt` is required. `payment.tx` is the hash of the settled transaction, as the signer declares it:
whether it exists and moved that amount is read on the ledger, not here.

## 3. Refusal codes (`decision.code`)

A decision receipt for `DENY` or `WAIT` MAY carry one code from this closed list. Free text stays in
`decision.reason`; the code is what software reads.

| Code | Outcome | Evidence class | Meaning |
|---|---|---|---|
| `ASSET_NOT_ALLOWED` | DENY | `policy` | The token is not on the payer's allowlist |
| `PAYTO_NOT_ALLOWED` | DENY | `policy` | The destination is not on the payer's allowlist |
| `PAYTO_MISMATCH` | DENY | `external` | The seller publishes payout proofs and this payTo is not in them (§5) |
| `FEE_PAYER_NOT_ALLOWED` | DENY | `policy` | The fee payer is not an allowed facilitator |
| `AMOUNT_OVER_LIMIT` | DENY | `intent` | The amount is above the payer's per-payment limit |
| `NEEDS_APPROVAL` | WAIT | `intent` | The amount needs a person to approve it |
| `OTHER` | DENY or WAIT | `policy` | Anything else; see `reason` |

Evidence class says what a reader needs to check the refusal:

- `intent`: the fields in `record.intent` together with the payer's stated limit;
- `policy`: the payer's own configuration, which the receipt does not contain;
- `external`: something the policy fetched from a third party; `record.decision.evidence` says what
  and when (§5).

The verifier checks that the code is on the list and that it matches the outcome (`NEEDS_APPROVAL`
only with `WAIT`, every other code except `OTHER` only with `DENY`). Other outcomes (`EXPIRED`,
`UNBOUND`, `TIMEOUT`...) are already codes and carry no `code`.

## 4. The seller's receipt (`seller`)

When the seller returns a signed receipt of the x402 Offer and Receipt extension
(`SettlementResponse.extensions["offer-receipt"].info.receipt`), the payer can bind it into its own
payment receipt:

```json
"seller": { "format": "jws", "sha256": "<sha256 hex of canonical(receipt object as received)>" }
```

`format` is copied from the seller's receipt (`jws` or `eip712`). The payer's receipt then says, in
the payer's name, "for this transfer the seller gave me this receipt". The two compose: the seller's
says it delivered, ours says who paid, which transfer, and why.

Given the seller's receipt object, a verifier checks:

1. `sha256(canonical(receipt)) == seller.sha256` and `receipt.format == seller.format`;
2. from its payload (the `payload` object for `eip712`, the decoded middle part of the JWS for `jws`):
   `network == payment.network`, `payer == payment.from`, `resourceUrl == payment.resource`, and `transaction == payment.tx` when the seller filled it in.

It does **not** check the seller's signature or whether the seller's key was authorized: that needs
the seller's key resolution (the extension's §4.5), and is the job of the x402 verifier
(`@x402/extensions`). Results say so.

Without the seller's receipt object, the reference is reported as present and not checked.

## 5. Payout proofs before signing (`PAYTO_MISMATCH`)

The payer's policy can check that the payTo of a 402 is one the seller publishes, following the
draft [x402 Payout Proofs](https://github.com/x402-foundation/x402/issues/4320) (version
`x402payto1`). Not a standard yet; supported here because it catches a hijacked endpoint that
redirects payments, and it never blocks a seller who publishes nothing.

Sources, for the exact host of the paid URL:

- DNS TXT at `_x402-payto.<host>`, through DNS over HTTPS;
- `https://<host>/.well-known/x402-payto.json`, no redirects, at most 64 KB, at most 20 entries.

When DNS has any proof, only DNS counts. Only proofs in the payTo's chain family count (the CAIP-2
namespace; `n` / `namespace` in the proof; a `0x` address with 40 hex digits is `eip155`).

| Outcome | Policy |
|---|---|
| `verified` | The payTo is listed: continue with the other rules |
| `mismatch` | Proofs in that family exist and the payTo is not in them: `DENY`, code `PAYTO_MISMATCH` |
| `forwarded`, `absent`, `malformed`, `unchecked` | No verdict: continue with the other rules |

A `mismatch` decision receipt records `decision.evidence`:

```json
"evidence": { "check": "x402payto1", "fetchedAt": "<ISO-8601 UTC>", "host": "<host>", "source": "dns | site" }
```

A host that serves 402s for others (a relay) may list those payees in its file under `forwarded`, signed
(EIP-191) by a wallet it proves at the deciding level. A payTo in a valid list reads `forwarded`: no
verdict, as for `absent`, and never `verified`. A list that is unsigned, over 256 addresses, signed for
another domain or by an unproven wallet is ignored, and the result says why (`forwardedList`).

Signatures in proofs are checked for `0x` addresses and reported with the result, but never change the
outcome, as the draft says. The draft does not define one for Stellar addresses, so there it is
`unverifiable`. The proof still counts: it binds through whoever controls the domain.

Limits of this version: the exact host only (no parent domains, no Public Suffix List, so a proof
published only on a parent domain reads `absent`), no history (`hold` is not applied, so `held` is
never reported). The check is off unless the payer turns it on. Checked on 16 Dec 2026 against the 24 cases of the
draft's own vectors (`docs/payout-proof-vectors.json` 1.1.0 in benmcalillycreative/x402-trust-board):
the same outcome, level and forwarded-list status in all of them. That file is not copied here.

## 6. What the payer received (`response`)

```json
"response": { "sha256": "<sha256 hex of the response body bytes>" }
```

The body as the client read it, after any content coding was removed. It makes the receipt say
"I paid for this and received these bytes". Given the body, a verifier recomputes the hash. It does
not say the content was correct; it says what arrived.

## Where each one goes

| Field | Payment receipt | Decision receipt |
|---|---|---|
| `attempt` | `record.payment.attempt` | `record.intent.attempt` |
| `code`, `evidence` | | `record.decision.code`, `record.decision.evidence` |
| `seller` | `record.seller` | |
| `response` | `record.response` | |

## Conformance vectors

`vectors/` holds documents with the verdict each one must get from the offline checks (hash, signature,
the extensions above), and the RFC 8785 vectors. Any implementation can run them;
[`vectors/README.md`](../vectors/README.md) says how.

## In this repository

| Piece | Where |
|---|---|
| Building the records | `x402DecisionRecord()`, `x402PaymentRecord()`, `sellerReceiptOf(response)` in the SDK (`packages/sdk/src/receipt-extensions.ts`) |
| Checking them | `checkReceiptExtensions()` in the SDK, `nirium verify <cid>` in the CLI, and the [verify-audit-cid](../actions/verify-audit-cid) Action |
| Payout proofs | `withPayToProof(policy)` and `checkPayToProof()` (`packages/sdk/src/payto-proof.ts`) |
| Refusal codes | `code` and `evidence` in what your policy returns (`X402PolicyDecision`) |

The Python SDK anchors these records like any other, but has no builder or checker for them yet.
