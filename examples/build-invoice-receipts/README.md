# A signed receipt for every invoice issued

An invoice is a PDF that leaves your hands. Later, someone may show a copy with a different amount, or swear they never got that version. This example makes every issued invoice tamper-evident: when the invoice is issued, the issuer anchors a **signed receipt with the SHA-256 of the PDF, the invoice number and the issue date**, and records that receipt's hash on the Stellar ledger with a `manageData` transaction. Change one byte of the PDF and the check fails.

## How it works

```text
invoice PDF              generated deterministically, kept by the issuer
      │ SHA-256
      ▼
receipt (Audit Trail)    signed by the issuer key: { invoiceNumber, issueDate, pdfSha256 }
      │ SHA-256 of the receipt
      ▼
manageData transaction   signed by the same key: invoice:<number> = receipt hash, with the ledger's own time
```

`check` needs no secret. For each invoice in `records/receipts.json` it:

1. verifies the receipt with the published `nirium-cli verify` (hash and Ed25519 signature);
2. compares the SHA-256 of the PDF with `pdfSha256` in the receipt;
3. checks the invoice number and that the issuer key signed it;
4. reads the transaction from Horizon: it succeeded, comes from the issuer account and stores this receipt's hash under `invoice:<number>`.

Anchoring creates no Stellar transaction, and the receipt's `anchoredAt` is the node's clock. The `manageData` transaction is what adds a time that does not depend on the node. No payments are made.

## Run it

Node 22.12 or later. Testnet only.

```bash
npm install
npm run new-key                     # testnet key in .env (mode 600); prints only the public key
npm run demo                        # issues the two sample invoices in invoices/
npm run issue -- my-invoice.json    # same shape as invoices/INV-2026-001.json
npm run check                       # every invoice; or: npm run check -- INV-2026-001 [file.pdf]
npm run tamper -- INV-2026-001      # copies the PDF to tampered/, changes one byte, checks it: exits 1
npm test                            # no network
```

An invoice number is issued once: `issue` refuses to replace a receipt. If the receipt was anchored but the transaction failed, the row stays in `records/receipts.json` with `txHash: null`, and running `issue` again with the same invoice only sends the transaction.

You can check the sample invoices in this folder without any key: `npm install && npm run check`.

## Evidence (testnet, 22 Dec 2026, our own key)

Issuer: `GCJOM2TPINJ6HTTSVXG5X7M3CTXFGVZSP6PKTU52TAZICPFGAN3AR3QT`

| Invoice | Receipt CID | Transaction |
|---|---|---|
| INV-2026-001 | [`QmWxxVhQ2Lq9e5isYkk2Zbt15vdTASTb4m83XyVnk1YfBi`](https://nirium.xyz/verify?cid=QmWxxVhQ2Lq9e5isYkk2Zbt15vdTASTb4m83XyVnk1YfBi) | [`986b03d1…e54db8`](https://stellar.expert/explorer/testnet/tx/986b03d107326cf83c6ff039a2e5f03c843e2596e2ede1ab5d1bc65869e54db8) |
| INV-2026-002 | [`QmPqukcSrVQZysDAk2uP7mYLxtcSE9iLrGXbLLLeGaXmgZ`](https://nirium.xyz/verify?cid=QmPqukcSrVQZysDAk2uP7mYLxtcSE9iLrGXbLLLeGaXmgZ) | [`e0b2d577…a07d8a`](https://stellar.expert/explorer/testnet/tx/e0b2d577ee164cb185d7ae763ae6642ea42fa6940c5aebadadb1f3d5cba07d8a) |

Full transaction hashes:

- INV-2026-001: `986b03d107326cf83c6ff039a2e5f03c843e2596e2ede1ab5d1bc65869e54db8`
- INV-2026-002: `e0b2d577ee164cb185d7ae763ae6642ea42fa6940c5aebadadb1f3d5cba07d8a`

`npx nirium-cli verify QmWxxVhQ2Lq9e5isYkk2Zbt15vdTASTb4m83XyVnk1YfBi`:

```text
🔍 Nirium Audit Verifier
CID:            QmWxxVhQ2Lq9e5isYkk2Zbt15vdTASTb4m83XyVnk1YfBi
--------------------------------------------------
✔ CID:         MATCH (recomputed from the bytes served by https://nirium.myfilebase.com)
✔ HASH:        MATCH (12021dba7371425b...)
✔ SIGNATURE:   VALID (Signed by GCJOM2TPINJ6HTTSVXG5X7M3CTXFGVZSP6PKTU52TAZICPFGAN3AR3QT)
   Statement:  nirium-audit-v1:12021dba7371425b470b307a4600aeca85fc36a86a190d206360203b851f362c
   Agent ID:   invoice-receipts-example
--------------------------------------------------
✅ VERIFICATION PASSED
```

`npm run check`:

```text
OK   INV-2026-001  invoices/INV-2026-001.pdf
  receipt QmWxxVhQ2Lq9e5isYkk2Zbt15vdTASTb4m83XyVnk1YfBi signed by GCJOM2TPINJ6HTTSVXG5X7M3CTXFGVZSP6PKTU52TAZICPFGAN3AR3QT
  tx      986b03d107326cf83c6ff039a2e5f03c843e2596e2ede1ab5d1bc65869e54db8 (ledger time 2026-12-22T07:16:57Z)
OK   INV-2026-002  invoices/INV-2026-002.pdf
  receipt QmPqukcSrVQZysDAk2uP7mYLxtcSE9iLrGXbLLLeGaXmgZ signed by GCJOM2TPINJ6HTTSVXG5X7M3CTXFGVZSP6PKTU52TAZICPFGAN3AR3QT
  tx      e0b2d577ee164cb185d7ae763ae6642ea42fa6940c5aebadadb1f3d5cba07d8a (ledger time 2026-12-22T07:17:02Z)
```

`npm run tamper -- INV-2026-001` (exit code 1):

```text
Changed byte 957 of tampered/INV-2026-001.pdf.
FAIL INV-2026-001  tampered/INV-2026-001.pdf
  receipt QmWxxVhQ2Lq9e5isYkk2Zbt15vdTASTb4m83XyVnk1YfBi signed by GCJOM2TPINJ6HTTSVXG5X7M3CTXFGVZSP6PKTU52TAZICPFGAN3AR3QT
  tx      986b03d107326cf83c6ff039a2e5f03c843e2596e2ede1ab5d1bc65869e54db8 (ledger time 2026-12-22T07:16:57Z)
  FAIL: The PDF does not match the SHA-256 in the receipt: it is not the file that was issued.
```

Do not use `nirium-cli verify --evidence invoice.pdf` here: it compares the file with the hash of the whole receipt, not with `pdfSha256`. Use `npm run check -- <number> <file.pdf>`.

## What it proves

That this exact PDF existed when the receipt was anchored, and which key signed it: the receipt by its signature, and the ledger time by the `manageData` transaction from the same key.

## What it doesn't prove

- That the invoice is true, that the customer accepted it, or that it was paid.
- Who is behind the key, unless the issuer publishes its public key somewhere people already trust.

## Privacy

The receipt is public on IPFS: anyone with the CID sees the invoice number and the issue date (never the customer, the amounts or the PDF). If the business does not want to publish them, see [a private receipt](../build-private-receipt).
