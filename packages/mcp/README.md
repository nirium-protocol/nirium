# nirium-mcp

Model Context Protocol server for [Nirium](https://nirium.xyz) - lets any MCP-compatible AI (Claude, GPT, Cursor, VS Code Copilot, and others) anchor verifiable receipts to IPFS with Audit Trail, pay any x402 seller in USDC within limits you set (MPP tools are experimental), read Reporting summaries and market data. Treasury tools for DeFindex vaults stay off by default; Treasury and Payouts were tested only with the team's own funds and discontinued on 30 Nov 2026 (see below).

Every receipt the `anchor_audit_record` tool returns can be re-checked by anyone with `npx nirium-cli verify <cid>` or at [nirium.xyz/verify](https://nirium.xyz/verify). Since 21 Nov 2026 the result also includes `document`, the exact JSON that was pinned: keep it, and `npx nirium-cli cid` shows a saved copy is the original.

**What a receipt adds over the ledger:** a Stellar payment is already public, so a receipt that only repeats payer, payee and amount proves nothing new; link the transaction instead. Receipts are for what the ledger doesn't hold: policy decisions (including refused payments that were never signed), what a payment was for, off-chain records, and which key declared them. More in the [design FAQ](https://github.com/nirium-protocol/nirium/blob/main/docs/DESIGN-FAQ.md).

> **What a receipt proves**
> A receipt proves the record has not changed since it was anchored and which key declared it. It does not prove the content is true. The time shown (`anchoredAt`) is the anchoring node's clock, not a ledger timestamp. A receipt is tamper-evident, not tamper-proof or immutable: anyone can check whether the data still matches its CID, but nothing prevents someone from changing a local copy.

Software-only. This server never holds funds - paid tools sign per-request payments from a Stellar wallet you control via `STELLAR_SECRET_KEY`.

## Install

No install needed - run directly with `npx`, or add to your MCP client config. Also listed in the official MCP Registry as [`io.github.nirium-protocol/nirium-mcp`](https://registry.modelcontextprotocol.io/?q=io.github.nirium-protocol%2Fnirium-mcp).

## Claude Code

```bash
claude mcp add nirium -e AGENT_API_URL=https://nirium-agent.fly.dev -- npx -y nirium-mcp
```

Then ask: *"Use nirium to anchor a record that order A-12 was approved, and give me the CID."* It needs no key: that receipt is unsigned, so anyone can check that it did not change, but not which key declared it. Signing and paying need `STELLAR_SECRET_KEY`: read it from your environment instead of typing it in the command, as [`examples/mcp-client-spending-cap`](https://github.com/nirium-protocol/nirium/tree/main/examples/mcp-client-spending-cap) does.

## Claude Desktop config

```json
{
  "mcpServers": {
    "nirium": {
      "command": "npx",
      "args": ["-y", "nirium-mcp"],
      "env": {
        "AGENT_API_URL": "https://nirium-agent.fly.dev",
        "STELLAR_SECRET_KEY": "S...",
        "NIRIUM_API_KEY": "sk_free_..."
      }
    }
  }
}
```

`STELLAR_SECRET_KEY` and `NIRIUM_API_KEY` are optional - omit them and the free tools still work; paid x402 (MPP experimental) and authenticated tools will tell you what's missing instead of failing silently.

## Tools

**Free - no key required**
- `get_market_state` - XLM/USDC price, SDEX spread, base fee, Blend rate, CETES rate
- `get_loop_status` - autonomous loop status, scan count, last AI decision
- `get_wallet_info` - show the configured x402 (MPP experimental) wallet and enabled tools
- `get_nodes` - list the execution nodes with live status, custody model and network
- `anchor_audit_record` - anchor a hash (or a small JSON record) to IPFS, get back a CID
- `get_reporting_summary` - x402 receipts and anchors for a period
- `check_x402_price` - ask any x402 seller for its price without paying, and whether your limits allow it

**Authenticated - requires `NIRIUM_API_KEY`**
- `stop_loop` - stop the autonomous scanning loop (starting it was closed with Treasury)

**Paid via x402 - requires a funded `STELLAR_SECRET_KEY`**
- `get_premium_market` - $0.05 USDC - market state with reference rates attributed to their source, fee pressure and network conditions. Factual data, no advice.
- `pay_x402_url` - pays any x402 seller on Stellar and returns the answer. Off until you set limits: see [Paying any x402 seller](#paying-any-x402-seller)

**Paid via MPP - requires a funded `STELLAR_SECRET_KEY`**
- `get_mpp_market` - $0.05 USDC - same as `get_premium_market`, MPP-settled

Since 0.9.0 the tools for closed node routes are gone: `start_loop`, `execute_demo`, `get_premium_signals`, `execute_paid_strategy` and `get_mpp_signals`. Older versions still list them and they answer `410` without charging.

- Known issue since 0.6.13 (still open in this version): the MPP tools go through `@stellar/mpp` 0.7.1, which does not support `@stellar/stellar-sdk` 17 yet, so they are expected to fail. Use `nirium-mcp@0.6.12` for MPP until a fixed `@stellar/mpp` is published. The x402 tools are not affected.

**Treasury - off by default, discontinued on 30 Nov 2026**

Treasury was tested only with the team's own funds and discontinued on 30 Nov 2026. Since 0.9.0 the deploy, deposit and rebalance tools are gone (the node answers `410`). What stays are the reads and the exits: withdrawing from your own vault, handing the role back and broadcasting a transaction you signed.

These seven tools load only when `NIRIUM_MCP_TREASURY=1` is set, and never with `STELLAR_NETWORK=mainnet`. Without the variable the server lists 11 tools; with it, 18.

Reading a vault is free. The exits need the key and only build an unsigned XDR or broadcast one you signed; Nirium never holds a key that can move your funds.

- `get_treasury_info` - Treasury node metadata: what role Nirium holds on DeFindex vaults, what it can and cannot do, fees, security notes
- `get_treasury_vault` - Read a DeFindex vault's roles, assets and managed funds. Pass `holder` to also get that account's balance in the vault's asset
- `get_treasury_vaults` - List DeFindex vaults Nirium has deployed or read, on the current network
- `get_treasury_strategy_asset` - Read which asset a DeFindex strategy manages, as declared by the strategy itself - pairs it correctly before deploying a vault
- `withdraw_from_treasury_vault` (builds unsigned XDR) - Build an UNSIGNED XDR to withdraw from a DeFindex vault. Omit `shares` to withdraw everything the account holds
- `set_treasury_rebalance_manager` (builds unsigned XDR) - Build an UNSIGNED XDR handing the RebalanceManager role to a new address. Only the vault's current Manager can sign it - the same door that grants Nirium the role also revokes it.
- `submit_treasury_tx` - Broadcast a treasury XDR you already signed (withdraw or set-rebalance-manager) and wait for confirmation


## Paying any x402 seller

`pay_x402_url` lets your assistant pay an API that charges with x402 on Stellar (`exact` scheme, USDC). The assistant chooses the URL. You choose the limits, in the server config, and no tool can change them.

```json
"env": {
  "STELLAR_SECRET_KEY": "S...",
  "NIRIUM_PAY_MAX_PER_PAYMENT": "0.10",
  "NIRIUM_PAY_MAX_PER_DAY": "1",
  "NIRIUM_PAY_ALLOWED_HOSTS": "api.example.com"
}
```

- **Off by default.** Without both limits it pays nobody and says what is missing.
- **Testnet by default.** Mainnet also needs `STELLAR_NETWORK=mainnet`, `SOROBAN_RPC_URL` and the list of allowed hosts. Hosts are exact: no wildcards, and a subdomain is a different host.
- **Checked before signing:** the price, today's spend, the network, that the asset is USDC, and that the signed payment expires within 10 minutes. If a check fails, nothing is signed.
- **Only public `https` URLs.** Addresses on your computer or your network are refused and redirects are not followed. For development, a loopback host you list by hand (`localhost:3000`) works over `http`, on testnet only.
- **`paid: "unknown"`** means the signed payment was sent and the seller did not confirm it. It may still settle, so it stays counted. Check the account before paying again.

**Receipts.** With `NIRIUM_PAY_RECEIPTS=1` each payment leaves a receipt signed with your key, and so does each price that was refused, with the reason. A refused payment leaves nothing on the ledger, so that receipt is the record of it. Receipts are public: they carry the URL without its query string, the price, who was going to be paid, your limits and the `purpose` the assistant wrote. Leave this off if your URLs or purposes contain personal data.

**What the limits do not cover**

- They apply to `pay_x402_url` only. `get_premium_market` and `get_mpp_market` have a fixed price and are not counted.
- They are enforced by this server, not by the ledger. A program that can read your key, or edit this config or the spend file, can go around them. An assistant that can also run commands on your computer is such a program. Use a wallet that holds only what you are willing to spend.
- The day's budget counts what was signed, which can be more than what settled. It resets at 00:00 UTC and is kept in `~/.nirium/`, one file per account and network, shared by every copy of this server on the same computer.
- Nirium does not review sellers. A payment on the ledger cannot be reversed.

A full walk-through in Claude Code, with the key read from the environment, a seller you run yourself and an over-cap route that is refused: [`examples/mcp-client-spending-cap`](https://github.com/nirium-protocol/nirium/tree/main/examples/mcp-client-spending-cap).

This runs on your computer and signs with your key, which never leaves it. The payment goes from your wallet to the seller you call, and no Nirium server is in between. Nirium receives money only when the seller is Nirium, as in the live check below, and takes no fee on any other payment. With receipts on, the receipt is sent to the node in `AGENT_API_URL` after the fact.

Live check, 22 Dec 2026, testnet: with limits of 0.05 USDC per payment and per day, one payment settled ([`d32a020f…5645`](https://stellar.expert/explorer/testnet/tx/d32a020f5f974e3c0d3906575d2f1af802526b5efacef70836cf439ff84f5645), [receipt](https://nirium.xyz/verify?cid=QmXvinw3TjoBEQMgqPAahLyUrAyQjnr7bXEqGN1ZwMZw3J)) and, after a restart, the next one was refused for the daily limit ([receipt](https://nirium.xyz/verify?cid=QmNm7m499yQVk5uo1avJ5tDEEio5J1d93wBmy326gLDfwV)). A Nirium self-test, not third-party use.

## Environment variables

| Variable | Required | Purpose |
|---|---|---|
| `AGENT_API_URL` | No (defaults to `http://127.0.0.1:3002`) | Nirium agent API base URL |
| `STELLAR_SECRET_KEY` | For paid tools | Funds x402 and MPP payments |
| `NIRIUM_API_KEY` | For `stop_loop` and the treasury exits | Agent API key from [nirium.xyz/keys](https://nirium.xyz/keys) |
| `STELLAR_NETWORK` | No (defaults to `testnet`) | `testnet` or `mainnet` |
| `NIRIUM_MCP_TREASURY` | No (off by default) | `1` loads the seven treasury tools, on testnet only |
| `NIRIUM_PQ_SEED` | For `pq: true` | ML-DSA-65 seed (64 hex chars) for post-quantum signatures on anchored receipts. Create and register it with `nirium pq keygen` and `nirium pq register` (nirium-cli 4.2.0+) |
| `NIRIUM_PAY_MAX_PER_PAYMENT` | To pay other sellers | Most USDC one payment may cost, e.g. `0.10` |
| `NIRIUM_PAY_MAX_PER_DAY` | To pay other sellers | Most USDC per UTC day, e.g. `1` |
| `NIRIUM_PAY_ALLOWED_HOSTS` | On mainnet, to pay other sellers | Hosts that may be paid, separated by commas |
| `NIRIUM_PAY_RECEIPTS` | No (off by default) | `1` anchors a signed, public receipt of every payment and every refused price |
| `NIRIUM_PAY_STATE_FILE` | No | Where today's spend is kept. Defaults to a file in `~/.nirium/` |
| `SOROBAN_RPC_URL` | **Yes on mainnet** | Soroban RPC endpoint. Testnet falls back to the public one; mainnet has no open public RPC, so paid tools stay disabled until you set this. [Providers](https://developers.stellar.org/docs/data/apis/rpc/providers) |

### A note on anchoring

`anchor_audit_record` is tamper-evident, not tamper-proof: anyone can check later whether the data still matches its CID, but nothing stops someone from changing a copy. The `anchoredAt` time comes from the Nirium node's clock, not from a trusted timestamp. It is not notarization and carries no legal presumption of authenticity.

**Put the context inside the record.** What settles a dispute is what the payment or action was for: the order or quote id, amount, asset, who approved it, the request served. Put that inside `record`. Only what is inside the record is covered by its hash and by the signature; `txHash`, `network` and `tag` are node metadata, outside it.

**Sign it (`sign: true`).** With `sign: true` the tool signs `nirium-audit-v1:<content_sha256>` with the server's `STELLAR_SECRET_KEY`, so the receipt says which key declared it, and `npx nirium-cli verify` shows `SIGNATURE: VALID`. `agentId` adds a label (max 64 characters). It is off by default because it publishes that public key with the receipt. Without `STELLAR_SECRET_KEY` the call anchors nothing and says why, and if the node does not confirm the same key in `attestedBy` the tool returns an error instead of an unsigned receipt.

```json
{ "record": { "order": "A-12", "amount": "0.05", "asset": "USDC", "approvedBy": "policy-v1" }, "sign": true, "agentId": "my-agent" }
```

Live check, 29 Nov 2026, testnet: a signed call through the tool anchored [`QmSP1XGuFL2sgULzugG3YjREfegdAjRzaKyTcK5bamkhTe`](https://nirium.xyz/verify?cid=QmSP1XGuFL2sgULzugG3YjREfegdAjRzaKyTcK5bamkhTe); `npx nirium-cli verify` gives `HASH: MATCH`, `SIGNATURE: VALID` and `VERIFICATION PASSED`. A Nirium self-test, not third-party use.

**Post-quantum signature (`pq: true`).** Together with `sign: true`, `pq: true` also signs the same statement with ML-DSA-65 (NIST FIPS 204), using the seed in `NIRIUM_PQ_SEED`. A receipt is kept for years, and its ed25519 signature is what a large quantum computer could forge one day. Only the public key and the signature are sent, never the seed. The second signature counts only if the account of `STELLAR_SECRET_KEY` registered that key before the receipt: run `nirium pq register --pq-seed-env NIRIUM_PQ_SEED` once (only the account's first registration counts). Without `sign: true` or without the seed the call anchors nothing and says why, and if the node does not confirm it (`pqAttested`) the tool returns an error. `npx nirium-cli verify <cid> --require-pq` checks both signatures and the registration. It protects the receipt, not the payment.

Live check, 8 Dec 2026, testnet: a fresh account registered its key ([`a6e2c658…0056`](https://stellar.expert/explorer/testnet/tx/a6e2c65887849b1080446dd25eaa5b18b60df27969263f2101c11be4ff0d0056)), the tool anchored [`Qmf93QKr…At5t`](https://nirium.xyz/verify?cid=Qmf93QKrMXbL37ZoJBhTCFEg1kuLVQY6mCs3h8qfk6At5t) with `sign: true, pq: true`, and `nirium verify --require-pq` passed. A Nirium self-test, not third-party use.

Anchor a **hash** of your data rather than the data itself. Nobody can guarantee that something is deleted from IPFS (anyone with the CID may have kept a copy), so raw personal data could outlive any erasure request.

## Run from source

```bash
git clone https://github.com/nirium-protocol/nirium
cd nirium/packages/mcp
npm install --legacy-peer-deps
AGENT_API_URL=https://nirium-agent.fly.dev npx tsx src/index.ts
```

The flag is needed here because `@stellar/mpp` asks for an older `@stellar/stellar-sdk` than the one this repo uses. Installing the published package with `npx -y nirium-mcp` doesn't need it.

## License

Apache-2.0 - see [LICENSE](https://github.com/nirium-protocol/nirium/blob/main/packages/mcp/LICENSE). You can use, change and share this code and its docs. When you share them, changed or not, keep the license and the credit in [NOTICE](https://github.com/nirium-protocol/nirium/blob/main/NOTICE).
