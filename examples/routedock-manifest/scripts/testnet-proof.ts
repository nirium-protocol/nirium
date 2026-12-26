/**
 * Pays the example once on Stellar testnet, with a real RouteDock client and a
 * real facilitator. Needs the three secrets in .env.example.
 */
import 'dotenv/config';

import type { AddressInfo } from 'node:net';

import { RouteDockClient } from '@routedock/routedock';
import { Keypair } from '@stellar/stellar-sdk';

import { PAID_PATH } from '../src/manifest.ts';
import { createApp, requireEnv } from '../src/server.ts';

const payeeSecret = requireEnv('PAYEE_SECRET');
const server = createApp({ payeeSecret, facilitatorApiKey: requireEnv('X402_FACILITATOR_API_KEY') }).listen(0);
await new Promise<void>((resolve) => server.once('listening', () => resolve()));

try {
    const client = new RouteDockClient({
        wallet: requireEnv('BUYER_SECRET'),
        network: 'testnet',
        // Without this, a signed manifest only proves that its signer holds the payee it names.
        expectedPayee: Keypair.fromSecret(payeeSecret).publicKey(),
    });
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}${PAID_PATH}`;
    const result = await client.pay(url, { maxAmount: '0.05' });
    console.log(JSON.stringify(result, null, 2));
    if (!result.txHash) throw new Error('The payment came back without a transaction hash.');
    console.log(`https://stellar.expert/explorer/testnet/tx/${result.txHash}`);
} finally {
    server.close();
}
