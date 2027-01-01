# Charge for a Next.js route

A Next.js App Router route that costs 0.02 USDC on Stellar testnet. The buyer pays with [x402](https://www.x402.org) and the USDC goes straight to your account.

It uses [`@x402/next`](https://www.npmjs.com/package/@x402/next), the official x402 wrapper for Next.js. The payment is checked before your code runs, and settles only if your code answers without an error.

> Rewritten on 25 Dec 2026. The version before it answered `503` to every request, so nobody could pay it.

## Run it

You need two things, both free on testnet:

- **An account to get paid.** Only its public key (`G...`), and it needs a USDC trustline. The script in the [payment guide](../../docs/quickstart-x402.md) makes one.
- **A facilitator key.** Open [channels.openzeppelin.com/testnet/gen](https://channels.openzeppelin.com/testnet/gen) and copy it.

```bash
cd examples/nextjs-x402
npm install
cp .env.example .env.local   # fill in both values
npm run dev
```

Ask without paying:

```bash
curl -i http://localhost:3000/api/report
```

It answers `402 Payment Required`. The `PAYMENT-REQUIRED` header holds the price and the account to pay, as base64 JSON.

To pay it, use `pay.mjs` from the [payment guide](../../docs/quickstart-x402.md) with `http://localhost:3000/api/report` as the URL. It prints `200 { report: 'your data' }`. One of our runs: [`b4cd267e…`](https://stellar.expert/explorer/testnet/tx/b4cd267e5030b30a026761b0466ef593229af7730b28a49e35d82a39f4640ad5).

## Make it yours

| File | What it does |
| --- | --- |
| `app/api/report/route.ts` | The paid route. Put your own data here |
| `app/lib/x402.ts` | `paid(handler, description)`, which you can use on any other route |

| Variable | Needed | Default |
| --- | --- | --- |
| `PAY_TO` | yes | |
| `X402_FACILITATOR_API_KEY` | yes, unless you set your own facilitator | |
| `X402_NETWORK` | no | `stellar:testnet` |
| `X402_PRICE` | no | `$0.02` |
| `X402_FACILITATOR_URL` | no | OpenZeppelin Channels |

`X402_NETWORK=stellar:pubnet` charges real USDC. It needs a mainnet account and a [mainnet key](https://channels.openzeppelin.com/gen).

## Test

```bash
npm test          # a local facilitator, no keys and no network (Node 22.18 or later)
npm run typecheck
npm run build
```

This example has no limit on repeated requests. [`deploy-x402-vercel`](../deploy-x402-vercel) adds one.
