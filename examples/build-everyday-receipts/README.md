# Everyday receipts: nine cases between two parties that don't share a database

Most of these need no blockchain payment. One party signs a record; the other signs what it accepts, pointing to the first by CID and hash. Later either of them, or a third person, can check that nothing changed.

```bash
npm install
npm run demo          # anchors all nine on testnet, a new key per role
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
| `rental-handover` | Rental handover and return | "It was already scratched" | [1](https://nirium.xyz/verify?cid=QmZj3piw2nZxBjLwxLfsqa5iBweStTsXU4yas9jx11fFnB), [2](https://nirium.xyz/verify?cid=QmXNFZWFTxZ8Jt2hnCwX4KmbUAGVjaXztiZZBDgxidHUDJ) |
| `api-response` | The answer an API sent | "That is not what you sent me" | [1](https://nirium.xyz/verify?cid=QmT7AbFMyywZmjmsJYT22fMdT5Kd9hcEhSUgARy5XC7Jeu) |
| `event-ticket` | An event ticket tied to the holder's key | A forged or copied ticket | [1](https://nirium.xyz/verify?cid=QmajYbs3qPemxM6CumD95pcThQboVx53rwVVx5v8WZMz6c), [2](https://nirium.xyz/verify?cid=Qmb7kmhGu7oEN3Ey5A5mznUueXft3K8K8twvWz9ssqsRJ3) |
| `stay-booking` | A booking with its cancellation rule | The rule changed after booking | [1](https://nirium.xyz/verify?cid=QmdxdCQPbN6Z4kshRUiRHjhumGHvNbDsiP8FwjQhps7eZk), [2](https://nirium.xyz/verify?cid=QmRXV8hFgPLgExzh37yNky629gmzoE6UWJwZ9eriCiUqVX) |
| `ride` | A ride: fare shown, accepted and charged | The charge differs from the fare shown | [1](https://nirium.xyz/verify?cid=QmQ1NaskBhULkB41ecJkVazxQQaZpbi4Ak5CKBc1sTBc2x), [2](https://nirium.xyz/verify?cid=Qmf1pwoWX6M2vQwb3vmdVaRrtRKJgDgBrDAt2JhWc5synH), [3](https://nirium.xyz/verify?cid=QmQH51mTchBmp3GzM8qcewmWUd2Jku6DkF4CkXAUtfzALQ) |

## What it proves, and what it doesn't

- A receipt shows that a key signed a record and that the record has not changed. It does not show whose key it is: get the other party's key earlier, by a channel you trust. That is what `keys` in `records.json` stands for.
- It does not show that what the record says is true, or that a photo was taken when it says.
- A ticket carries the holder's public key. At the door the holder's phone signs a new code (`admit()` in `src/cases.ts`), so a screenshot or a forwarded receipt does not get in. Your door system still has to remember used tickets, and whoever hands over their phone or private key hands over the ticket.
- It is not a contract, a tax invoice or an advanced electronic signature.
- These records are public on IPFS because the data is made up. For real names, accounts or prices, anchor only a hash: see [a private receipt](../build-private-receipt).
