# One receipt per charge, for an x402 batch-settlement seller

A seller that settles x402 payments through a prepaid `batch-settlement`
facilitator, such as [Fermah Pay](https://github.com/fermah-xyz/fermah-pay-stellar),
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

Don't put personal data in the record: what is pinned to IPFS is not deleted.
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

**Limits.** The settle request and answer in the demo are samples shaped like
Fermah Pay's documented `/settle` (`docs/api/x402.md`), with placeholder
`payTo` and asset. It has not been run against a live Fermah Pay gateway yet.
A receipt proves the record was not changed after it was anchored and which
key declared it. It does not prove the record is true, and this example does
not check the charge on-chain: that is a separate verifier step.
