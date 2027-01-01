# Pay for an x402 API in 5 minutes

A script that pays 0.05 test USDC for one API call on Stellar testnet. Nothing here uses real money.

You need [Node.js](https://nodejs.org) 22.12 or newer. To charge for your own API instead, see [`x402Serve()` in the README](../README.md#quickstart-charge-for-your-api).

## 1. Create a project

```bash
mkdir nirium-x402-demo
cd nirium-x402-demo
npm init -y
npm install nirium @stellar/stellar-sdk
```

## 2. Get a test account with test USDC

Save this as `setup.mjs`. It creates a new testnet account, writes its key to `.env`, and buys 2 test USDC with the free test XLM:

```js
// setup.mjs
import { writeFileSync } from 'node:fs';
import { Asset, Horizon, Keypair, Networks, Operation, TransactionBuilder } from '@stellar/stellar-sdk';

const server = new Horizon.Server('https://horizon-testnet.stellar.org');
const usdc = new Asset('USDC', 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5'); // Circle's testnet USDC
const keypair = Keypair.random();

writeFileSync('.env', `STELLAR_SECRET_KEY=${keypair.secret()}\n`, { flag: 'wx' }); // stops if .env exists
await fetch(`https://friendbot.stellar.org?addr=${keypair.publicKey()}`);           // free test XLM
console.log('Account:', keypair.publicKey());

async function send(operation) {
  const account = await server.loadAccount(keypair.publicKey());
  const tx = new TransactionBuilder(account, { fee: '100000', networkPassphrase: Networks.TESTNET })
    .addOperation(operation)
    .setTimeout(120)
    .build();
  tx.sign(keypair);
  await server.submitTransaction(tx);
}

await send(Operation.changeTrust({ asset: usdc })); // lets the account hold USDC

try {
  await send(Operation.pathPaymentStrictReceive({
    sendAsset: Asset.native(),
    sendMax: '100',
    destination: keypair.publicKey(),
    destAsset: usdc,
    destAmount: '2',
    path: [],
  }));
  console.log('Ready: 2 test USDC');
} catch {
  console.log('No test USDC for sale right now. Get some at https://faucet.circle.com for the account above.');
}
```

```bash
node setup.mjs
```

Keep `.env` out of git. The key in it is for testnet only.

## 3. Pay for a call

Save this as `pay.mjs`:

```js
// pay.mjs
import { Agent } from 'nirium';

const agent = new Agent({ baseUrl: 'https://nirium-agent.fly.dev' }); // testnet

agent.initX402({
  secretKey: process.env.STELLAR_SECRET_KEY,
  network: 'stellar:testnet',
  maxAmountPerPayment: '$1', // a higher price is refused before anything is signed
});

const response = await agent.x402Fetch('https://nirium-agent.fly.dev/api/v1/premium/market');
if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);

console.log(await response.json());

const settlement = JSON.parse(Buffer.from(response.headers.get('payment-response'), 'base64'));
console.log('Paid:', `https://stellar.expert/explorer/testnet/tx/${settlement.transaction}`);
```

```bash
node --env-file=.env pay.mjs
```

What happens: the first answer is `402 Payment Required` with the price. `x402Fetch()` signs a USDC transfer with your key, sends the request again and returns the data. If the price is above `maxAmountPerPayment` ($1 by default), it throws `X402SpendCapError` and signs nothing.

## 4. Check the payment

Open the link it printed. The USDC goes from your account to the seller. The transaction's source is another account, the facilitator, which pays the network fee.

A `200` with data does not prove a payment on its own; the settled transaction does.

## Pay any other API

Change the URL. Any API that answers with x402 v2 and takes USDC on the network you configured works the same way. For real USDC, use `network: 'stellar:pubnet'` with a mainnet account of its own, and keep in it only what you are willing to spend.

## If something fails

| You see | Do this |
| --- | --- |
| `EEXIST: file already exists, open '.env'` | You already ran `setup.mjs`. Use that account, or delete `.env` to make a new one |
| `x402 client not initialized` | Call `agent.initX402()` before `agent.x402Fetch()` |
| `402` reaches your code | Use `agent.x402Fetch()`, not `fetch()`. If you do, run it again: the hosted testnet facilitator sometimes fails on the first try |
| `X402SpendCapError` | The price is above your cap. Raise it on purpose, for example `maxAmountPerPayment: '$5'` |
| `HostError: Error(Contract, #13)` | The account has no USDC trustline. Run `setup.mjs` again with a new `.env` |

## In Python

```bash
pip install nirium
```

The same call is `init_x402()` and `x402_fetch()`: see the [Python SDK](../packages/sdk-python/README.md#x402---pay-per-request). For a LangChain agent, use [`examples/langchain-x402-agent`](../examples/langchain-x402-agent).

## Next

- Give each agent a [daily budget](../examples/x402-policy-daily-budget).
- Record why a payment was made, or refused, with a [signed receipt](../README.md#quickstart-your-first-receipt).

---

**🇪🇸 En español:** [docs/es/quickstart-x402.md](./es/quickstart-x402.md)
