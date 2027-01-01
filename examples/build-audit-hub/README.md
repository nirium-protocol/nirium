# Audit hub: a receipt for every file in a folder

`npm run anchor` walks a folder and anchors one signed Audit Trail receipt per
file. `npm run verify` checks every file against its receipt and prints PASS or
FAIL. Both run the published [`nirium-cli`](https://www.npmjs.com/package/nirium-cli).

Only each file's SHA-256 hash, your public key and the signature are sent. The
files and their names stay on your machine.

## Check the sample folder

Needs Node.js 22.12 or later. No key and no account:

```bash
cd examples/build-audit-hub
npm install
npm run verify
```

`sample-docs/` was anchored on testnet on 24 Dec 2026, and its receipts are in
`sample-docs/receipts.json`:

| File | Receipt CID |
|---|---|
| `delivery-note.txt` | `QmVjBk2kgSXTzzaFKbHDyotqVUnuTHHSeX7ehk7Zgq6qPg` |
| `invoices/INV-001.csv` | `QmPdZUdGRuMXcYxqjstGksSrqKu3LDvWVE3wwBabxWr2e2` |
| `invoices/INV-002.csv` | `QmeRf4iZmdUp4MBReumPsnLUrM9ifAsuYvsdH7SvZQZ2op` |
| `service-agreement.md` | `QmXHbLQddGkA82P5j34Gg6DC4uZtm3qnHDM8wyWdmRr33K` |

## Change one byte

In a copy of the folder, the invoice for 100 USDC becomes one for 900:

```bash
cp -r sample-docs changed-docs
sed -i.bak '2s/,100$/,900/' changed-docs/invoices/INV-002.csv && rm changed-docs/invoices/INV-002.csv.bak
npm run verify -- changed-docs
```

```
PASS  delivery-note.txt  QmVjBk2kgSXTzzaFKbHDyotqVUnuTHHSeX7ehk7Zgq6qPg
PASS  invoices/INV-001.csv  QmPdZUdGRuMXcYxqjstGksSrqKu3LDvWVE3wwBabxWr2e2
FAIL  invoices/INV-002.csv  the file changed: its sha-256 is not the one in the receipt
PASS  service-agreement.md  QmXHbLQddGkA82P5j34Gg6DC4uZtm3qnHDM8wyWdmRr33K

3 passed, 1 failed
Signed by GBZVWQUG5WXE5N6SKK5RBLIXJPC4CJEYU6HSDSK4LSKPPHM76OE2JQN4
```

The command exits with code 1 when any file fails, so it also works in CI.

## Anchor your own folder

1. Create a signing key. It needs no balance, because no transaction is sent:

   ```bash
   node -e "console.log('AGENT_SECRET=' + require('@stellar/stellar-sdk').Keypair.random().secret())" > .env
   ```

2. `npm run anchor -- path/to/folder` writes `receipts.json` inside that folder.
3. `npm run verify -- path/to/folder --signer G...` also fails any receipt that
   another key signed.

- **Anchoring again** only adds the files that have no receipt. It never replaces
  one, because a new receipt for a changed file would hide the change. If the node's
  rate limit stops a run, run it again to continue.
- **A deleted file, or one with no receipt,** is a FAIL.
- **A receipt that IPFS doesn't return** is a FAIL that says `could not check`.
  `receipts.json` keeps each receipt under `document`: saved as compact JSON, it
  [goes back on IPFS with the same CID](../../docs/verify-audit-cid.md#if-ipfs-loses-a-receipt).

## What a receipt proves, and what it doesn't

A PASS proves two things:

- **The file has not changed** since the receipt was signed, byte for byte.
- **Which key signed it.** Whose key it is has to be checked
  [another way](../../docs/DESIGN-FAQ.md#does-a-signature-prove-who-signed).

It does not prove:

- **That the content is true.** A false invoice gets a valid receipt too.
- **The file's name or place in the folder.** Those are only in `receipts.json`,
  which is not signed. Someone who can edit the folder can also edit that file, or
  anchor a changed file with their own key. Keep a copy of `receipts.json`
  elsewhere and pass `--signer`.
- **An independent date.** `anchoredAt` is the node's clock, not the ledger's.

The hash is public. If a file is so short or predictable that someone could guess
its content, use a [private receipt](../build-private-receipt) instead.

## Tests

`npm test` runs both commands and `nirium-cli` offline, against a local server that
plays the node and the IPFS gateway.
