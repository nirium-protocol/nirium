# Paid MCP tools over x402 on Stellar testnet

This example exposes paid MCP tools and one free tool. Payments use the
official `@x402/mcp` wrapper and `@x402/stellar` exact scheme on
`stellar:testnet`. Each successful paid call anchors a seller-signed Nirium
Audit Trail receipt. Arguments and results are hashed locally and are never
put in the receipt or sent to IPFS.

## What is integrated

- `lookup_status`: $0.01 USDC per call.
- `create_summary`: $0.03 USDC per call.
- `export_archive`: $0.10 USDC; the default buyer cap is $0.05, so this
  request is refused before the client invokes the Stellar signer.
- `run_failing_job`: deliberately returns an MCP error; `@x402/mcp` cancels
  settlement when a tool result has `isError: true`.
- `ping`: free.
- The buyer applies `SPEND_CAP_USD` in `onPaymentRequested`. This hook runs
  before x402 creates a payment payload, so an over-cap request is rejected
  before the Stellar signer is invoked.
- After successful settlement, the server anchors a receipt signed by its own
  Stellar key through the published `nirium` SDK's `anchorAuditRecord()`.
  The tag begins with `wave12-`. Verify the signature and integrity with
  `npx nirium-cli verify <cid>`. The receipt proves that the anchored record
  has not changed and identifies its signer; it does not prove the record's
  claims are true. `anchoredAt` is the Nirium node's clock, not ledger time.

## Compatibility note

The example pins `@x402/mcp`, `@x402/core`, and `@x402/stellar` to
`2.32.0` so the MCP wrapper and Stellar scheme share the same x402 release.
It uses the documented `createPaymentWrapper`, `x402ResourceServer`,
`HTTPFacilitatorClient`, `ExactStellarScheme`, and
`createx402MCPClient` APIs. The server registers Stellar's server scheme;
the buyer registers the matching Stellar client scheme.

## Setup

Requires Node.js >=22.12.0. Use only keys you generated and control. Never
send keys to anyone or commit them.

1. Generate and fund two Stellar testnet accounts (seller and buyer) with
   Friendbot. Add the testnet USDC trustline and fund the buyer with testnet
   USDC from the Circle faucet.
2. Copy `.env.example` to `.env` and fill in the seller public address,
   seller secret, buyer secret, a facilitator URL that supports Stellar
   testnet, and optionally `SPEND_CAP_USD`.
3. Install and run:

```bash
npm install
npm test
npm run typecheck
npm run client
```

The buyer starts the seller as a local stdio MCP process, calls the free and
affordable paid tools, attempts the over-cap tool, and calls the deliberate
failure tool. The server prints each successful receipt CID and settlement
transaction hash to stderr.

An MCP host can launch the server directly as a stdio process. Example client
configuration (adjust the absolute path and environment values):

```json
{
  "mcpServers": {
    "nirium-paid-tools": {
      "command": "node",
      "args": ["--import", "tsx", "/absolute/path/examples/build-paid-mcp-tools/src/server.ts"],
      "env": {
        "SELLER_ADDRESS": "G...",
        "SELLER_SECRET": "S...",
        "X402_FACILITATOR_URL": "https://your-stellar-testnet-facilitator",
        "NIRIUM_AUDIT_URL": "https://nirium-agent.fly.dev"
      }
    }
  }
}
```

## Check a call

Pass the exact JSON arguments and result returned by the MCP tool, plus the
receipt CID:

```bash
npm run check-call -- '{"jobId":"demo-001"}' '{"content":[{"type":"text","text":"..."}]}' <CID>
```

The command first delegates signature/integrity verification to the official
Nirium CLI, then compares the supplied arguments and result hashes with the
record retrieved by CID. Changing either value makes the comparison fail.

## Evidence status

This PR does not include fabricated testnet evidence. A live run must still be
performed by the key owner to produce genuine Stellar testnet transaction
hashes, receipt CIDs and a screen recording of two minutes or less. The
transaction links and CIDs must be added here after a successful run. The
recording's sharing permission must be stated by its owner. No private key is
needed for code review, and no key should be shared.

## Tests

`npm test` is designed to run offline. It covers spend-cap conversion and
refusal boundaries, stable hashing, and receipt contents. The live facilitator,
Stellar settlement and Audit Trail anchoring are not exercised by these unit
tests.
