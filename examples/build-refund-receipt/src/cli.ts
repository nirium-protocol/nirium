import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { Keypair } from '@stellar/stellar-sdk';
import { anchorRecord, load } from './audit.js';
import { fund, incoming, pay } from './ledger.js';
import { checkRefund, fromStroops, toStroops, type Network, type Payment, type Refund } from './refund.js';

const argv = process.argv.slice(2);
const MAINNET = argv.includes('--mainnet');
const NETWORK: Network = MAINNET ? 'stellar:pubnet' : 'stellar:testnet';
const INDEX = MAINNET ? 'records/refund.mainnet.json' : 'records/refund.json';
const [command, ...args] = argv.filter((a) => a !== '--mainnet');

/** Testnet: makes two accounts and a payment to give back. Returns the receipt CID and the key that returns it. */
async function samplePayment(): Promise<[string, Keypair]> {
    const seller = Keypair.random();
    const buyer = Keypair.random();
    await Promise.all([seller, buyer].map(fund));
    // The memo of the sample payment is a hash of its order number; any payment can be refunded.
    const txHash = await pay(buyer, seller.publicKey(), '10', 'a7'.padStart(64, '0'), NETWORK);
    const payment: Payment & { for: string } = {
        schema: 'example.payment.v1', network: NETWORK, txHash, amount: '10.00', asset: 'XLM',
        from: buyer.publicKey(), to: seller.publicKey(), for: 'Sample order A-7',
    };
    const receipt = await anchorRecord(payment, buyer, NETWORK);
    console.log(`Payment of 10 XLM\n  tx ${txHash}\n  ${receipt.cid}`);
    return [receipt.cid, seller];
}

async function refund(paymentCid: string, seller: Keypair, amount: string, reason: string): Promise<void> {
    const original = await load<Payment>(paymentCid);
    const p = original.record;
    if (!original.ok || p.network !== NETWORK) throw new Error('That payment receipt does not verify on this network.');
    if (p.to !== seller.publicKey()) throw new Error('Only whoever was paid can return it.');
    // Stop before moving money if this would return more than was paid, for example on a second run.
    const already = (await incoming(p.from, NETWORK)).filter((t) => t.from === p.to && t.memoHash === original.sha256);
    const total = already.reduce((s, t) => s + toStroops(t.amount), toStroops(amount));
    if (total > toStroops(p.amount)) throw new Error(`Only ${p.amount} XLM were paid; this would return ${fromStroops(total)}.`);

    const txHash = await pay(seller, p.from, amount, original.sha256, NETWORK);
    const record: Refund = {
        schema: 'example.refund.v1', refunds: { cid: original.cid, sha256: original.sha256 }, reason,
        network: NETWORK, txHash, amount: fromStroops(toStroops(amount)), asset: 'XLM', from: p.to, to: p.from,
    };
    const receipt = await anchorRecord(record, seller, NETWORK);
    mkdirSync('records', { recursive: true });
    writeFileSync(INDEX, `${JSON.stringify({ payment: original.cid, refund: receipt.cid }, null, 2)}\n`);
    console.log(`Refund of ${record.amount} XLM\n  tx ${txHash}\n  ${receipt.cid}`);
}

async function check(refundCid?: string): Promise<void> {
    const cid = refundCid ?? (JSON.parse(readFileSync(INDEX, 'utf8')) as { refund: string }).refund;
    const back = await load<Refund>(cid);
    const original = await load<Payment>(back.record.refunds.cid);
    const { from, to, network } = original.record;
    const result = checkRefund(original, back, await incoming(to, network), await incoming(from, network));
    console.log(`Paid ${result.paid}, returned ${result.refunded}, kept ${result.kept} XLM\n  Reason given: ${back.record.reason}`);
    for (const e of result.errors) console.error(`FAIL: ${e}`);
    process.exitCode = result.errors.length === 0 ? 0 : 1;
}

if (command === 'demo' && !MAINNET) {
    const [cid, seller] = await samplePayment();
    await refund(cid, seller, '4', 'One of the items arrived damaged (sample).');
} else if (command === 'demo') {
    const [cid, amount, reason] = args;
    const secret = process.env.SELLER_SECRET;
    if (!cid || !amount || !reason || !secret) throw new Error('demo --mainnet <paymentCid> <amount> "<reason>", with SELLER_SECRET in the environment.');
    await refund(cid, Keypair.fromSecret(secret), amount, reason);
} else if (command === 'check') await check(args[0]);
else {
    console.error('demo\ndemo --mainnet <paymentCid> <amount> "<reason>"\ncheck [--mainnet] [refundCid]');
    process.exitCode = 2;
}
