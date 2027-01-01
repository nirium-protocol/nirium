# Paga una API con x402 en 5 minutos

Un script que paga 0.05 USDC de prueba por una llamada a una API, en la red de pruebas de Stellar (testnet). Aquí no se usa dinero real.

Necesitas [Node.js](https://nodejs.org) 22.12 o más nuevo. Si lo que quieres es cobrar por tu propia API, mira [`x402Serve()` en el README](../../README.md#quickstart-charge-for-your-api) (en inglés).

## 1. Crea un proyecto

```bash
mkdir nirium-x402-demo
cd nirium-x402-demo
npm init -y
npm install nirium @stellar/stellar-sdk
```

## 2. Consigue una cuenta con USDC de prueba

Guarda esto como `setup.mjs`. Crea una cuenta nueva de testnet, escribe su llave en `.env` y compra 2 USDC de prueba con los XLM de prueba, que son gratis:

```js
// setup.mjs
import { writeFileSync } from 'node:fs';
import { Asset, Horizon, Keypair, Networks, Operation, TransactionBuilder } from '@stellar/stellar-sdk';

const server = new Horizon.Server('https://horizon-testnet.stellar.org');
const usdc = new Asset('USDC', 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5'); // USDC de Circle en testnet
const keypair = Keypair.random();

writeFileSync('.env', `STELLAR_SECRET_KEY=${keypair.secret()}\n`, { flag: 'wx' }); // se detiene si ya existe .env
await fetch(`https://friendbot.stellar.org?addr=${keypair.publicKey()}`);           // XLM de prueba, gratis
console.log('Cuenta:', keypair.publicKey());

async function send(operation) {
  const account = await server.loadAccount(keypair.publicKey());
  const tx = new TransactionBuilder(account, { fee: '100000', networkPassphrase: Networks.TESTNET })
    .addOperation(operation)
    .setTimeout(120)
    .build();
  tx.sign(keypair);
  await server.submitTransaction(tx);
}

await send(Operation.changeTrust({ asset: usdc })); // permite que la cuenta tenga USDC

try {
  await send(Operation.pathPaymentStrictReceive({
    sendAsset: Asset.native(),
    sendMax: '100',
    destination: keypair.publicKey(),
    destAsset: usdc,
    destAmount: '2',
    path: [],
  }));
  console.log('Listo: 2 USDC de prueba');
} catch {
  console.log('Ahora no hay USDC de prueba a la venta. Pide en https://faucet.circle.com para la cuenta de arriba.');
}
```

```bash
node setup.mjs
```

No subas `.env` a git. Su llave es solo para testnet.

## 3. Paga una llamada

Guarda esto como `pay.mjs`:

```js
// pay.mjs
import { Agent } from 'nirium';

const agent = new Agent({ baseUrl: 'https://nirium-agent.fly.dev' }); // testnet

agent.initX402({
  secretKey: process.env.STELLAR_SECRET_KEY,
  network: 'stellar:testnet',
  maxAmountPerPayment: '$1', // un precio mayor se rechaza antes de firmar nada
});

const response = await agent.x402Fetch('https://nirium-agent.fly.dev/api/v1/premium/market');
if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);

console.log(await response.json());

const settlement = JSON.parse(Buffer.from(response.headers.get('payment-response'), 'base64'));
console.log('Pagado:', `https://stellar.expert/explorer/testnet/tx/${settlement.transaction}`);
```

```bash
node --env-file=.env pay.mjs
```

Qué pasa: la primera respuesta es `402 Payment Required` con el precio. `x402Fetch()` firma una transferencia de USDC con tu llave, repite la solicitud y te da los datos. Si el precio pasa de `maxAmountPerPayment` ($1 si no pones nada), lanza `X402SpendCapError` y no firma nada.

## 4. Revisa el pago

Abre el enlace que imprimió. Los USDC van de tu cuenta a la del vendedor. La cuenta de origen de la transacción es otra, la del facilitador, que paga la comisión de la red.

Un `200` con datos no prueba el pago por sí solo; lo prueba la transacción liquidada.

## Paga cualquier otra API

Cambia la URL. Funciona igual con cualquier API que responda con x402 v2 y cobre en USDC en la red que configuraste. Para usar USDC reales, pon `network: 'stellar:pubnet'` con una cuenta de mainnet aparte, y ten en ella solo lo que estés dispuesto a gastar.

## Si algo falla

| Ves | Haz esto |
| --- | --- |
| `EEXIST: file already exists, open '.env'` | Ya corriste `setup.mjs`. Usa esa cuenta, o borra `.env` para crear otra |
| `x402 client not initialized` | Llama a `agent.initX402()` antes de `agent.x402Fetch()` |
| El `402` llega a tu código | Usa `agent.x402Fetch()`, no `fetch()`. Si ya lo usas, corre el script otra vez: el facilitador de testnet a veces falla al primer intento |
| `X402SpendCapError` | El precio pasa de tu tope. Súbelo a propósito, por ejemplo `maxAmountPerPayment: '$5'` |
| `HostError: Error(Contract, #13)` | La cuenta no puede tener USDC todavía. Corre `setup.mjs` otra vez con un `.env` nuevo |

## En Python

```bash
pip install nirium
```

La misma llamada se hace con `init_x402()` y `x402_fetch()`: mira el [SDK de Python](../../packages/sdk-python/README.md#x402---pay-per-request) (en inglés). Para un agente de LangChain, usa [`examples/langchain-x402-agent`](../../examples/langchain-x402-agent).

## Lo que sigue

- Ponle a cada agente un [presupuesto diario](../../examples/x402-policy-daily-budget).
- Guarda por qué se hizo un pago, o por qué se rechazó, con un [recibo firmado](../../README.md#quickstart-your-first-receipt).

---

**🇬🇧 In English:** [quickstart-x402.md](../quickstart-x402.md)

*La primera versión de esta guía se escribió en Niriumtober 2026 ([#174](https://github.com/nirium-protocol/nirium/issues/174)).*
