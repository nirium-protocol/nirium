/** Funds the payee and the buyer with test XLM and opens their USDC trustlines (testnet only). */
import 'dotenv/config';

import { Asset, BASE_FEE, Horizon, Keypair, Networks, Operation, TransactionBuilder } from '@stellar/stellar-sdk';

import { requireEnv } from '../src/server.ts';

const usdc = new Asset('USDC', 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5');
const horizon = new Horizon.Server('https://horizon-testnet.stellar.org');

async function prepare(keypair: Keypair): Promise<void> {
    const address = keypair.publicKey();
    if ((await fetch(`https://horizon-testnet.stellar.org/accounts/${address}`)).status === 404) {
        const res = await fetch(`https://friendbot.stellar.org?addr=${address}`);
        if (!res.ok) throw new Error(`Friendbot answered ${res.status} for ${address}`);
    }
    const account = await horizon.loadAccount(address);
    const open = account.balances.some(
        (b) => 'asset_issuer' in b && b.asset_code === usdc.code && b.asset_issuer === usdc.issuer,
    );
    if (!open) {
        const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
            .addOperation(Operation.changeTrust({ asset: usdc }))
            .setTimeout(30)
            .build();
        tx.sign(keypair);
        await horizon.submitTransaction(tx);
    }
    console.log(`ready: ${address}`);
}

const buyer = Keypair.fromSecret(requireEnv('BUYER_SECRET'));
await prepare(Keypair.fromSecret(requireEnv('PAYEE_SECRET')));
await prepare(buyer);
console.log(`Now get test USDC at https://faucet.circle.com (Stellar Testnet) for ${buyer.publicKey()}`);
