# One invoice, paid in parts

An invoice for 100 XLM is paid as 40, 35 and 25. How much arrived, and how much is still pending? The seller anchors the invoice, the payer anchors one receipt per payment, and a check adds up what the ledger shows. Run on testnet and once on mainnet, with Nirium Audit Trail.

This is a demo by the Nirium team with a made-up invoice and throwaway keys. It is our own test, not usage.

## How it works

1. The seller signs and anchors the invoice: number, total, asset, seller and payer accounts.
2. Each payment is a normal Stellar payment whose memo (`MEMO_HASH`) is the SHA-256 of that invoice.
3. The payer signs and anchors a receipt per payment: the invoice it pays (CID and hash), the transaction, the amount and what remains.
4. `check` reads the seller's payments from Horizon, counts the ones from the payer with that memo, and compares every receipt against them. What a receipt says is pending is never taken on its word.

## Run it

Node.js 22.12 or newer.

```bash
npm install
npm test                   # no network
npm run check              # checks the invoice below, from IPFS and Horizon
npm run demo               # your own: new testnet accounts, funded by Friendbot
npm run demo -- 60 40      # any number of parts
npm run check -- --mainnet # checks the mainnet run below
```

## Evidence (testnet, 20 Dec 2026, our own keys)

| Record | Open it | Pending after it |
|---|---|---|
| Invoice F-142, 100 XLM | [`QmcXoeWk…7WXJ`](https://nirium.xyz/verify?cid=QmcXoeWkP6MyrkcSZiQTGjG3RbEqjXGxoaLXz6xnQm7WXJ) | 100 |
| Part 1, 40 XLM ([tx](https://stellar.expert/explorer/testnet/tx/e400a3e76cd2144850787ffeb8f84e81901727b13595b00aeed61d4525f94a75)) | [`QmSffRtW…rEKs`](https://nirium.xyz/verify?cid=QmSffRtWwnnE95eszHmVQGMJRiUkppq1pDsNMTNMg1rEKs) | 60 |
| Part 2, 35 XLM ([tx](https://stellar.expert/explorer/testnet/tx/6d7056a1e91da83d49efe3995561b321bed73e0ac41444c7f479bb5e388a7ccb)) | [`QmezKRa1…HFTk`](https://nirium.xyz/verify?cid=QmezKRa1jS79FNSWJaYcKLZhRfghTYye1DwULBrtnGHFTk) | 25 |
| Part 3, 25 XLM ([tx](https://stellar.expert/explorer/testnet/tx/7dc62a9d03f3f623c89901ebb6ca3994d65c600f14467fad124f6265bed430fd)) | [`QmZDANX4…wUZW`](https://nirium.xyz/verify?cid=QmZDANX4RcY2DwJv2LYvT1eSjuRB2GcEDD8beSAUKBwUZW) | 0 |

```text
$ npm run check
Invoice F-142: total 100.00, paid 100.00, pending 0.00 XLM
```

Mainnet moves real XLM. `demo --mainnet 0.004 0.0035 0.0025` needs `SELLER_SECRET` and `BUYER_SECRET` in the environment and creates no accounts.

## Evidence (mainnet, 20 Dec 2026, our own accounts, 0.01 XLM: a self-test, not usage)

| Record | Open it | Pending after it |
|---|---|---|
| Invoice F-142, 0.01 XLM | [`QmZn36Bo…UTTU`](https://nirium.xyz/verify?cid=QmZn36Bo99JnzfRGcuTtSbVbcE1WTj7egDdLWtM75eUTTU) | 0.01 |
| Part 1, 0.004 XLM ([tx](https://stellar.expert/explorer/public/tx/27746a731fd567ff19aa0aba846d2ecdb34920cbb138b1807494b03ac072204f)) | [`QmSSQTH2…AT3u`](https://nirium.xyz/verify?cid=QmSSQTH2oimA7obFqQNyuzSireATDDdbXRtiAQ2dBDAT3u) | 0.006 |
| Part 2, 0.0035 XLM ([tx](https://stellar.expert/explorer/public/tx/34fa24a447c3f6f9a822a3a58927bca38d9f2b4b5dd9a4763b0163b8091c4980)) | [`QmSbzdYo…1Vm7`](https://nirium.xyz/verify?cid=QmSbzdYoGkffQWbquWe1dn5RYhY9HWcP4gbBPLAcou1Vm7) | 0.0025 |
| Part 3, 0.0025 XLM ([tx](https://stellar.expert/explorer/public/tx/1c70ff206533d4fc88e25b3662b85d5a5d3a27651fbd8c7ab050bc497541db1a)) | [`QmSXJrZZ…vKWP`](https://nirium.xyz/verify?cid=QmSXJrZZ2yDsKEk1R7ZNPZmQsX4StQ5A9xTjvHWt5UvKWP) | 0 |

## What it proves, and what it doesn't

- **Proves:** the invoice and each receipt have not changed, which key signed them, and that the payments named are on the ledger with those amounts.
- **A payment without a receipt still shows up**, marked `NO RECEIPT`, as long as it carries the invoice memo.
- **Doesn't prove:** that nothing else was paid another way. A payment without that memo, in another asset, from another account or off the chain is not counted.
- **Doesn't prove:** that the invoice is correct or that the buyer accepted it. This is not a tax document.
- **Public by design here:** the records are pinned to IPFS so the verifier can show them. For a real invoice, anchor only a hash and keep the document.
- **Testnet resets** delete the accounts and payments; then `check` fails and `demo` makes a new set.
