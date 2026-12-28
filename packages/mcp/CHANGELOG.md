# Changelog

All notable changes to the `nirium-mcp` package are documented here.

## Unreleased

- `get_reporting_summary` describes the real default period: the node starts at 2026-01-01, not 30 days ago.

## 0.11.1 - 2026-12-23

- `zod` 3 to 4, clears [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5) (memory use when validating very long lists). No tool of this server takes a list, so it was not exposed through them. Same 11 tools, names and arguments.
- Still reported by `npm audit`: `mppx` 0.6 (GHSA-vc9j-9wph-qghj, GHSA-727h-3vm5-qwq6), for servers on Tempo that pay network fees for their clients. This server does not do that. The fixed 0.8.2 is outside the range `@stellar/mpp` 0.7.1 accepts.

## 0.11.0 - 2026-12-23

- New `pay_x402_url`: pays any x402 seller on Stellar (`exact`, USDC), not only Nirium's route. Off until the person who runs the server sets `NIRIUM_PAY_MAX_PER_PAYMENT` and `NIRIUM_PAY_MAX_PER_DAY`. No tool can change them. On mainnet `NIRIUM_PAY_ALLOWED_HOSTS` is required too.
- New `check_x402_price`: asks a seller for the price without paying, and says whether the limits allow it.
- `NIRIUM_PAY_RECEIPTS=1` anchors a signed receipt of every payment, and of every price that was refused and why. Off by default, because receipts are public.
- `get_wallet_info` reports the limits and today's spend as `payAnySeller`. The server lists 11 tools by default and 18 with treasury on.

## 0.10.1 - 2026-12-16

- README only, so the npm page shows the README updated in #620 (receipt extensions from nirium 0.25.0, current versions). No code change.

## 0.10.0 - 2026-12-08

- `anchor_audit_record` takes `pq: true` (with `sign: true`): it also signs `nirium-audit-v1:<content_sha256>` with ML-DSA-65 (NIST FIPS 204) using the seed in the new `NIRIUM_PQ_SEED` variable, and returns an error if the node does not confirm `pqAttested`. Only the public key and the signature are sent. Register the key once with `nirium pq register` (nirium-cli 4.2.0). Adds `@noble/post-quantum`. Same 9 tools.
- Live check on testnet, 8 Dec 2026: registration `a6e2c658…`, receipt `Qmf93QKr…`, `nirium verify --require-pq` passed.

## 0.9.1 - 2026-12-08

- README only: the MPP known issue named 0.6.13 as if it were the current version; it says the issue is still open. No code change.

## 0.9.0 - 2026-12-03

- Removed the tools whose node routes answer `410`: `start_loop`, `execute_demo`, `get_premium_signals`, `execute_paid_strategy`, `get_mpp_signals`, and the treasury tools `deploy_treasury_vault`, `deposit_to_treasury_vault`, `build_treasury_rebalance` and `execute_treasury_rebalance`. Treasury was tested only with the team's own funds and discontinued on 30 Nov 2026; the signals and strategy routes went with it.
- The treasury exits stay: `withdraw_from_treasury_vault`, `set_treasury_rebalance_manager` and `submit_treasury_tx`, plus the four read tools, still behind `NIRIUM_MCP_TREASURY=1` and testnet only. The server lists 9 tools by default and 16 with treasury on.
- Tool descriptions no longer say "invite-only"; `get_reporting_summary` describes x402 receipts and anchors.

## 0.8.0 - 2026-11-29

- `anchor_audit_record` takes `sign: true` (and an optional `agentId`): it signs `nirium-audit-v1:<content_sha256>` with `STELLAR_SECRET_KEY`, so the receipt names the declaring key. Off by default, since it publishes that public key. Without the key nothing is anchored; if the node does not confirm the same key in `attestedBy`, the tool returns an error.
- The tool description now tells the agent to put the context (order or quote id, amount, asset, approver, request served) inside `record`, because `txHash`, `network` and `tag` are outside the hash and the signature.

## 0.7.0 - 2026-11-28

- Treasury tools (the eleven DeFindex vault tools) are off by default and testnet-only. Set `NIRIUM_MCP_TREASURY=1` to load them on testnet; they never load with `STELLAR_NETWORK=mainnet`, where the treasury node is paused. Without the variable the server lists 14 tools instead of 25. `createNiriumMcpServer({ treasury: true })` does the same in code, and still never on mainnet. `get_wallet_info` reports the state as `treasuryTools`.
- `mcpName` in package.json and a `server.json`, to list the server in the MCP Registry as `io.github.nirium-protocol/nirium-mcp`.
- Package description: receipts, Reporting and x402; treasury is no longer in it.

Known issue in 0.6.13: the `get_mpp_*` tools go through `@stellar/mpp` 0.7.1, which does not support `@stellar/stellar-sdk` 17 yet; the same client fails in `nirium` 0.20.0 with `toEnvelope(...).v1 is not a function` (checked on testnet on 23 Nov 2026). The tools were not re-run on 0.6.13. Use `nirium-mcp@0.6.12` if you need MPP until a fixed `@stellar/mpp` is published. The x402 tools are not affected.

## 0.6.13 - 2026-11-23

Dependencies move to `@stellar/stellar-sdk` ^17.4.0 and `@x402/*` ^2.32.0 (Protocol 30 is on mainnet; `@x402/stellar` 2.32 requires stellar-sdk 17). No tool or behavior change.

## 0.6.12 - 2026-11-22

`anchor_audit_record` tool description: it said IPFS content "cannot be deleted". Corrected: nobody can guarantee that something is deleted from IPFS. The advice is unchanged (anchor a hash, not raw personal data). No behavior change.

## 0.6.11 - 2026-11-22

README: the Audit Trail note said IPFS content "cannot be deleted". Corrected: nobody can guarantee deletion from IPFS, because anyone with the CID may have kept a copy; the advice is unchanged (anchor a hash, not personal data). No code change.

## 0.6.10 - 2026-11-21

From #388 (thanks to @sparkysolutions10-pixel):

- An empty `AGENT_API_URL`, `STELLAR_SECRET_KEY`, `NIRIUM_API_KEY` or `SOROBAN_RPC_URL` now counts as unset and falls back to the default. Before, an empty `SOROBAN_RPC_URL` turned testnet payments off and an empty `AGENT_API_URL` broke every call. Options passed in code still win.
- If the x402 signer or the MPP client can't start (for example, a malformed `STELLAR_SECRET_KEY`), paid tools are turned off and say why ("Payment tools unavailable: Failed to initialize ...") instead of failing later with an opaque error.
- The server is built by an exported `createNiriumMcpServer(options)`, which the new test suite uses. `npx nirium-mcp` starts the same way as before.
- A test for every tool, run in CI together with the clean-install check.

## 0.6.9 - 2026-11-19

`anchor_audit_record`: the tool description no longer says "immutable integrity seal". It now says tamper-evident, not tamper-proof (a changed document no longer matches its CID). README: same wording, and says `anchoredAt` comes from the node's clock.

## 0.6.8 - 2026-11-17

README: a short note on what a receipt adds over the ledger, with a link to the design FAQ. No code change.

## 0.6.7 - 2026-11-17

Package description and keywords updated. No code change.

## 0.6.6 - 2026-11-16

### Changed

- `deploy_treasury_vault`, `deposit_to_treasury_vault`, `set_treasury_rebalance_manager` and `build_treasury_rebalance` now say they are invite-only on mainnet (institutional key; the agent returns 403 to free keys since 16-nov-2026) and open on testnet. Withdraw is unchanged. Descriptions and README only, no behaviour change.

## 0.6.5 - 2026-11-12

### Changed

- README leads with Audit Trail (`anchor_audit_record`) and how to verify its receipts. Docs only, no tool change.

## 0.6.4 - 2026-11-05

### Fixed

- `npm install nirium-mcp` left the server unable to boot at all on a clean install - `Cannot find package 'viem'` from `mppx`'s own EVM client code (`mppx/dist/evm/client/Charge.js`), a peer dependency `mppx` requires but never declares in `peerDependenciesMeta` ([#118](https://github.com/nirium-protocol/nirium/issues/118)). `viem` is now a direct dependency, so npm installs it automatically.
- Descriptions (`package.json`, README, and the `get_reporting_summary` tool text) no longer say "x402/MPP" as if both were settling payments. No MPP payment has ever settled; the MPP tools are described as experimental.
- The local-dev `AGENT_API_URL` default (README and `src/index.ts`'s own usage example) was `http://127.0.0.1:3001` - the documented quickstart runs the agent on `3002` via `master.ts`. Now `3002`.

### Changed

- `@x402/core`/`@x402/fetch`/`@x402/stellar` ^2.28.0 -> ^2.29.0.

## 0.6.3 - 2026-10-11

### Added

- README: documents the 11 Treasury tools (`get_treasury_info`, `get_treasury_vault`, `get_treasury_vaults`, `get_treasury_strategy_asset`, `deploy_treasury_vault`, `deposit_to_treasury_vault`, `withdraw_from_treasury_vault`, `set_treasury_rebalance_manager`, `build_treasury_rebalance`, `submit_treasury_tx`, `execute_treasury_rebalance`), missing since they shipped. Text taken from each tool's own description in the code. Says which build an unsigned XDR, which signs with Nirium's own key (`execute_treasury_rebalance`, invite-only), and under what condition.

### Fixed

- `prepublishOnly: npm run build` added, so a future publish can't skip the build the way 0.6.1 did.
- README: "Run from source" and the LICENSE link pointed to the old `nirium-sdk` repo.
- Removed long dashes from README.

## 0.6.2 - 2026-10-11

Replaces 0.6.1, which was published broken (see below). No code change beyond the version bump.

### Fixed

- 0.6.1 was published from a directory where `npm install` had failed (the preexisting `@stellar/stellar-sdk` peer conflict with `@stellar/mpp`) and `npm run build` never ran, so the tarball shipped without `dist/`. `nirium-mcp@0.6.1` is deprecated on npm; do not install it.

## 0.6.1 - 2026-10-11

No new tools and no change to any tool. Package metadata and the reported version only.

### Changed

- The server version, the startup log line and the code header no longer have `0.6.0` written by hand. The version is read from `package.json`, so the server reports the version that was installed (0.6.0 reported itself correctly only until the next bump).
- `package.json` `repository` now points to `nirium-protocol/nirium` with `directory: packages/mcp`, and `bugs.url` to `nirium-protocol/nirium/issues` (both pointed to the old `nirium-sdk` repo).
