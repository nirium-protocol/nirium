# RouteDock manifest for an x402 route

An agent that uses [RouteDock](https://github.com/winsznx/routedock) can pay an API it has never seen, as long as the API publishes a signed manifest that says what it costs and who gets paid. This example adds that manifest to a route that already charges with `x402Serve()`.

> **Rewritten on 25 Dec 2026.** The first version described a Nirium endpoint that closed on 1 Dec 2026, and carried a copy of RouteDock's source because its npm package had no manifest signing yet. This one uses the published `@routedock/routedock` and a route of its own.

## Run it

```bash
npm install
cp .env.example .env    # PAYEE_SECRET and X402_FACILITATOR_API_KEY
npm run dev
```

```bash
curl http://localhost:3403/.well-known/routedock.json    # the signed manifest
curl -i http://localhost:3403/paid/report                # 402, with the price
```

A RouteDock client needs only the URL:

```ts
import { RouteDockClient } from '@routedock/routedock';

const client = new RouteDockClient({
    wallet: process.env.BUYER_SECRET!,
    network: 'testnet',
    expectedPayee: 'G...', // the seller's account, from a source you trust
});
const { data, txHash } = await client.pay('http://localhost:3403/paid/report', { maxAmount: '0.05' });
```

Set `expectedPayee`. The manifest names its own payee and is signed by that same key, so on its own the signature does not say whose key it is.

## How it works

| File | What it does |
| --- | --- |
| [`src/server.ts`](src/server.ts) | `x402Serve()` charges for `GET /paid/report`. Next to it, `GET /.well-known/routedock.json` serves the manifest, signed once at startup. |
| [`src/manifest.ts`](src/manifest.ts) | The manifest: network, USDC contract, price, payee and route. |

- RouteDock requires the account that gets paid to sign the manifest, so the server needs that account's secret key. `x402Serve()` alone needs only the address.
- RouteDock's client 0.7.0 looks for the x402 headers under other names (`X-Payment-Requirements`, `X-Payment-Response`). The server sends each header under both names. Without that, the client stops at the 402.

## Test it

```bash
npm run typecheck
npm test
```

The tests need no keys and no internet: the signature, RouteDock's own schema check, the price its client reads, a payee that does not match, and the 402.

To pay for real on testnet, set the three secrets in `.env` and run:

```bash
npm run testnet-proof:setup    # test XLM and USDC trustlines for both accounts
npm run testnet-proof          # starts the server and pays it once
```

In between, get test USDC for the buyer at <https://faucet.circle.com> (Stellar Testnet).

Last run, 25 Dec 2026: 0.02 USDC, testnet transaction [`e0ea67eb…`](https://stellar.expert/explorer/testnet/tx/e0ea67eb70e09dce2530d465b8bc970fdcf0e092a576dfd199ba61c8e76af396). The first version was paid on testnet too: [`5e042131…`](https://stellar.expert/explorer/testnet/tx/5e042131847a2260ae3150359807ce43f56d8180ce1956413c63b2b8c1d66693).

Not covered: RouteDock's MPP modes, and a payment on mainnet.
