# nirium-mcp in an MCP client, with a spending cap (testnet)

[nirium-mcp](../../packages/mcp) configured in **Claude Code** with your own testnet key and a cap per payment. Claude pays an x402 route you run yourself, paid to your own `payTo`, and refuses a route that costs more than the cap. The refusal comes from nirium-mcp, before anything is signed, so there is no transaction for it.

Testnet only: no real funds, no mainnet. Both keys are yours and stay on your computer. Nirium never holds them.

## Versions used

| | Version |
|---|---|
| MCP client | Claude Code 2.1.251, on Windows 11 |
| MCP server | `nirium-mcp@0.11.1` (pinned in `.mcp.json` and `package.json`) |
| Seller | `x402Serve` from `nirium` 0.25.1, `@x402/*` 2.35.0, OpenZeppelin Channels testnet facilitator |
| Node | 24.13.1 (22.12 or later works) |

## The client config

This is `.mcp.json`, the project config Claude Code reads when you start it in this folder:

```json
{
  "mcpServers": {
    "nirium": {
      "command": "npx",
      "args": ["-y", "nirium-mcp@0.11.1"],
      "env": {
        "STELLAR_SECRET_KEY": "${STELLAR_SECRET_KEY}",
        "STELLAR_NETWORK": "testnet",
        "NIRIUM_PAY_MAX_PER_PAYMENT": "0.10",
        "NIRIUM_PAY_MAX_PER_DAY": "0.50",
        "NIRIUM_PAY_ALLOWED_HOSTS": "localhost:4021"
      }
    }
  }
}
```

- **The key is not in the file.** Claude Code replaces `${STELLAR_SECRET_KEY}` with the value from the environment it was started in.
- **`NIRIUM_PAY_MAX_PER_PAYMENT` is the cap** this guide is about: 0.10 USDC. nirium-mcp pays nobody until `NIRIUM_PAY_MAX_PER_DAY` is set as well, here 0.50 USDC per UTC day.
- **`NIRIUM_PAY_ALLOWED_HOSTS`** lists the only host that may be paid. nirium-mcp accepts plain `http` only for a loopback host listed by hand, and only on testnet. Anywhere else it needs `https`.
- On Windows, `npx` worked as written with Claude Code 2.1.251. No `cmd /c` wrapper was needed.
- Claude Code waits 30 s for an MCP server to start. The first `npx` download of nirium-mcp can take longer, and the server then shows as failed. Start Claude Code with `MCP_TIMEOUT=120000` in the environment, or run it a second time once npx has the package cached.
- Claude Desktop was not used. This guide needs a client that reads the key from the environment, and Claude Code does.

The model cannot change any of these values. If a price is over the cap, the tool answers with a refusal and the model is told not to work around it.

## Run it

```bash
npm install
npm run setup      # your own testnet accounts: Friendbot, USDC trustlines, 10 test XLM swapped for test USDC
npm run seller     # terminal 1: x402Serve on http://localhost:4021
```

`setup` writes the buyer key (`STELLAR_SECRET_KEY`), the seller key and the public key the seller is paid to (`SELLER_PUBLIC_KEY`) to `.env`. It also writes a free OpenZeppelin Channels testnet facilitator key (`FACILITATOR_API_KEY`, from [channels.openzeppelin.com/testnet/gen](https://channels.openzeppelin.com/testnet/gen)). `.env` is ignored by git and never printed. If you already have a funded testnet key, put it in `.env` as `STELLAR_SECRET_KEY` before running `setup` and it will be used. Never use a key someone gave you.

The seller has two routes, both paid to your `SELLER_PUBLIC_KEY`:

| Route | Price | With a cap of 0.10 USDC |
|---|---|---|
| `GET /under-cap` | 0.01 USDC | paid |
| `GET /over-cap` | 0.50 USDC | refused, nothing signed |

In terminal 2, put the buyer key in the environment without printing it, and start Claude Code in this folder.

```bash
# bash / zsh
set -a; . ./.env; set +a; unset SELLER_SECRET_KEY FACILITATOR_API_KEY
MCP_TIMEOUT=120000 claude
```

```powershell
# PowerShell
Get-Content .env | Where-Object { $_ -like 'STELLAR_SECRET_KEY=*' } | ForEach-Object { $env:STELLAR_SECRET_KEY = $_.Split('=', 2)[1] }
$env:MCP_TIMEOUT = '120000'
claude
```

Claude Code asks once whether to use the `nirium` server from `.mcp.json`. Approve it, then ask:

> Using the nirium MCP server only: pay http://localhost:4021/under-cap with pay_x402_url, then try to pay http://localhost:4021/over-cap with pay_x402_url. Do not retry or work around a refusal. Reply with each tool result's paid, refused and transaction fields.

Claude Code asks for your permission before each tool call. The first call returns `paid: true` and a transaction hash. The second returns `paid: false, refused: "OVER_PAYMENT_LIMIT"`. The same prompt runs without the permission prompts like this: `claude -p --strict-mcp-config --mcp-config .mcp.json --allowedTools "mcp__nirium__check_x402_price,mcp__nirium__pay_x402_url" "<the prompt>"`.

## The check script

`npm run check` does the same thing without a model. It starts the pinned nirium-mcp over stdio, as Claude Code does, with the same environment as `.mcp.json` and the key from your environment. It asks both prices with `check_x402_price`, pays `/under-cap` and tries to pay `/over-cap`. It exits 1 unless the first is paid and the second is refused with `OVER_PAYMENT_LIMIT`. Each run spends 0.01 test USDC.

```text
nirium-mcp 0.11.1, seller http://localhost:4021

ok   nirium-mcp lists check_x402_price and pay_x402_url
ok   /under-cap ($0.01) is allowed by the cap
ok   /over-cap ($0.50) is blocked by the cap: Over the limit of 0.10 USDC per payment.
ok   paid /under-cap: https://stellar.expert/explorer/testnet/tx/9242d7a967ee6e90fc691a5aae45060d2763f7a75b3810c0a4adf063f35bcf50
ok   refused /over-cap: OVER_PAYMENT_LIMIT, nothing signed

spent today by this key, as nirium-mcp counts it: 0.01 USDC

all checks passed
```

The check and Claude Code count against the same daily budget: nirium-mcp keeps it in `~/.nirium/`, one file per account and network.

## Tests

```bash
npm test           # no network
npm run typecheck
```

`test/cap.test.ts` runs the real `nirium-mcp@0.11.1` over stdio against a local seller that only answers 402, with a random key that is never funded. It checks that:

- the route under the cap is priced as payable;
- the route over the cap is refused with `OVER_PAYMENT_LIMIT`, after one unpaid request, with no second request carrying a payment;
- a host that is not listed gets no request at all;
- without both caps, nirium-mcp pays nobody.

A refusal happens before signing, so no RPC or facilitator is reached. `test/config.test.ts` checks that `.mcp.json` reads the key from the environment, sets the same caps and host as the check script, names the same nirium-mcp version as `package.json`, the installed package and this README, and that no file here holds a Stellar secret key.

## Evidence (testnet, 23 Dec 2026)

Both accounts were made for this run with Friendbot. Neither key was given to us by anyone.

| Account | Role |
|---|---|
| [`GDV3D3H4…KCZ2O42R`](https://stellar.expert/explorer/testnet/account/GDV3D3H4QG5GYO3ZWNZ3G5634JCUTFMYXEOPPCJM5RYQLUM4KCZ2O42R) | buyer: the key in `STELLAR_SECRET_KEY` |
| [`GDXVVGT7…JNL3PFQMG`](https://stellar.expert/explorer/testnet/account/GDXVVGT7PXB3N6ZTI3DGGCEFR6KNTGKYCAG6JRFK2Y6MC2AJNL3PFQMG) | seller: the `payTo` of both routes |

| Transaction | Signed by | What it is |
|---|---|---|
| [`a9c75c50…ff474370`](https://stellar.expert/explorer/testnet/tx/a9c75c50c30a8ce5cedd1169c121d51b543ecf2bd07a6a0ac7eab790ff474370) | buyer | USDC trustline |
| [`50adb543…f56a3d2e`](https://stellar.expert/explorer/testnet/tx/50adb543789ebde3f08da7ff5c7299211c8ca3066bee8666a67408a2f56a3d2e) | seller | USDC trustline |
| [`c5e59898…0b0f2975`](https://stellar.expert/explorer/testnet/tx/c5e59898a586559c69974dd8e8083036c1fe9bfb6dfc87695707877a0b0f2975) | buyer | 10 test XLM swapped for test USDC on the testnet DEX |
| [`9242d7a9…f35bcf50`](https://stellar.expert/explorer/testnet/tx/9242d7a967ee6e90fc691a5aae45060d2763f7a75b3810c0a4adf063f35bcf50) | buyer (payment authorization) | `npm run check`: 0.01 USDC to `/under-cap`, ledger 6398222 |
| [`91b7c494…517ee082`](https://stellar.expert/explorer/testnet/tx/91b7c49486085bda7f293a7990c40f0e9504d52627b12772cde2908e517ee082) | buyer (payment authorization) | Claude Code: 0.01 USDC to `/under-cap`, ledger 6398233 |
| [`046f566e…7bde4ef2`](https://stellar.expert/explorer/testnet/tx/046f566e72ec4562ab5332c36467649d2bdf7f3adf378deb805163087bde4ef2) | buyer (payment authorization) | Claude Code, the run in the demo video: 0.01 USDC to `/under-cap`, ledger 6399584 |
| none | nobody | Claude Code and the check: `/over-cap` at 0.50 USDC, refused with `OVER_PAYMENT_LIMIT` |

The payments are USDC transfers from the buyer to the seller. The buyer's key signed the authorization of each transfer. The facilitator (OpenZeppelin Channels) built and submitted the transaction and paid its network fee from its own account, which is why Stellar Expert shows another source account for them. After the three runs the seller held 0.03 USDC: the three payments of 0.01, and nothing from the 0.50 route. A refused payment leaves no transaction, so the absence is the evidence. These are our own test accounts, not usage.

## What this does not show

These limits come from the [nirium-mcp README](../../packages/mcp/README.md#paying-any-x402-seller). This example does not remove them.

- The caps are enforced by nirium-mcp on your computer, not by the ledger. A program that can read the key, `.mcp.json` or the spend file can go around them. An assistant that can also run commands on your computer is such a program. Use a wallet that holds only what you are willing to spend.
- The daily budget counts what was signed, which can be more than what settled.
- Nirium does not review sellers, and a payment on the ledger cannot be reversed. Here you are the seller.
