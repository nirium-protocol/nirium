# A paid API on Vercel

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fnirium-protocol%2Fnirium%2Ftree%2Fmain%2Fexamples%2Fdeploy-x402-vercel&env=PAY_TO,X402_FACILITATOR_API_KEY&envDescription=The%20Stellar%20account%20that%20gets%20paid%2C%20and%20a%20free%20facilitator%20key&envLink=https%3A%2F%2Fgithub.com%2Fnirium-protocol%2Fnirium%2Ftree%2Fmain%2Fexamples%2Fdeploy-x402-vercel%23before-you-deploy)

An API route that costs 0.01 USDC on Stellar testnet, ready for Vercel. The buyer pays with [x402](https://www.x402.org) and the USDC goes straight to your account.

It uses [`@x402/next`](https://www.npmjs.com/package/@x402/next), the official x402 wrapper for Next.js. The payment is checked before your code runs, and settles only if your code answers without an error.

> Rewritten on 25 Dec 2026. The version before it answered `503` to every request, so nobody could pay it.

## Before you deploy

The button asks for two values. Both are free on testnet:

- **`PAY_TO`**: the account that gets paid. Only its public key (`G...`), and it needs a USDC trustline. The script in the [payment guide](../../docs/quickstart-x402.md) makes one.
- **`X402_FACILITATOR_API_KEY`**: open [channels.openzeppelin.com/testnet/gen](https://channels.openzeppelin.com/testnet/gen) and copy it.

## Try it

Without a payment it answers `402 Payment Required`:

```bash
curl -i https://your-domain.vercel.app/api/ascii
```

The `PAYMENT-REQUIRED` header holds the price and the account to pay, as base64 JSON. To read it:

```bash
curl -s -D - -o /dev/null https://your-domain.vercel.app/api/ascii \
  | grep -i '^payment-required:' | cut -d' ' -f2 | tr -d '\r' | base64 -d
```

To pay it, use `pay.mjs` from the [payment guide](../../docs/quickstart-x402.md) with your URL. It prints the drawing.

## Used payments and too many requests

The template answers `409` to a payment that was already used, and `429` to more than 30 requests a minute from one IP. Both are in `lib/guard.ts`.

By default it keeps that record in memory. Vercel can run several copies of your function and each one has its own memory, so a used payment could pass in another copy. Before real use, create a free [Upstash](https://upstash.com) Redis database and set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`. The template then uses it, through the store that comes with [`nirium`](../../packages/sdk/README.md#replay-and-rate-limit-guard-optional).

## Make it yours

| File | What it does |
| --- | --- |
| `app/api/ascii/route.ts` | The paid route. Put your own data here, and the price |
| `lib/x402.ts` | `paid(handler, price, description)`, which you can use on any other route |

`X402_NETWORK=stellar:pubnet` charges real USDC. It needs a mainnet account and a [mainnet key](https://channels.openzeppelin.com/gen).

## Run it on your computer

```bash
cd examples/deploy-x402-vercel
npm install
cp .env.example .env.local   # fill in both values
npm run dev                  # http://localhost:3000/api/ascii
npm test                     # a local facilitator, no keys and no network (Node 22.18 or later)
```
