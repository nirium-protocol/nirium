# Charge for an Express route with x402

One Express route that costs $0.02 in USDC per request, on Stellar testnet. Without a payment it answers `402` with the price. With one, it answers with the data.

## Run it

```bash
npm install
cp .env.example .env    # PAY_TO and X402_FACILITATOR_API_KEY
npm run dev
```

- `PAY_TO` is your Stellar address (`G...`), with a USDC trustline. The server needs no secret key.
- `X402_FACILITATOR_API_KEY` is free: <https://channels.openzeppelin.com/testnet/gen>. The facilitator checks and settles the payments. It is an independent service, run by OpenZeppelin.

```bash
curl -i http://localhost:3402/paid/report
```

You get `402 Payment Required`, and the price in the `payment-required` header.

## Pay for it

Put a second testnet key, one that holds test USDC (<https://faucet.circle.com>, Stellar Testnet), in `STELLAR_SECRET_KEY`, and in another terminal:

```bash
npm run pay
```

```
200 { report: 'Example report', rows: [ ... ] }
transaction: d68f0777...
```

Last run, 25 Dec 2026: 0.02 USDC, testnet transaction [`d68f0777…`](https://stellar.expert/explorer/testnet/tx/d68f07777bbd98f0248e42f4214de26860b6db7bbd8ae7317c55d4a1d7e525d8).

## Make it yours

[`src/app.ts`](src/app.ts) is the whole integration: `x402Serve()` in front, your own route behind it.

| Variable | Default | |
| --- | --- | --- |
| `PAY_TO` | | Where the payments land |
| `X402_FACILITATOR_API_KEY` | | One key per network |
| `X402_PRICE` | `$0.02` | Price per request, in USDC |
| `X402_NETWORK` | `stellar:testnet` | `stellar:pubnet` for mainnet, with a key from <https://channels.openzeppelin.com/gen> |
| `PORT` | `3402` | |

By default `x402Serve()` does not stop a payment from being sent twice, and it does not limit requests. For that, add a [`guard`](../../packages/sdk/README.md#x402serve-charging-your-own-api), as [deploy-x402-vercel](../deploy-x402-vercel) does.

## Test it

```bash
npm run typecheck
npm test
```

The tests run the middleware against a local facilitator, so they need no keys and no internet.

> **Rewritten on 25 Dec 2026.** The version before it set no facilitator key and did not say it needed one.
