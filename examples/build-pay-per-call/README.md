# Pay-per-call API and an agent with a daily budget (testnet)

A seller charges $0.01 per question over x402. An agent pays for its questions
until its daily budget runs out, and the next call is refused before anything is
signed. The replies are canned: put your own model behind the route.

Testnet only: no real funds, no custody, no payouts to third parties. The money
goes straight from the agent's account to the seller's.

```
src/seller.ts    x402Serve: GET /v1/answer?q=... for $0.01
src/agent.ts     initX402 + x402Fetch, one question at a time, stops at the first DENY
src/policy/      the daily-budget policy, copied unchanged from ../x402-policy-daily-budget
src/setup.ts     two throwaway testnet accounts and the .env file
test/            offline tests
```

## Run it

Requires Node.js >= 22.12.0.

```bash
cd examples/build-pay-per-call
npm install
npm run setup     # once: accounts, trustlines, 0.1 testnet USDC, facilitator key -> .env
npm run seller    # terminal 1
npm run agent     # terminal 2
```

`setup` buys the USDC with Friendbot XLM on the testnet order book, because the
[Circle faucet](https://faucet.circle.com) needs a browser. It writes secrets only
to `.env` and stops if that file already exists. To use your own accounts, fill in
[`.env.example`](./.env.example) instead.

## What happens

1. The agent asks, the seller answers `402` with the price, and the SDK builds the payment.
2. The policy sees the exact amount about to be signed. If it still fits in today's
   budget (0.03 USDC, `DAILY_CAP`), it answers `ALLOW`, the SDK signs and the facilitator settles.
3. The fourth call does not fit. The policy answers `DENY`, `x402Fetch` throws
   `X402PolicyError`, and the agent stops without asking the fifth question.

## Testnet run, 24 Dec 2026 (UTC)

`nirium` 0.25.1 and `@x402/*` 2.35.0 from npm, Node.js 24.11.1. Output of `npm run agent`:

```
daily budget: 300000 base units

Q: What is x402?
A: A way to pay for an HTTP request: the server answers 402 with a price, the client pays and retries.
PAID  tx=f0b616653ea9346e706a49c313b2f1b044c3b6ff713c55b2c917e4e4bfc9c674

Q: What is a trustline?
A: The entry that lets a Stellar account hold an asset such as USDC.
PAID  tx=688311e750a7d279b08658130381e4d9e825fab0d11b59a488f9d0d69293764a

Q: What is a base unit?
A: The smallest amount of an asset. USDC on Stellar has 7 decimals, so 0.01 USDC is 100000.
PAID  tx=dacce77a961cc646d91338f81e21d53b126fe47824f13d75c033b62fb47852c5

Q: What is a facilitator?
DENY  daily cap 300000 exceeded: spent 300000, requested 100000

policy outcomes: ALLOWED, SIGNED, ALLOWED, SIGNED, ALLOWED, SIGNED, DENY
signatures: 3
```

`policy outcomes` is what the SDK reported through `onDecision`. The `DENY` has no
`SIGNED` after it: the signer was never called.

| Call | Settlement | Ledger |
|---|---|---|
| 1 | [`f0b61665...c9c674`](https://stellar.expert/explorer/testnet/tx/f0b616653ea9346e706a49c313b2f1b044c3b6ff713c55b2c917e4e4bfc9c674) | 6413563 |
| 2 | [`688311e7...93764a`](https://stellar.expert/explorer/testnet/tx/688311e750a7d279b08658130381e4d9e825fab0d11b59a488f9d0d69293764a) | 6413564 |
| 3 | [`dacce77a...7852c5`](https://stellar.expert/explorer/testnet/tx/dacce77a961cc646d91338f81e21d53b126fe47824f13d75c033b62fb47852c5) | 6413566 |
| 4 | none: `DENY` | |

Each one moved 0.01 USDC from the agent
([`GDPREEFB...NE5W7`](https://stellar.expert/explorer/testnet/account/GDPREEFBJIML5NWZIRSBFDRBJMK6JRT3EB77HUF6XTRRW4EAF23NE5W7))
to the seller
([`GBBXYYE3...TUPKX`](https://stellar.expert/explorer/testnet/account/GBBXYYE35SOA5FKV3ZJ5D5AEGK3EPGN3RF5CMLK34VIFHBLI6RVTUPKX)).
Balances on Horizon after the run: 0.07 USDC and 0.03 USDC.

## Tests

```bash
npm test            # offline
npm run typecheck
```

They check the `402` challenge (price, network, seller, no answer leaked), that the
budget allows three calls and denies the fourth, that the agent stops at the first
`DENY`, and that any other failure is thrown instead of being reported as a budget stop.

## Limits

- The budget lives in the agent's memory: a restart starts it again at zero. For a
  shared or durable budget, see the SQL in [`src/policy/budget-store.ts`](./src/policy/budget-store.ts).
- It counts what the policy allowed, not what settled, and code that holds the key can
  sign without asking it. More in [What this does not solve](../x402-policy-daily-budget/README.md#what-this-does-not-solve).
- The policy checks the amount, not who gets paid. [`build-content-licensing`](../build-content-licensing)
  shows how to refuse any other recipient.
- The seller runs the route before the payment settles and sends the answer after. If
  settlement fails, the work is done and unpaid, which matters once a real model is behind it.
- For a plain x402 server on Express, see [`express-x402`](../express-x402). For replay
  protection and rate limits, see `guard` in the [SDK README](../../packages/sdk/README.md#x402serve-charging-your-own-api).
