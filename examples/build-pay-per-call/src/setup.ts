// Creates two throwaway testnet accounts, gives the agent a little testnet USDC and
// writes .env. Secrets go to that file only; nothing secret is printed.
import { existsSync, writeFileSync } from 'node:fs';

import { Asset, Horizon, Keypair, Networks, Operation, TransactionBuilder } from '@stellar/stellar-sdk';

const ENV_FILE = new URL('../.env', import.meta.url);
const USDC = new Asset('USDC', 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5');
const USDC_AMOUNT = '0.1';

async function get(url: string): Promise<Response> {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`${new URL(url).host} answered HTTP ${response.status}`);
  return response;
}

if (existsSync(ENV_FILE)) {
  console.error('.env already exists. Move it away first if you want new accounts.');
  process.exit(1);
}

const agent = Keypair.random();
const seller = Keypair.random();
await Promise.all([agent, seller].map((key) => get(`https://friendbot.stellar.org/?addr=${key.publicKey()}`)));

// Circle's faucet needs a browser, so the agent buys its USDC with XLM on the testnet order book.
const horizon = new Horizon.Server('https://horizon-testnet.stellar.org');
const tx = new TransactionBuilder(await horizon.loadAccount(agent.publicKey()), {
  fee: '10000',
  networkPassphrase: Networks.TESTNET,
})
  .addOperation(Operation.changeTrust({ asset: USDC }))
  .addOperation(Operation.changeTrust({ asset: USDC, source: seller.publicKey() }))
  .addOperation(Operation.pathPaymentStrictReceive({
    sendAsset: Asset.native(),
    sendMax: '1000',
    destination: agent.publicKey(),
    destAsset: USDC,
    destAmount: USDC_AMOUNT,
  }))
  .setTimeout(60)
  .build();
tx.sign(agent, seller);
const { hash } = await horizon.submitTransaction(tx);

const { apiKey } = (await (await get('https://channels.openzeppelin.com/testnet/gen')).json()) as { apiKey?: string };
if (!apiKey) throw new Error('channels.openzeppelin.com returned no apiKey');

writeFileSync(ENV_FILE, `# Throwaway stellar:testnet accounts made by \`npm run setup\`. Never commit this file.
AGENT_SECRET_KEY=${agent.secret()}
SELLER_PUBLIC_KEY=${seller.publicKey()}
FACILITATOR_API_KEY=${apiKey}
# Not read by this example. Kept so you can still use the seller account.
SELLER_SECRET_KEY=${seller.secret()}
`, { mode: 0o600, flag: 'wx' });

console.log(`agent   ${agent.publicKey()}  ${USDC_AMOUNT} testnet USDC`);
console.log(`seller  ${seller.publicKey()}`);
console.log(`setup tx ${hash}`);
console.log('wrote .env');
