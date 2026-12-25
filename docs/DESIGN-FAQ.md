# Design FAQ

Short answers to the questions people ask most about how Nirium is built, and
where its limits are. For evidence with tx hashes, see
[`EVIDENCE.md`](../EVIDENCE.md). For a ten-minute check, see
[`FOR-REVIEWERS.md`](FOR-REVIEWERS.md).

## What does a receipt prove that the Stellar ledger doesn't?

For the payment itself, nothing. A Stellar transaction already proves who paid
whom, which asset and how much, that the payer authorized it with their
signature, and that it settled in a given ledger at a given time. Nobody can
change it afterwards, and anyone can read it from any node. A classic payment
can also carry a memo: up to 28 bytes of text, or a 32-byte hash. A Soroban
payment, which is how x402 settles on Stellar, can't carry a memo at all; at
most a numeric ID inside a muxed address
([Stellar docs](https://developers.stellar.org/docs/learn/fundamentals/contract-development/contract-interactions/stellar-transaction)).
If that is all you need to prove, link the transaction.

A receipt is for what the ledger doesn't hold:

- **What a payment was for**, beyond what a memo or an ID can say: the
  resource, request or delivery it paid for, e.g. "0.02 USDC paid for
  GET /signals, request r-123, response delivered".
- **A policy decision**, including a payment the agent refused and never
  signed. No transaction exists for that, so the ledger has nothing to show.
  The same goes for one it held until a person approved it. The receipt shows
  what the signer declared, not that no payment happened some other way.
- **Several parties**, each signing its own part with its own key, so a missing
  or out-of-order step can be detected
  ([example](../examples/build-logistics-checkpoints)).
- **Records that never touch the chain**: a partner's exchange-rate quote, the
  evidence behind an escrow release, the invoice or order being paid, which
  version of the terms a user accepted
  ([eleven everyday cases](../examples/build-everyday-receipts)).
- **Private evidence**: only its hash is public. The file stays with you, and
  anyone you give it to can recompute the hash and check it matches
  ([example](../examples/build-private-receipt)).
- **Which key stands behind it**, through an optional ed25519 signature made with
  the declarer's own key. The ledger signature shows which account authorized
  moving the money; the receipt signature shows which key vouches for what is
  said around it. Anyone can check that this key signed it, not Nirium's, and any
  later change shows.

To check a receipt yourself, paste its CID at
[nirium.xyz/verify](https://nirium.xyz/verify). No account needed, and the page
shows what the ledger already proves and what the receipt adds. The page
recomputes the CID in your browser, but checks the signature on our server; for
a check that doesn't depend on our server, run `npx nirium-cli@latest verify <CID>`,
which is open source. Since 4.0.0 it fails a receipt that carries no signature,
unless you pass `--allow-unsigned`.

## Then why make a receipt for a plain payment?

To link the transaction to the record it settles: the order, invoice or
request ID that only the seller holds. With that link you can find a
settlement that matches no record, or a record that was never paid. That
reconciliation is on our roadmap and not built yet:
`GET /api/reporting/reconcile` only compares totals for Nirium's own account.

## Is the receipt part of the payment?

No. Anchoring is a separate call (`anchorAuditRecord()` in the SDK,
`POST /api/audit/log` over HTTP) that you make when you choose, usually after
the payment settles. The payment never waits for it, and if the call fails
the payment has already happened. Nothing about receipts is required to pay or
to get paid. Anchoring is free and rate-limited during the beta, and needs no
API key.

## What exactly gets stored?

A small JSON document, pinned to IPFS, where anyone with the CID can read it. It
holds a SHA-256 hash, the tag, the network, the time our node received it and,
if you signed, your public key and signature.

You choose what goes in: only the hash, or also the record itself (`record`, up
to 8 KB), which is then public. We ask integrators to send a hash when the data
is private: nobody can guarantee that something is deleted from IPFS (anyone
with the CID may have kept a copy), so raw personal data could outlive any
erasure request. The hash of a short record can be guessed by trying values, so
the SDK's `sealRecord()` adds a random nonce before hashing.

A receipt is an integrity seal: it shows the record hasn't changed since it
was anchored and, if signed, which key declared it. It does not prove the
record is true, and it is not notarization or legal proof.

## Does a signature prove who signed?

No. It proves which key signed. Anyone can create a key, write another
company's name in the record and sign it: the signature is valid and the record
is still false. `agent.id` is only a label. The signature doesn't cover it and
nobody checks it.

If it matters whose key it is, open the receipt on
[nirium.xyz/verify](https://nirium.xyz/verify) and type the company's website.
The page looks for the key in that site's `stellar.toml`
([SEP-1](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0001.md)).
You type the site because a forger would put their own in the receipt. A match
means the site claims the key, not that the record is true, so make sure it's
the company's real site.

If the company doesn't publish its keys, ask for the key through a channel you
already trust and compare it with the one on the receipt. The CLI doesn't do
this lookup.

## What about quantum computers?

A receipt is kept for years, and a large quantum computer could one day forge its
ed25519 signature. Since 4 Dec 2026 a receipt can carry a second signature over
the same statement with ML-DSA-65 (NIST FIPS 204). It is optional. The signer
first registers the hash of that key on their own Stellar account, and
`nirium verify --require-pq` passes only if it is the first key that account
registered and it was registered before the receipt.

This protects the receipt, not the payment: an ordinary Stellar payment is still
signed with ed25519. The mainnet receipts of this kind in
[`EVIDENCE.md`](../EVIDENCE.md) are our own self-tests. How to use it:
[`packages/sdk/README.md`](../packages/sdk/README.md#post-quantum-signature-preview).

## What if a receipt was wrong?

It can't be edited, so you anchor a second one that names the first by CID and
hash, says what changed and why, and is signed with the same key. Both stay
visible ([example](../examples/build-correction-receipt)). The limit: someone
who holds only the first CID can't tell that a correction exists, so the issuer
has to share the whole chain.

## What if Nirium goes away?

Receipts stay checkable without us. The record lives on IPFS under its CID,
the hash can be recomputed from the original, and the signature can be
checked with the signer's public key. `nirium verify` (open source) reads from
a dedicated Filebase gateway and falls back to Pinata, ipfs.io and dweb.link.
What would stop is new anchoring through our API.

One limit: a document stays on IPFS only while someone pins it. Today we pin
every receipt on Pinata and send a second copy to Filebase. On 21 Nov 2026 that
second copy was not yet active, because Filebase's pinning API needs a paid plan
and the account was on the free one. On 24 Dec 2026, `GET /api/audit/info` on the
mainnet node showed the Filebase copy active, with the last copy accepted that
day. On testnet we don't make a second copy. The endpoint counts from the node's
last restart, so it says `active: false` until the next mainnet receipt is copied.

So keep your own copy. The anchor response includes the exact `document` that
was pinned; `nirium anchor --save receipt.json` writes it for you. The CID is
the hash of those bytes, so `nirium cid receipt.json --expect <CID>` (or
`receiptCid()` / `receipt_cid()` in the SDKs) shows it is the original, and
`ipfs add --cid-version=0 receipt.json` puts it back on IPFS with the same CID,
even if every pin we pay for disappears.

## Does Nirium hold funds or keys?

No. The client signs every payment with its own key, independent partners
settle, and Nirium never holds client funds or a key that can move them.

## Does the pre-sign policy decide for the user?

No. The hook (experimental since 0.16.0) asks *your* policy, in your process,
before anything is signed. DENY or WAIT means nothing is signed. Nirium is
never the policy owner and never answers ALLOW or DENY for someone else's
payment. It is in the TypeScript SDK and, since 0.12.9 (22 Nov 2026), in the
Python SDK. Its real scope and what it does not cover are in
[`packages/sdk/README.md`](../packages/sdk/README.md#pre-sign-policy-hook-experimental)
and [`packages/sdk-python/README.md`](../packages/sdk-python/README.md#pre-sign-policy-hook).

## Who checks receipts today?

Honestly, few people yet.

Outside the team:

- TIA anchored eight signed receipts on mainnet with its own keys, for its own
  integration tests.
- Shamba Records signed two loan records on testnet with its own key.
- holistis, an outside reviewer, checked two receipts with their own code,
  without our tools, on 19 Nov 2026.
- Aldo Hernández published a scoped review of the post-quantum check on 7 Dec
  2026. He also signed a letter of intent with us, and he says it is not a formal
  audit.

Counted as team activity, not outside use: AgentLedger ran the pre-sign hook on
mainnet on 18 Nov 2026 and anchored five signed receipts for its decisions, but
its founder has worked with Nirium part-time since October 2026. We also ran an
escrow pilot ourselves on testnet, on Trustless Work's public contracts: it
released the milestone with valid evidence and not the one with tampered evidence.

All of it is listed with hashes in [`EVIDENCE.md`](../EVIDENCE.md).
We don't have organic third-party verification at scale, and we say so rather
than imply it.
