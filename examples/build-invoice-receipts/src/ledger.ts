import { BASE_FEE, Horizon, NotFoundError, Operation, TransactionBuilder, Networks, type Keypair } from '@stellar/stellar-sdk';
import { dataName, type LedgerRecord } from './receipt.js';

// Testnet only: this example has no mainnet option.
const horizon = new Horizon.Server('https://horizon-testnet.stellar.org');

/** Friendbot, only when the account does not exist yet. */
export async function fund(key: Keypair): Promise<void> {
    try {
        await horizon.loadAccount(key.publicKey());
    } catch (e) {
        if (!(e instanceof NotFoundError)) throw e;
        await horizon.friendbot(key.publicKey()).call();
    }
}

/** One transaction, one manageData operation: `invoice:<number>` = the 32 bytes of the receipt's hash. No payments. */
export async function recordHash(key: Keypair, invoiceNumber: string, receiptSha256: string): Promise<string> {
    if (!/^[0-9a-f]{64}$/.test(receiptSha256)) throw new Error('The receipt hash must be 64 lowercase hex characters.');
    const tx = new TransactionBuilder(await horizon.loadAccount(key.publicKey()), { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
        .addOperation(Operation.manageData({ name: dataName(invoiceNumber), value: Buffer.from(receiptSha256, 'hex') }))
        .setTimeout(60)
        .build();
    tx.sign(key);
    return (await horizon.submitTransaction(tx)).hash;
}

/** What Horizon says about a transaction, or null if it does not have it. The time is the ledger's, not the node's. */
export async function readRecord(txHash: string): Promise<LedgerRecord | null> {
    try {
        const tx = await horizon.transactions().transaction(txHash).call();
        const ops = await horizon.operations().forTransaction(txHash).limit(2).call();
        const op = ops.records.length === 1 && ops.records[0]!.type === 'manage_data'
            ? (ops.records[0] as Horizon.ServerApi.ManageDataOperationRecord)
            : null;
        return {
            txHash: tx.hash,
            successful: tx.successful,
            account: tx.source_account,
            name: op?.name ?? '',
            valueHex: op?.value ? Buffer.from(op.value, 'base64').toString('hex') : null,
            closedAt: tx.created_at,
        };
    } catch (e) {
        if (e instanceof NotFoundError) return null;
        throw e;
    }
}
