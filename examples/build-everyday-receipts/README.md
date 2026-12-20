# Everyday receipts: eleven cases between two parties that don't share a database

Most of these need no blockchain payment. One party signs a record; the other signs what it accepts, pointing to the first by CID and hash. Later either of them, or a third person, can check that nothing changed.

```bash
npm install
npm run demo          # anchors all of them on testnet, a new key per role
npm run check         # verifies records.json with nirium-cli
npm run demo -- ride  # or one case
npm test
```

`src/cases.ts` holds each case: its steps, who signs each one, and the rule that must hold (the account matches the invoice, the photo matches, the charge adds up).

## Testnet receipts, 20 Dec 2026 (our own demo, made-up data)

| Case | What it records | The argument it helps with | Receipts |
| --- | --- | --- | --- |
| `supplier-account` | A supplier's payment account | The account on an invoice was swapped by someone else | [1](https://nirium.xyz/verify?cid=QmPeVNsRUYS7DqC3s3Z4tSF3BwVABk16c8RbaA16iivTBb) |
| `accepted-quote` | A quote both sides signed | "I never agreed to that price" | [1](https://nirium.xyz/verify?cid=Qmb4wdGpdYAK4khFREyggtiv5BC5b8C1UunkstSKDAQNET), [2](https://nirium.xyz/verify?cid=QmebcGKX87721FysfsTaUoxAYtbgHZEr1LXrieWQ6bMznH) |
| `change-order` | A change to what was agreed | "That was already included" | [1](https://nirium.xyz/verify?cid=QmPPUsuXA4hcW3D3vmQLfoYtkX7j2ANXa5j1qEAUWpUXeA), [2](https://nirium.xyz/verify?cid=QmSnpJoKAGCRz9iXShFMuzFoDfavg8seU3JbsPdrb8ESXD) |
| `internal-approval` | An internal approval | Who allowed the discount | [1](https://nirium.xyz/verify?cid=QmPrDJedmYbgY8DV3MoQoYFcd4g4ka1q6MzKmfM2iDpQcN), [2](https://nirium.xyz/verify?cid=QmUw3symeoLVyRLJDtzFBsJSdqhq3fMrvM3LchSmJJKTWn) |
| `rental-handover` | A rental: who collects, handover and return | Someone else collects it, or "it was already scratched" | [1](https://nirium.xyz/verify?cid=QmS75QHHNPXpSDY5m2rmDE4TXj7J7z9xzeS9vwaMoVdEAP), [2](https://nirium.xyz/verify?cid=QmePisuKErwcbwe46giu9xTQU8qk84Zum7tiZiENqKJ5p3), [3](https://nirium.xyz/verify?cid=QmYGKKwV8tZmPM17KYySdi6yizRoB8ihb8GbkqVWLxPuj4) |
| `api-response` | The answer an API sent | "That is not what you sent me" | [1](https://nirium.xyz/verify?cid=QmT7AbFMyywZmjmsJYT22fMdT5Kd9hcEhSUgARy5XC7Jeu) |
| `event-ticket` | An event ticket tied to the holder's key | A forged or copied ticket | [1](https://nirium.xyz/verify?cid=QmQ5R6QAFMoAVKg48tKQZaCoW5mdjCrYq6VhqYMpY2ExMY), [2](https://nirium.xyz/verify?cid=QmZ5waWv6rpMxem1hJaSFsNM7hifZ2dwKJr8jQAXAC6qvz) |
| `stay-booking` | A booking, its cancellation rule and the check-in | The rule changed, or someone else arrives with a copy | [1](https://nirium.xyz/verify?cid=QmcDhBo2o5UpA68knoq2EeVk7QNTDWg1jcUbEZLvADRWyo), [2](https://nirium.xyz/verify?cid=QmbTxKjXXUWpTAW3KH7n5pUbs6QuFkZrb1pu2uj7Xo8fTo), [3](https://nirium.xyz/verify?cid=QmfZJ2MwdeGiYjxykU1UUJNLPUN1fDADy6y9vGw5zCvjvA) |
| `ride` | A ride: fare shown, accepted and charged | The charge differs from the fare shown | [1](https://nirium.xyz/verify?cid=QmQ1NaskBhULkB41ecJkVazxQQaZpbi4Ak5CKBc1sTBc2x), [2](https://nirium.xyz/verify?cid=Qmf1pwoWX6M2vQwb3vmdVaRrtRKJgDgBrDAt2JhWc5synH), [3](https://nirium.xyz/verify?cid=QmQH51mTchBmp3GzM8qcewmWUd2Jku6DkF4CkXAUtfzALQ) |
| `parcel-pickup` | Collecting a parcel | Someone else collects it with a screenshot | [1](https://nirium.xyz/verify?cid=QmS8Q6kKKmwDHmuU5DM4sPxSGcHihdTna82b4jUwr6FTZn), [2](https://nirium.xyz/verify?cid=QmQAfyXe3NmHMbj86QWuqBRTDZngqhZ9LnqLrX3t7qim1a) |
| `invoice-once` | An invoice and its single payment | The same invoice presented again | [1](https://nirium.xyz/verify?cid=QmZFvZuyFPiqVBfuKcvNYu1RXxD4na9qjpnJgX7KZeDQui), [2](https://nirium.xyz/verify?cid=QmRT8Hn8G7jZFBJKDjFEcoCTdnR2p897bpzerZ5YzeEsMc) |

## What it proves, and what it doesn't

- A receipt shows that a key signed a record and that the record has not changed. It does not show whose key it is: get the other party's key earlier, by a channel you trust. That is what `keys` in `records.json` stands for.
- It does not show that what the record says is true, or that a photo was taken when it says.
- Where showing the receipt hands you something (a ticket, a booking, a rental, a parcel) it carries the holder's public key. Their phone signs a new code (`admit()` in `src/cases.ts`), so a screenshot or a forwarded receipt is not enough. You still have to remember what was used, and whoever hands over their phone or private key hands over the receipt.
- Against paying twice, `payOnce()` keeps the supplier's key and invoice number. That register lives in the system that pays; a receipt cannot do it alone.
- It is not a contract, a tax invoice or an advanced electronic signature.
- These records are public on IPFS because the data is made up. For real names, accounts or prices, anchor only a hash: see [a private receipt](../build-private-receipt).
