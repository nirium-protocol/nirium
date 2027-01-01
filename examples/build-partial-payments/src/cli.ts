import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { Keypair } from '@stellar/stellar-sdk';
import { anchorRecord, load } from './audit.js';
import { fund, incoming, payPart } from './ledger.js';
import { fromStroops, settle, toStroops, type Invoice, type Network, type PartPayment } from './settle.js';

interface Index { invoice: string; payments: string[] }
const argv = process.argv.slice(2);
const MAINNET = argv.includes('--mainnet');
const NETWORK: Network = MAINNET ? 'stellar:pubnet' : 'stellar:testnet';
const INDEX = MAINNET ? 'records/F-142.mainnet.json' : 'records/F-142.json';
const [command, ...args] = argv.filter((a) => a !== '--mainnet');

/** Testnet makes new accounts. Mainnet moves real XLM, so it only uses keys you give it. */
async function accounts(): Promise<[Keypair, Keypair]> {
    if (!MAINNET) {
        const pair: [Keypair, Keypair] = [Keypair.random(), Keypair.random()];
        await Promise.all(pair.map(fund));
        return pair;
    }
    const { SELLER_SECRET, BUYER_SECRET } = process.env;
    if (!SELLER_SECRET || !BUYER_SECRET) throw new Error('Mainnet needs SELLER_SECRET and BUYER_SECRET in the environment.');
    return [Keypair.fromSecret(SELLER_SECRET), Keypair.fromSecret(BUYER_SECRET)];
}

/** Issues one invoice and pays it in the given parts (default 40 35 25 on testnet). */
async function demo(parts: string[]): Promise<void> {
    const [seller, buyer] = await accounts();
    const total = fromStroops(parts.reduce((s, p) => s + toStroops(p), 0n));
    const invoice: Invoice = { schema: 'example.invoice.v1', invoice: 'F-142', total, asset: 'XLM', seller: seller.publicKey(), buyer: buyer.publicKey(), network: NETWORK };
    const anchored = await anchorRecord(invoice, seller, NETWORK);
    console.log(`Invoice F-142 for ${total} XLM\n  ${anchored.cid}`);

    const index: Index = { invoice: anchored.cid, payments: [] };
    let paid = 0n;
    for (const [i, amount] of parts.entries()) {
        const txHash = await payPart(buyer, seller.publicKey(), amount, anchored.sha256, NETWORK);
        paid += toStroops(amount);
        const record: PartPayment = {
            schema: 'example.invoice-payment.v1', invoice: 'F-142', pays: { cid: anchored.cid, sha256: anchored.sha256 },
            part: i + 1, network: NETWORK, txHash, amount: fromStroops(toStroops(amount)), asset: 'XLM',
            from: buyer.publicKey(), to: seller.publicKey(), remainingAfter: fromStroops(toStroops(total) - paid),
        };
        const receipt = await anchorRecord(record, buyer, NETWORK);
        index.payments.push(receipt.cid);
        console.log(`Part ${i + 1}: ${record.amount} XLM, pending ${record.remainingAfter}\n  tx ${txHash}\n  ${receipt.cid}`);
        mkdirSync('records', { recursive: true });
        writeFileSync(INDEX, `${JSON.stringify(index, null, 2)}\n`);
    }
}

async function check(invoiceCid?: string, paymentCids: string[] = []): Promise<void> {
    const index: Index = invoiceCid ? { invoice: invoiceCid, payments: paymentCids } : (JSON.parse(readFileSync(INDEX, 'utf8')) as Index);
    const invoice = await load<Invoice>(index.invoice);
    const receipts = [];
    for (const cid of index.payments) receipts.push(await load<PartPayment>(cid));
    const s = settle(invoice, receipts, await incoming(invoice.record.seller, invoice.record.network ?? 'stellar:testnet'));
    console.log(`Invoice ${invoice.record.invoice}: total ${s.total}, paid ${s.paid}, pending ${s.pending}${s.overpaid === '0.00' ? '' : `, overpaid ${s.overpaid}`} XLM`);
    for (const p of s.parts) console.log(`  ${p.amount}  tx ${p.txHash.slice(0, 8)}…  ${p.receipt ?? 'NO RECEIPT'}`);
    for (const e of s.errors) console.error(`FAIL: ${e}`);
    process.exitCode = s.errors.length === 0 ? 0 : 1;
}

if (command === 'demo' && MAINNET && args.length === 0) throw new Error('On mainnet, say the amounts: demo --mainnet 0.004 0.0035 0.0025');
else if (command === 'demo') await demo(args.length > 0 ? args : ['40', '35', '25']);
else if (command === 'check') await check(args[0], args.slice(1));
else {
    console.error('demo [--mainnet] [amount...]\ncheck [--mainnet] [invoiceCid paymentCid...]');
    process.exitCode = 2;
}
