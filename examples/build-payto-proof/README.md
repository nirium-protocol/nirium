# Refuse a swapped `payTo` before signing

In x402 the seller answers `402` and names the account to pay (`payTo`). If someone changes that answer (a compromised server, a bad proxy), an automated buyer signs and pays another account. This example puts `withPayToProof(policy)` from `nirium` in front of the buyer: before signing, it reads the addresses the seller's domain publishes and refuses with `PAYTO_MISMATCH` when the quoted `payTo` is not one of them. Both outcomes, the payment and the refusal, are anchored as signed, tamper-evident receipts on Nirium's Audit Trail.

The check follows a **draft**, x402 Payout Proofs ([x402-foundation/x402#4320](https://github.com/x402-foundation/x402/issues/4320)), not a standard.

## How it works

```text
buyer ── GET /report-swapped ──▶ seller (https)
      ◀── 402: pay 0.01 USDC to payTo ──
      │
      ▼
spend policy             ≤ 0.05 USDC, testnet USDC only        DENY here stops everything
      │ ALLOW
      ▼
payout proof             DNS TXT _x402-payto.<host>, then https://<host>/.well-known/x402-payto.json
      │
      ├── payTo published ──────────▶ sign ─▶ facilitator settles ─▶ payment receipt (with tx hash)
      └── payTo not published ──────▶ DENY PAYTO_MISMATCH, nothing signed ─▶ refusal receipt (no tx)
```

The seller serves two routes on the same host. `/report` quotes the seller's real address. `/report-swapped` quotes another account, standing in for a compromised server: the domain still publishes the real address, but the quote names a different one. The well-known file always publishes the seller.

| File | What it does |
|---|---|
| `src/proof.ts` | The well-known document: `{ version: 1, domain, payTo: [{ address, network }] }` |
| `src/seller.ts` | Express app: the proof file, `/health`, and two `x402Serve` paywalls at $0.01 |
| `src/policy.ts` | The spend rules, wrapped in `withPayToProof` |
| `src/buyer.ts` | `initX402` with that policy; anchors the payment or the refusal |
| `src/audit.ts` | Anchors with `Agent.anchorAuditRecord`; verifies with the published `nirium-cli` |
| `src/ledger.ts` | Friendbot, USDC trustline, XLM→USDC on the testnet market, balances |

## Run it

Node 22.12 or later. Testnet only.

```bash
npm install
npm run keys          # SELLER/BUYER/DECOY secrets and a free testnet facilitator key in .env (mode 600); prints public keys only
npm run setup         # Friendbot + USDC trustline on all three accounts; the buyer sells 20 XLM for USDC. Safe to repeat
npm run seller        # port 3630; prints the proof URL and both paid URLs
npm run buy           # pays /report once: prints the tx hash, its Stellar Expert link and the receipt CID
npm run buy:swapped   # asks /report-swapped: refused with PAYTO_MISMATCH, prints balances and the CID; exits 1 if it paid
npm run verify        # nirium-cli verify on every CID in records/evidence.json
npm test              # no network
```

The decoy account also needs a USDC trustline: without it the transfer simulation fails before the policy runs, and the demo would show another error.

### Getting an https host

The proof is only read for **https** URLs: over http the check returns `unchecked`, the swapped `payTo` is paid, and `buy` and `buy:swapped` refuse to run. Put any https URL in front of port 3630 and store it as `PUBLIC_URL` in `.env`. `PUBLIC_URL=https://… npm run keys` writes it there (or replaces the old one) without touching the keys; restart the seller afterwards so the file names the new host.

We used [localhost.run](https://localhost.run), which needs no account and opens no port on the server:

```bash
ssh -R 80:127.0.0.1:3630 nokey@localhost.run    # prints https://<id>.lhr.life
```

We planned a Cloudflare quick tunnel (`cloudflared tunnel --url http://127.0.0.1:3630`) instead. On 23 Dec 2026 three tunnels registered but never went live: the `trycloudflare.com` host stayed NXDOMAIN and Cloudflare's edge answered `530 Origin DNS error`. Any https host works; the free localhost.run URL can change, and then the evidence has to be produced again.

## Evidence (testnet, 23 Dec 2026, our own keys)

Host: `2f41c189cdce03.app.lhr.life` (localhost.run)

| Account | Public key |
|---|---|
| Seller (published) | `GAMUPTGFHM4LFRPDWZJPEHDDKPJOTVYJEASGHAQMVOXF6LGQNSU6JOI4` |
| Buyer (signs the receipts) | `GBTJGGPJFQQKAJ2CO2LURERLTB657HZQ5EMAUK5V4DIHRSBXUQ5KQHQ2` |
| Decoy (swapped `payTo`) | `GBMFOY3LX7DRJTKKNC4AWERUNFBM35NQLGATJ26HVCQ446SYPINH3L6Q` |

| Outcome | Receipt CID | Transaction |
|---|---|---|
| Paid `/report` | [`QmSSs9MLxXN3qfiTrgLLpXs6zpiPPDTBKzzhyPG69NsMDN`](https://nirium.xyz/verify?cid=QmSSs9MLxXN3qfiTrgLLpXs6zpiPPDTBKzzhyPG69NsMDN) | [`91ae87dd…440a6afc`](https://stellar.expert/explorer/testnet/tx/91ae87ddff6ab2922490cb0aa41e9dacc75e8fd87236e3630511b828440a6afc) |
| Refused `/report-swapped` | [`QmXjMi3TiRkZBanRiTFHVnGKMESvtus6hu9dj4nMUztm7m`](https://nirium.xyz/verify?cid=QmXjMi3TiRkZBanRiTFHVnGKMESvtus6hu9dj4nMUztm7m) | none: nothing was signed |

Payment transaction: `91ae87ddff6ab2922490cb0aa41e9dacc75e8fd87236e3630511b828440a6afc`. Horizon reports it successful, moving 0.0100000 USDC from the buyer to the seller. After these two runs the decoy holds 0 USDC and the buyer's USDC went down once. Both receipts carry the tag `wave12-payto-proof`. The same data is in [`records/evidence.json`](records/evidence.json).

### Demo recording run

The demo video in the pull request is a second run on the same accounts, behind a new localhost.run host (`104d8048b089bd.app.lhr.life`).

| Outcome | Receipt CID | Transaction |
|---|---|---|
| Paid `/report` | [`QmZrofiRLSPJ9hBobLW1LUDWJKRcJ3xa8yVByxH8ADTqMc`](https://nirium.xyz/verify?cid=QmZrofiRLSPJ9hBobLW1LUDWJKRcJ3xa8yVByxH8ADTqMc) | [`02e51494…c6fb1653`](https://stellar.expert/explorer/testnet/tx/02e51494b0959beb65dc7845b0148bcf7d826b136247aa67469c9b4ec6fb1653) |
| Refused `/report-swapped` | [`QmQccZjNGNDPnS8DtrwSYdMdAQ5sZQqdedEWRfiU7hXTqN`](https://nirium.xyz/verify?cid=QmQccZjNGNDPnS8DtrwSYdMdAQ5sZQqdedEWRfiU7hXTqN) | none: nothing was signed |

### Setup transactions

| Signed by | What | Transaction |
|---|---|---|
| Seller | USDC trustline | [`f8a1261b…14152edf`](https://stellar.expert/explorer/testnet/tx/f8a1261bfed3c809f8555be15e642a46c12a03991e6939d3a7089c2314152edf) |
| Buyer | USDC trustline | [`9735a796…e01462b9`](https://stellar.expert/explorer/testnet/tx/9735a7969030a224554aa38d164b2c7f78ba071592cb81bd03101aece01462b9) |
| Buyer | 20 XLM sold for USDC | [`1c6e25c4…d19d4b23`](https://stellar.expert/explorer/testnet/tx/1c6e25c488b3dd3254d92904852bff80d938393415241757d8bc2163d19d4b23) |
| Decoy | USDC trustline | [`5f4e779a…23879460`](https://stellar.expert/explorer/testnet/tx/5f4e779a1f2b2b64859aef370dda493230a40952e5d16957969fd70123879460) |

### Output

`npm run buy`:

```text
paid https://2f41c189cdce03.app.lhr.life/report: HTTP 200
tx   91ae87ddff6ab2922490cb0aa41e9dacc75e8fd87236e3630511b828440a6afc
     https://stellar.expert/explorer/testnet/tx/91ae87ddff6ab2922490cb0aa41e9dacc75e8fd87236e3630511b828440a6afc
cid  QmSSs9MLxXN3qfiTrgLLpXs6zpiPPDTBKzzhyPG69NsMDN
```

`npm run buy:swapped`:

```text
buyer USDC  before 41.2737574  after 41.2737574
decoy USDC  0.0000000
refused     PAYTO_MISMATCH: payTo is not in the payout proofs 2f41c189cdce03.app.lhr.life publishes (well-known file)
evidence    {"check":"x402payto1","fetchedAt":"2026-12-23T15:42:25.057Z","host":"2f41c189cdce03.app.lhr.life","source":"site"}
signed: no
cid         QmXjMi3TiRkZBanRiTFHVnGKMESvtus6hu9dj4nMUztm7m
```

`npm run verify`:

```text
OK   QmSSs9MLxXN3qfiTrgLLpXs6zpiPPDTBKzzhyPG69NsMDN
🔍 Nirium Audit Verifier
CID:            QmSSs9MLxXN3qfiTrgLLpXs6zpiPPDTBKzzhyPG69NsMDN
--------------------------------------------------
✔ CID:         MATCH (recomputed from the bytes served by https://nirium.myfilebase.com)
✔ HASH:        MATCH (89c9a10e7f510202...)
✔ SIGNATURE:   VALID (Signed by GBTJGGPJFQQKAJ2CO2LURERLTB657HZQ5EMAUK5V4DIHRSBXUQ5KQHQ2)
   Statement:  nirium-audit-v1:89c9a10e7f51020293db7d9f2340d30469a38bc0ff2373793d52487e98e0082c
   Agent ID:   payto-proof-example
✔ EXTENSIONS:  VALID (receipt extensions v1)
   ℹ response body hash (NOT checked: the body was not provided)
--------------------------------------------------
✅ VERIFICATION PASSED

OK   QmXjMi3TiRkZBanRiTFHVnGKMESvtus6hu9dj4nMUztm7m
🔍 Nirium Audit Verifier
CID:            QmXjMi3TiRkZBanRiTFHVnGKMESvtus6hu9dj4nMUztm7m
--------------------------------------------------
✔ CID:         MATCH (recomputed from the bytes served by https://nirium.myfilebase.com)
✔ HASH:        MATCH (5fe31aab8866cae2...)
✔ SIGNATURE:   VALID (Signed by GBTJGGPJFQQKAJ2CO2LURERLTB657HZQ5EMAUK5V4DIHRSBXUQ5KQHQ2)
   Statement:  nirium-audit-v1:5fe31aab8866cae2c788e278ee7669a1d8b430a40220caa1d3d2e635b9fb2d32
   Agent ID:   payto-proof-example
✔ EXTENSIONS:  VALID (receipt extensions v1)
--------------------------------------------------
✅ VERIFICATION PASSED
```

## What each receipt shows, and what it does not

- **It shows** that the record has not changed since it was anchored, and which key signed it (here, the buyer).
- **It does not show** that its content is true: the buyer wrote it.
- `anchoredAt` is the Nirium node's clock, not a ledger time.
- The refusal has no transaction. Its receipt is the only trace it leaves.

## What this does not protect against

- A seller that publishes nothing is not blocked: the payment goes through.
- Whoever controls the domain controls the proof. Behind a tunnel, that domain belongs to the tunnel provider.
- An http URL is not checked. If DNS does not answer, nothing is checked either.
- It is a draft, not a standard. For Stellar addresses the draft defines no signature.
- Only the exact host counts.

## Privacy

The paid URL and the three addresses become public on IPFS with the receipts. No personal data is recorded.
