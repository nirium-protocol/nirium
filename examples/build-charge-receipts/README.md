# One receipt per charge, for an x402 batch-settlement seller

A seller that settles x402 payments through a prepaid `batch-settlement`
facilitator, such as [Fermah Pay](https://git.fermah.xyz/fermah-xyz/fermah-pay-stellar),
knows at `/settle` time what each charge paid for: the resource URL and the
request it served. The charge itself doesn't keep that. On-chain a charge
is owner, charge id, amount and outcome, and the gateway's charge record has
no resource either ([fermah-pay-stellar#87](https://github.com/fermah-xyz/fermah-pay-stellar/issues/87)).

This example issues one signed record per charge, so every charge can answer
"what was this for?":

- **Inside the record:** network, scheme, `payTo`, asset, amount, payer, the
  commitment, `chargeId` and `contractChargeId`, the resource URL, and the
  request served (method, path, and optional sha-256 of the body and the
  response). Everything a dispute needs is in the signed record, not next to it.
  The record also carries `resourceAssertedBy: "seller"`: the resource and the
  request are the seller's statement, because neither the gateway nor the
  chain stores them.
- **Signed by the seller's own key:** `nirium-audit-v1:<sha256(JSON.stringify(record))>`,
  the statement the Nirium node checks. Anyone can verify it without trusting
  the seller, the facilitator or Nirium.
- **One per charge:** only the first successful `/settle` of a commitment gets
  a receipt. A `replayed` answer is the same charge again.
- **Refuses an incomplete receipt:** no `resource.url`, no `chargeId`, or a
  settle answer for another commitment throws instead of anchoring something
  that can't say what the charge was for.
- **Outside the payment path:** call it after `/settle` succeeded, from a queue
  or after the response went out. The facilitator never depends on it, and a
  failure here never touches the payment.

## Use it in a seller

```ts
import { Keypair } from '@stellar/stellar-sdk';
import { buildChargeRecord, shouldAnchor, anchorChargeReceipt, sha256Hex } from './src/receipt.js';

const seller = Keypair.fromSecret(process.env.SELLER_SECRET!); // the seller's key, never the buyer's

// settleReq: the body you sent to POST /settle. settleRes: its SettleResponse.
if (shouldAnchor(settleRes)) {
  const record = buildChargeRecord(settleReq, settleRes, {
    method: req.method,
    path: req.originalUrl,
    responseSha256: sha256Hex(responseBody),
  }, new Date().toISOString());
  queue.push(() => anchorChargeReceipt(record, seller, { baseUrl: 'https://nirium-agent-mainnet.fly.dev' }));
}
```

Don't put personal data in the record: once it is public, someone may keep a copy.
Hash request and response bodies instead of storing them.

## Run it

```bash
npm install
npm test        # 5 tests, offline
npm run demo    # anchors one receipt on testnet with a sample settle answer
```

`SELLER_SECRET=S...` signs with your key; without it the demo uses a throwaway one.

## Live check, 29 Nov 2026, testnet

`npm run demo` anchored [`QmXzX5S5f7NniD8Vh9WDzwgYUpYhmRLo7E7FKkq8P8s8B3`](https://nirium.xyz/verify?cid=QmXzX5S5f7NniD8Vh9WDzwgYUpYhmRLo7E7FKkq8P8s8B3).
`npx nirium-cli verify` reports `HASH: MATCH`, `SIGNATURE: VALID` (signed by
`GBFN5F3T...6KHW`, agent id `x402-seller-demo`) and `VERIFICATION PASSED`, and
the pinned document carries the resource and the request inside the record.

## Run against a live Fermah Pay gateway, 29 Nov 2026, testnet

An outside developer, [XirGabby](https://github.com/XirGabby), wired
`buildChargeRecord()` after a real `/settle` on a Fermah Pay testnet gateway,
with no changes to the example
([fermah-pay-stellar#87](https://github.com/fermah-xyz/fermah-pay-stellar/issues/87#issuecomment-7262292867)).
The settle returned charge `01a22905-5fa5-7253-9bd7-ad51ca10e1fb`, and the
receipt was anchored as
[`QmdTsCAgGZXF4uu2UcVvodRo32R9qxstHxsTgWkfaFqv1f`](https://nirium.xyz/verify?cid=QmdTsCAgGZXF4uu2UcVvodRo32R9qxstHxsTgWkfaFqv1f),
signed with XirGabby's own key (`GA4ANBGY...LVPG`, agent id `x402-seller-live-test`).
We re-checked it on 2 Dec 2026 with `nirium-cli` 4.0.0: CID recomputed from the
served bytes, `HASH: MATCH`, `SIGNATURE: VALID`, `VERIFICATION PASSED`. The same run also
checked that a `replayed` settle gets no second receipt and that a missing
`resource.url`, a missing `chargeId` or an answer for another commitment
throw. The resource URL in that run is the harness's sample seller
(`seller.example`), and the record predates `resourceAssertedBy`.

**Limits.** `npm run demo` uses a sample settle request and answer shaped like
Fermah Pay's documented `/settle` (`docs/api/x402.md`), with placeholder
`payTo` and asset. A receipt proves the record was not changed after it was
anchored and which key declared it. It does not prove the record is true: the
resource and the request are the seller's statement. This example also does
not check the charge on-chain. That belongs in the verifier: look up the
charge's settlement on Stellar before trusting the receipt (in the live run
above, the charge was confirmed on-chain separately).
