# Audit Trail Quickstart

Anchor one file and verify it in about 10 lines of Node.

## What this does

1. Hashes a local file
2. Anchors it on testnet (signed with a throwaway key)
3. Verifies it with the SDK

## Prerequisites

- Node.js >=22.12.0
- A funded Stellar testnet account from [Friendbot](https://friendbot.stellar.org)

## Run

```bash
cd examples/quickstart-audit-node
cp .env.example .env
# Add your testnet S... key to .env
npm install
npm start
```

The script prints a CID. To verify:

```bash
npx nirium-cli verify <CID> --evidence sample.txt --require-signature
```

Expected output: `VERIFICATION PASSED`

If you change one byte in `sample.txt`, verification will report `FAILED`.

## What a receipt proves

- The file did not change since anchoring
- Which key declared it

It does **not** prove the content is true or accurate.

## Environment

| Variable | Required | Default |
|---|---|---|
| `STELLAR_SECRET_KEY` | yes | Your testnet S... key |
