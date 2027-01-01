// SPDX-License-Identifier: Apache-2.0
// Testnet only. Makes your own two accounts (buyer and seller), funds them with Friendbot, adds the
// USDC trustline to both and swaps a little test XLM for test USDC on the testnet DEX.
// The secrets are written to .env (ignored by git, mode 600) and never printed.

import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
import { Asset, BASE_FEE, Horizon, Keypair, Networks, Operation, TransactionBuilder } from '@stellar/stellar-sdk';
import { loadDotEnv, USDC_ISSUER } from './config.js';

const HORIZON = 'https://horizon-testnet.stellar.org';
const USDC = new Asset('USDC', USDC_ISSUER);
const ENV_FILE = new URL('../.env', import.meta.url);
const horizon = new Horizon.Server(HORIZON);

function remember(name: string, value: string): void {
    if (!existsSync(ENV_FILE)) writeFileSync(ENV_FILE, '', { mode: 0o600 });
    appendFileSync(ENV_FILE, `${name}=${value}\n`);
    process.env[name] = value;
}

function keyFromEnv(name: string): Keypair {
    const existing = process.env[name];
    if (existing) return Keypair.fromSecret(existing);
    const kp = Keypair.random();
    remember(name, kp.secret());
    return kp;
}

async function account(kp: Keypair) {
    try {
        return await horizon.loadAccount(kp.publicKey());
    } catch (err) {
        if ((err as { response?: { status?: number } }).response?.status !== 404) throw err;
        const r = await fetch(`https://friendbot.stellar.org/?addr=${kp.publicKey()}`);
        if (!r.ok) throw new Error(`Friendbot answered ${r.status} for ${kp.publicKey()}`);
        console.log(`funded ${kp.publicKey()} with Friendbot`);
        return horizon.loadAccount(kp.publicKey());
    }
}

const usdcBalance = (acct: Horizon.AccountResponse) =>
    acct.balances.find((b) => 'asset_code' in b && b.asset_code === 'USDC' && b.asset_issuer === USDC_ISSUER);

async function submit(kp: Keypair, ops: ReturnType<typeof Operation.changeTrust>[], label: string): Promise<string> {
    const acct = await horizon.loadAccount(kp.publicKey());
    const tx = new TransactionBuilder(acct, { fee: BASE_FEE, networkPassphrase: Networks.TESTNET }).setTimeout(60);
    for (const op of ops) tx.addOperation(op);
    const built = tx.build();
    built.sign(kp);
    const res = await horizon.submitTransaction(built);
    console.log(`${label}: https://stellar.expert/explorer/testnet/tx/${res.hash}`);
    return res.hash;
}

async function main() {
    loadDotEnv();
    const buyer = keyFromEnv('STELLAR_SECRET_KEY');
    const seller = keyFromEnv('SELLER_SECRET_KEY');
    if (process.env.SELLER_PUBLIC_KEY !== seller.publicKey()) remember('SELLER_PUBLIC_KEY', seller.publicKey());

    for (const [name, kp] of [['buyer', buyer], ['seller', seller]] as const) {
        const acct = await account(kp);
        if (!usdcBalance(acct)) await submit(kp, [Operation.changeTrust({ asset: USDC })], `${name} USDC trustline`);
    }

    const bought = usdcBalance(await horizon.loadAccount(buyer.publicKey()));
    if (!bought || Number(bought.balance) < 1) {
        await submit(buyer, [Operation.pathPaymentStrictSend({
            sendAsset: Asset.native(), sendAmount: '10', destination: buyer.publicKey(), destAsset: USDC, destMin: '1', path: [],
        })], 'buyer swaps 10 test XLM for test USDC');
    }

    if (!process.env.FACILITATOR_API_KEY && !process.env.FACILITATOR_URL) {
        // OpenZeppelin's free testnet key for the x402 facilitator the seller uses. Testnet keys only work on testnet.
        const r = await fetch('https://channels.openzeppelin.com/testnet/gen');
        const { apiKey } = await r.json() as { apiKey?: string };
        if (!r.ok || !apiKey) throw new Error(`Could not get a testnet facilitator key (${r.status}). Get one by hand at https://channels.openzeppelin.com/testnet/gen and put it in .env as FACILITATOR_API_KEY.`);
        remember('FACILITATOR_API_KEY', apiKey);
        console.log('got a testnet facilitator key from OpenZeppelin Channels (saved to .env)');
    }

    const b = usdcBalance(await horizon.loadAccount(buyer.publicKey()));
    console.log(`\nbuyer  (pays, key in STELLAR_SECRET_KEY): ${buyer.publicKey()}  ${b?.balance ?? 0} USDC`);
    console.log(`seller (payTo, SELLER_PUBLIC_KEY):        ${seller.publicKey()}`);
    console.log('secrets are in .env, which git ignores. Do not paste them anywhere.');
}

main().catch((err) => { console.error(err instanceof Error ? err.message : err); process.exit(1); });
