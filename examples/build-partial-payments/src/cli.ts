import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { Keypair } from '@stellar/stellar-sdk';
import { anchorRecord, load } from './audit.js';
import { fund, incoming, payPart } from './ledger.js';
import { fromStroops, settle, toStroops, type Invoice, type PartPayment } from './settle.js';

interface Index { invoice: string; payments: string[] }
const INDEX = 'records/F-142.json';
const [command, ...args] = process.argv.slice(2);

/** Creates fresh testnet accounts, issues one invoice and pays it in the given parts (default 40 35 25). */
async function demo(parts: string[]): Promise<void> {
    const seller = Keypair.random();
    const buyer = Keypair.random();
    await Promise.all([fund(seller), fund(buyer)]);
    const total = fromStroops(parts.reduce((s, p) => s + toStroops(p), 0n));
    const invoice: Invoice = { schema: 'example.invoice.v1', invoice: 'F-142', total, asset: 'XLM', seller: seller.publicKey(), buyer: buyer.publicKey() };
    const anchored = await anchorRecord(invoice, seller);
    console.log(`Invoice F-142 for ${total} XLM\n  ${anchored.cid}`);

    const index: Index = { invoice: anchored.cid, payments: [] };
    let paid = 0n;
    for (const [i, amount] of parts.entries()) {
        const txHash = await payPart(buyer, seller.publicKey(), amount, anchored.sha256);
        paid += toStroops(amount);
        const record: PartPayment = {
            schema: 'example.invoice-payment.v1', invoice: 'F-142', pays: { cid: anchored.cid, sha256: anchored.sha256 },
            part: i + 1, network: 'stellar:testnet', txHash, amount: fromStroops(toStroops(amount)), asset: 'XLM',
            from: buyer.publicKey(), to: seller.publicKey(), remainingAfter: fromStroops(toStroops(total) - paid),
        };
        const receipt = await anchorRecord(record, buyer);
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
    const s = settle(invoice, receipts, await incoming(invoice.record.seller));
    console.log(`Invoice ${invoice.record.invoice}: total ${s.total}, paid ${s.paid}, pending ${s.pending}${s.overpaid === '0.00' ? '' : `, overpaid ${s.overpaid}`} XLM`);
    for (const p of s.parts) console.log(`  ${p.amount}  tx ${p.txHash.slice(0, 8)}…  ${p.receipt ?? 'NO RECEIPT'}`);
    for (const e of s.errors) console.error(`FAIL: ${e}`);
    process.exitCode = s.errors.length === 0 ? 0 : 1;
}

if (command === 'demo') await demo(args.length > 0 ? args : ['40', '35', '25']);
else if (command === 'check') await check(args[0], args.slice(1));
else {
    console.error('demo [amount...]\ncheck [invoiceCid paymentCid...]');
    process.exitCode = 2;
}
