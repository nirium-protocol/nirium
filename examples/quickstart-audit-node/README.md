# Audit Trail Quickstart

Anchor one file on testnet and verify it, in a few minutes.

## What this does

1. Hashes a local file (sha-256) with Node's `crypto`.
2. Anchors the hash through the SDK (`Agent.anchorAuditRecord`) on the testnet
   Audit Trail node, signed with a throwaway key. Only the hash and the signature
   leave your machine, never the file.
3. Prints the real CID the node returns.
4. Verifies it with `nirium-cli verify`, comparing the CID with the file.

The code is in `src/anchor.ts` (hash and anchor) and `src/verify.ts` (verify).

## Prerequisites

- Node.js >= 22.12.0
- A throwaway Stellar testnet key (`S...`), for example one made in
  [Stellar Lab](https://lab.stellar.org/account/create). Use a key that holds
  nothing and is not reused anywhere.

## Run

```bash
cd examples/quickstart-audit-node
cp .env.example .env
# put your throwaway testnet S... key in .env
npm install
npm start            # anchors sample.txt and prints the CID
```

Verify the printed CID against the file:

```bash
npm run verify -- <CID> sample.txt
# same as: npx nirium-cli verify <CID> --evidence sample.txt --require-signature
```

A file that matches prints `VERIFICATION PASSED`. Change one byte of
`sample.txt` and run the same command again: it reports `FAILED`,
because the file's hash no longer equals the hash anchored under that CID.

## Tests

```bash
npm test
```

The tests run offline. Only the network call (`fetch`) is mocked; the SDK, the
signing and the file hashing are real, so the tests fail if the example stops
hashing the file or stops sending a valid signature.

## What a receipt proves

- The file did not change since it was anchored.
- Which key declared it.

It does **not** prove the content is true or accurate.

## Environment

| Variable | Required | Default |
|---|---|---|
| `STELLAR_SECRET_KEY` | yes | none; your throwaway testnet `S...` key |
| `NIRIUM_API_URL` | no | `https://nirium-agent.fly.dev` |
| `NIRIUM_API_KEY` | no | empty (the testnet node is free) |
