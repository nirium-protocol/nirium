import { Asset, BASE_FEE, Horizon, Keypair, Memo, Networks, Operation, TransactionBuilder } from '@stellar/stellar-sdk';
import type { Transfer } from './settle.js';

const horizon = new Horizon.Server('https://horizon-testnet.stellar.org');

export async function fund(key: Keypair): Promise<void> {
    await horizon.friendbot(key.publicKey()).call();
}

/** Sends one part. The memo is the invoice hash, so the ledger itself groups the parts. */
export async function payPart(buyer: Keypair, seller: string, amount: string, invoiceSha256: string): Promise<string> {
    const tx = new TransactionBuilder(await horizon.loadAccount(buyer.publicKey()), { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
        .addOperation(Operation.payment({ destination: seller, asset: Asset.native(), amount }))
        .addMemo(Memo.hash(invoiceSha256))
        .setTimeout(60)
        .build();
    tx.sign(buyer);
    return (await horizon.submitTransaction(tx)).hash;
}

interface PaymentRow {
    type: string;
    asset_type?: string;
    from?: string;
    to?: string;
    amount?: string;
    transaction_hash: string;
    transaction_successful: boolean;
    transaction_attr?: { memo_type?: string; memo?: string };
}

/** Every successful XLM payment into the seller, oldest first, with or without a receipt. */
export async function incoming(seller: string): Promise<Transfer[]> {
    const out: Transfer[] = [];
    let page = await horizon.payments().forAccount(seller).join('transactions').order('asc').limit(200).call();
    while (page.records.length > 0) {
        for (const row of page.records as unknown as PaymentRow[]) {
            if (row.type !== 'payment' || row.asset_type !== 'native' || !row.transaction_successful || row.to !== seller) continue;
            const t = row.transaction_attr;
            const memoHash = t?.memo_type === 'hash' && t.memo ? Buffer.from(t.memo, 'base64').toString('hex') : null;
            out.push({ txHash: row.transaction_hash, from: row.from!, to: row.to, amount: row.amount!, memoHash });
        }
        page = await page.next();
    }
    return out;
}
