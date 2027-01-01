# A refund tied to the payment it returns

A payment goes back, fully or in part. On the ledger that is just another payment in the other direction: nothing says which payment it returns, or why. This example pays the refund with **the SHA-256 of the original payment receipt as memo** and anchors a signed record with the reason.

`check` then verifies both receipts with `nirium-cli verify` and reads Horizon: the original payment exists, the money went back from whoever was paid to whoever paid, and no more went back than came in.

## How it works

```text
payment receipt          signed, names txHash and amount
      ▲ memo = its hash
refund payment (XLM)     on the ledger
      ▲ txHash
refund record            signed by whoever was paid: refunds {cid, sha256}, amount, reason
```

The payment receipt can be any anchored record with `network`, `txHash`, `amount`, `asset`, `from` and `to`, such as the ones in [an invoice paid in parts](../build-partial-payments).

## Run it

```bash
npm install
npm run demo     # testnet: new accounts, pays 10 XLM, returns 4
npm run check
npm test
```

On mainnet it moves real XLM, so it takes the payment receipt, the amount and the reason, and the key of whoever was paid:

```bash
SELLER_SECRET=S... npm run demo -- --mainnet <paymentCid> <amount> "<reason>"
npm run check -- --mainnet
```

The records are public on IPFS and this example only holds made-up data. For real data, anchor only a hash: see [a private receipt](../build-private-receipt).

## Evidence (testnet, 20 Dec 2026, our own keys)

- Payment of 10 XLM: [`QmTBYix…`](https://nirium.xyz/verify?cid=QmTBYixJLyfap1ssmzfhi9m6js467N61nBYvFvpFkLNiR9), tx `49a52d447a59edd8ef98995d3f4cad89e030487a5f6fd1bcba23600ba59fa1b1`
- Refund of 4 XLM: [`QmUxuLR…`](https://nirium.xyz/verify?cid=QmUxuLRb7QRwNc8LpzWP7SX2U3dCi6FPXyCSqxEr3izPre), tx `2590a8d6e4735bc3013548a0c1520d31cd7ef29eaa75f5d74a2b3c3b8a065f8f`

## Evidence (mainnet, 20 Dec 2026, our own accounts, 0.0025 XLM: a self-test, not usage)

It returns part 3 of the invoice in [build-partial-payments](../build-partial-payments).

- Refund: [`QmSVcTW…`](https://nirium.xyz/verify?cid=QmSVcTWadeYz2B9e2SWDapxugjykWzHqtTYL4z2EgsbJvW), tx `0657b6eae36f849b753d570e531941f15dbeb11e631510396b8d00d5a44b625d`
- Check it yourself: `npm run check -- --mainnet`

## What it proves, and what it doesn't

- It shows which payment the money went back for, how much the ledger shows returned, and the reason whoever returned it signed.
- The reason is their statement. The receipt does not show that it is true, or that the other side agrees.
- `check` counts money sent back with the receipt's hash as memo. A refund sent without that memo does not appear.
- The balance in build-partial-payments does not subtract refunds: it only counts what came in.
