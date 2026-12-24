import { createHash } from 'node:crypto';

/** What gets anchored. Only these four fields: the record is public on IPFS. */
export interface InvoiceReceipt {
    schema: 'example.invoice-receipt.v1';
    invoiceNumber: string;
    issueDate: string;
    pdfSha256: string;
}

/** An anchored receipt and what `nirium-cli verify` said about it. */
export interface Anchored { cid: string; sha256: string; record: unknown; ok: boolean; signer: string | null }

/** The `manageData` transaction as Horizon reports it. */
export interface LedgerRecord {
    txHash: string;
    successful: boolean;
    account: string;
    name: string;
    /** The stored value as hex, or null when the operation deleted the entry. */
    valueHex: string | null;
    closedAt: string;
}

/** One line of records/receipts.json. txHash stays null when the anchor worked and the transaction did not. */
export interface IndexRow { invoiceNumber: string; cid: string; sha256: string; txHash: string | null }

export interface Index { network: 'stellar:testnet'; issuer: string | null; receipts: IndexRow[] }

const HEX64 = /^[0-9a-f]{64}$/;

export function pdfSha256(bytes: Uint8Array): string {
    return createHash('sha256').update(bytes).digest('hex');
}

/** True only for a calendar date that exists, so 2026-02-30 is rejected. */
export function isRealDate(value: string): boolean {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!m) return false;
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    return d.toISOString().slice(0, 10) === value;
}

/** The manageData entry name; Stellar allows at most 64 bytes. */
export function dataName(invoiceNumber: string): string {
    const name = `invoice:${invoiceNumber}`;
    if (Buffer.byteLength(name, 'utf8') > 64) throw new Error(`The invoice number is too long for a manageData name (64 bytes): ${invoiceNumber}`);
    return name;
}

export function buildReceipt(invoiceNumber: string, issueDate: string, sha256: string): InvoiceReceipt {
    if (!invoiceNumber.trim()) throw new Error('The invoice number is empty.');
    dataName(invoiceNumber);
    if (!isRealDate(issueDate)) throw new Error(`Not a real date (YYYY-MM-DD): ${issueDate}`);
    if (!HEX64.test(sha256)) throw new Error('pdfSha256 must be 64 lowercase hex characters.');
    return { schema: 'example.invoice-receipt.v1', invoiceNumber, issueDate, pdfSha256: sha256 };
}

export interface Expected { invoiceNumber: string; issuer: string; txHash: string | null }

/** Every reason this PDF is not the invoice the issuer anchored and recorded. Empty means it checks. */
export function checkInvoice({ pdf, anchored, expected, ledger }: {
    pdf: Uint8Array;
    anchored: Anchored;
    expected: Expected;
    /** The transaction named in records/receipts.json, or null when Horizon does not have it. */
    ledger: LedgerRecord | null;
}): string[] {
    const errors: string[] = [];
    const r = (anchored.record ?? {}) as Partial<InvoiceReceipt>;

    if (!anchored.ok) errors.push('The receipt does not pass nirium-cli verify with a valid signature.');
    if (r.schema !== 'example.invoice-receipt.v1') errors.push('The anchored record is not an invoice receipt.');
    if (pdfSha256(pdf) !== r.pdfSha256) errors.push('The PDF does not match the SHA-256 in the receipt: it is not the file that was issued.');
    if (r.invoiceNumber !== expected.invoiceNumber) errors.push(`The receipt is for invoice ${String(r.invoiceNumber)}, not ${expected.invoiceNumber}.`);
    if (anchored.signer !== expected.issuer) errors.push('The receipt is not signed by the issuer key.');

    if (!expected.txHash || !ledger || ledger.txHash !== expected.txHash) errors.push('The ledger does not have the transaction for this receipt.');
    else {
        if (!ledger.successful) errors.push('The transaction for this receipt failed.');
        if (ledger.account !== expected.issuer) errors.push('The transaction comes from another account than the issuer.');
        if (ledger.name !== `invoice:${expected.invoiceNumber}` || ledger.valueHex !== anchored.sha256) {
            errors.push('The transaction does not store this receipt\'s hash for this invoice.');
        }
    }
    return errors;
}

/** Everything issueInvoice touches outside memory, so it can run with no network in tests. */
export interface IssueDeps {
    issuer: string;
    loadIndex(): Index;
    saveIndex(index: Index): void;
    savePdf(invoiceNumber: string, pdf: Uint8Array): void;
    contentSha256(receipt: InvoiceReceipt): string;
    anchor(receipt: InvoiceReceipt): Promise<{ cid: string; sha256: string }>;
    recordHash(invoiceNumber: string, receiptSha256: string): Promise<string>;
}

/**
 * Anchors the receipt, then records its hash on the ledger. A number is issued once: an issued receipt is never
 * replaced. When the anchor worked and the transaction did not, the row is kept with txHash null and running it
 * again only sends the transaction.
 */
export async function issueInvoice(invoiceNumber: string, issueDate: string, pdf: Uint8Array, deps: IssueDeps): Promise<IndexRow> {
    const receipt = buildReceipt(invoiceNumber, issueDate, pdfSha256(pdf));
    const index = deps.loadIndex();
    if (index.issuer && index.issuer !== deps.issuer) throw new Error(`records/receipts.json belongs to issuer ${index.issuer}; this key is ${deps.issuer}.`);
    index.issuer = deps.issuer;

    let row = index.receipts.find((x) => x.invoiceNumber === invoiceNumber);
    if (row?.txHash) throw new Error(`Invoice ${invoiceNumber} was already issued (${row.cid}). A receipt is never replaced.`);
    if (row && deps.contentSha256(receipt) !== row.sha256) {
        throw new Error(`Invoice ${invoiceNumber} changed since its receipt was anchored (${row.cid}). A receipt is never replaced.`);
    }
    if (!row) {
        deps.savePdf(invoiceNumber, pdf);
        const anchored = await deps.anchor(receipt);
        row = { invoiceNumber, cid: anchored.cid, sha256: anchored.sha256, txHash: null };
        index.receipts.push(row);
        deps.saveIndex(index);
    }
    row.txHash = await deps.recordHash(invoiceNumber, row.sha256);
    deps.saveIndex(index);
    return row;
}
