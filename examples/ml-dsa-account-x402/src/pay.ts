// Pay an x402 endpoint from an ML-DSA account, check the settled transaction on
// chain without trusting the server or the facilitator, and (with --receipt)
// anchor a Nirium receipt of what was paid for, in the same run. A payment the
// limits refuse gets a receipt too: nothing moved, so the chain has no trace of it.
//
//   PQ_ACCOUNT_CONTRACT=C... ML_DSA_SEED=<64 hex> npm run pay -- <url> [testnet|mainnet] [--receipt]
//
// Optional: MAX_AMOUNT (smallest unit, default 1000000 = 0.1 USDC), PAY_TO
// (comma-separated payees allowed). --receipt needs AGENT_SECRET and
// RECEIPT_PQ_SEED (see register-key). Mainnet also needs CONFIRM_MAINNET=1.
import { createHash } from 'node:crypto';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { wrapFetchWithPayment, x402Client, decodePaymentResponseHeader } from '@x402/fetch';
import type { PaymentRequirements } from '@x402/core/types';
import { MlDsaAccountExactScheme } from './scheme.js';
import { checkTransaction } from './check-tx.js';
import { keyId } from './ml-dsa-auth.js';
import { isNetwork, NETWORKS, usdcContract } from './networks.js';
import { paymentRecord, refusalRecord, type Limits } from './receipt-record.js';
import { anchorReceipt, receiptSignerFromEnv } from './receipt.js';

const args = process.argv.slice(2);
const wantReceipt = args.includes('--receipt');
const [url, netArg = 'testnet'] = args.filter((a) => !a.startsWith('--'));
const account = process.env.PQ_ACCOUNT_CONTRACT ?? '';
const seedHex = process.env.ML_DSA_SEED ?? '';
if (!url || !isNetwork(netArg) || !account.startsWith('C') || !/^[0-9a-f]{64}$/i.test(seedHex)) {
    console.error('usage: PQ_ACCOUNT_CONTRACT=C... ML_DSA_SEED=<64 hex> npm run pay -- <url> [testnet|mainnet] [--receipt]');
    process.exit(2);
}
const net = netArg;
if (net === 'mainnet' && process.env.CONFIRM_MAINNET !== '1') {
    console.error('mainnet moves real funds: set CONFIRM_MAINNET=1 to go ahead');
    process.exit(2);
}
const signer = wantReceipt ? receiptSignerFromEnv() : null;
if (wantReceipt && !signer) {
    console.error('--receipt needs AGENT_SECRET=S... and RECEIPT_PQ_SEED=<64 hex>');
    process.exit(2);
}

const cfg = NETWORKS[net];
const owner = ml_dsa65.keygen(Buffer.from(seedHex, 'hex'));
const payer = { address: account, ownerKeyId: keyId(owner.publicKey) };
const limits: Limits = {
    maxAmount: process.env.MAX_AMOUNT ?? '1000000',
    allowedAssets: [usdcContract(net)],
    ...(process.env.PAY_TO ? { allowedPayTo: process.env.PAY_TO.split(',') } : {}),
};

let refused: { req: PaymentRequirements; reason: string } | null = null;
const scheme = new MlDsaAccountExactScheme({
    accountContractId: account,
    secretKey: owner.secretKey,
    rpcUrl: cfg.rpcUrl,
    networkPassphrase: cfg.passphrase,
    maxAmount: BigInt(limits.maxAmount),
    allowedAssets: limits.allowedAssets,
    allowedPayTo: limits.allowedPayTo,
    onRefuse: (req, reason) => { refused = { req, reason }; },
});
// The scheme enforces its own limits above, so @x402/core's USD spend controls are off.
const client = x402Client.fromConfig({ schemes: [{ network: cfg.x402, client: scheme }], spendControls: false });
const pay = wrapFetchWithPayment(fetch, client);

let res: Response;
try {
    res = await pay(url);
} catch (e) {
    const r = refused as { req: PaymentRequirements; reason: string } | null;
    if (!r) throw e;
    console.error(`refused before signing: ${r.reason}`);
    if (signer) {
        const record = refusalRecord({
            net, madeIn: 'pay.ts', reason: r.reason, payer, limits,
            requested: { amount: r.req.amount, asset: r.req.asset, payTo: r.req.payTo },
            request: { method: 'GET', url },
        });
        const anchored = await anchorReceipt(record, signer, net, { tag: 'ml-dsa-account-refusal' });
        console.log('refusal receipt', anchored.cid, `(verify: npm run verify-receipt -- ${anchored.cid})`);
    }
    process.exit(3);
}
const body = Buffer.from(await res.arrayBuffer());
console.log('HTTP', res.status, body.toString('utf8').slice(0, 200).replace(/\s+/g, ' '));
const header = res.headers.get('PAYMENT-RESPONSE') ?? res.headers.get('X-PAYMENT-RESPONSE');
if (!header) {
    console.error('no PAYMENT-RESPONSE header: nothing was settled');
    process.exit(1);
}
const settle = decodePaymentResponseHeader(header);
console.log('settled', JSON.stringify(settle));

// Independent check: read what the facilitator submitted and verify the ML-DSA signature.
let result: Awaited<ReturnType<typeof checkTransaction>> | undefined;
for (let i = 0; i < 20 && !result; i++) {
    try {
        result = await checkTransaction(settle.transaction, net);
    } catch {
        await new Promise((r) => setTimeout(r, 1500));
    }
}
if (!result) {
    console.error(`could not read ${settle.transaction} from ${net}`);
    process.exit(1);
}
console.log(JSON.stringify(result, null, 2));
const ok = result.authorizations.some((a) => a.account === account && a.verifies);
const transfer = result.transfers.find((t) => t.from === account);
if (!ok || !transfer) process.exit(1);

if (signer) {
    const record = paymentRecord({
        net, mode: 'x402', madeIn: 'pay.ts', purpose: `x402 GET ${url}`,
        tx: settle.transaction, payer, to: transfer.to, asset: transfer.asset, amount: transfer.amount, limits,
        request: { method: 'GET', url, status: res.status, responseSha256: createHash('sha256').update(body).digest('hex') },
    });
    const anchored = await anchorReceipt(record, signer, net, { txHash: settle.transaction });
    console.log('receipt', anchored.cid, `(verify: npm run verify-receipt -- ${anchored.cid})`);
}
