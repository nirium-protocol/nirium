import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { Keypair } from '@stellar/stellar-sdk';
import { escapePdfText, parseInvoice, renderInvoicePdf, type Invoice } from '../src/pdf.js';
import {
    buildReceipt, checkInvoice, issueInvoice, pdfSha256,
    type Anchored, type Index, type InvoiceReceipt, type IssueDeps, type LedgerRecord,
} from '../src/receipt.js';

// No network: the verifier result and the ledger rows are given, and any fetch is a bug.
globalThis.fetch = () => { throw new Error('A test tried to use the network.'); };

const issuer = Keypair.random().publicKey();
const invoice: Invoice = parseInvoice({
    number: 'INV-2026-001',
    issueDate: '2026-12-22',
    currency: 'USD',
    issuer: { name: 'Sample Studio (test)', address: '1 Sample St' },
    customer: { name: 'Example Co \\ Ltd', address: '2 Example Ave' },
    lines: [{ description: 'Design work', quantity: 3, unitPrice: '120.50' }],
});
const pdf = renderInvoicePdf(invoice);
const receipt = buildReceipt(invoice.number, invoice.issueDate, pdfSha256(pdf));
const RECEIPT_SHA = 'ab'.repeat(32);
const TX = 'cd'.repeat(32);

const anchored = (over: Partial<Anchored> = {}, record: Partial<InvoiceReceipt> = {}): Anchored => ({
    cid: 'QmReceipt', sha256: RECEIPT_SHA, ok: true, signer: issuer, record: { ...receipt, ...record }, ...over,
});
const ledger = (over: Partial<LedgerRecord> = {}): LedgerRecord => ({
    txHash: TX, successful: true, account: issuer, name: 'invoice:INV-2026-001', valueHex: RECEIPT_SHA, closedAt: '2026-12-22T10:00:00Z', ...over,
});
const check = (over: { pdf?: Uint8Array; anchored?: Anchored; ledger?: LedgerRecord | null; invoiceNumber?: string; issuer?: string; txHash?: string | null } = {}) =>
    checkInvoice({
        pdf: over.pdf ?? pdf,
        anchored: over.anchored ?? anchored(),
        expected: { invoiceNumber: over.invoiceNumber ?? 'INV-2026-001', issuer: over.issuer ?? issuer, txHash: over.txHash === undefined ? TX : over.txHash },
        ledger: over.ledger === undefined ? ledger() : over.ledger,
    });

test('the PDF is deterministic, starts with %PDF- and its xref offsets point at each object', () => {
    assert.deepEqual(renderInvoicePdf(invoice), pdf);
    const s = Buffer.from(pdf).toString('latin1');
    assert.ok(s.startsWith('%PDF-'));
    assert.ok(s.endsWith('%%EOF\n'));
    const startxref = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(s)![1]);
    assert.equal(s.slice(startxref, startxref + 5), 'xref\n');
    const [, count] = /^xref\n0 (\d+)\n/.exec(s.slice(startxref))!;
    const entries = s.slice(startxref).split('\n').slice(3, 2 + Number(count));
    assert.equal(entries.length, 6);
    entries.forEach((entry, i) => {
        assert.match(entry, /^\d{10} 00000 n $/);
        assert.equal(s.slice(Number(entry.slice(0, 10))).split('\n')[0], `${i + 1} 0 obj`);
    });
    const length = Number(/\/Length (\d+)/.exec(s)![1]);
    const start = s.indexOf('stream\n') + 'stream\n'.length;
    assert.equal(s.slice(start + length), s.slice(s.indexOf('\nendstream')));
});

test('PDF text escapes parentheses and backslashes, and rejects non-ASCII', () => {
    assert.equal(escapePdfText('a(b)c\\d'), 'a\\(b\\)c\\\\d');
    assert.ok(Buffer.from(pdf).toString('latin1').includes('(Sample Studio \\(test\\)) Tj'));
    assert.ok(Buffer.from(pdf).toString('latin1').includes('(Example Co \\\\ Ltd) Tj'));
    assert.throws(() => renderInvoicePdf({ ...invoice, currency: 'EUR €' }), /ASCII/);
});

test('an unchanged invoice passes', () => {
    assert.deepEqual(check(), []);
});

for (const [where, at] of [['first', 0], ['middle', Math.floor(pdf.length / 2)], ['last', pdf.length - 1]] as const) {
    test(`changing the ${where} byte of the PDF fails`, () => {
        const copy = new Uint8Array(pdf);
        copy[at] = copy[at]! ^ 0x01;
        assert.match(check({ pdf: copy }).join('\n'), /PDF does not match/);
    });
}

const fails: [string, Parameters<typeof check>[0], RegExp][] = [
    ['the record is for another number', { anchored: anchored({}, { invoiceNumber: 'INV-2026-002' }) }, /not INV-2026-001/],
    ['another number is expected', { invoiceNumber: 'INV-2026-009' }, /not INV-2026-009/],
    ['someone else signed', { anchored: anchored({ signer: Keypair.random().publicKey() }) }, /not signed by the issuer/],
    ['the receipt does not verify', { anchored: anchored({ ok: false }) }, /does not pass nirium-cli verify/],
    ['the transaction is missing', { ledger: null }, /does not have the transaction/],
    ['no transaction was recorded', { txHash: null }, /does not have the transaction/],
    ['the transaction failed', { ledger: ledger({ successful: false }) }, /failed/],
    ['the transaction is from another account', { ledger: ledger({ account: Keypair.random().publicKey() }) }, /another account/],
    ['the transaction stores another hash', { ledger: ledger({ valueHex: 'ef'.repeat(32) }) }, /does not store this receipt/],
    ['the transaction names another invoice', { ledger: ledger({ name: 'invoice:INV-2026-002' }) }, /does not store this receipt/],
];
for (const [name, over, error] of fails) {
    test(`fails when ${name}`, () => assert.match(check(over).join('\n'), error));
}

test('buildReceipt rejects an impossible date and an empty number', () => {
    assert.throws(() => buildReceipt('INV-1', '2026-02-30', 'aa'.repeat(32)), /Not a real date/);
    assert.throws(() => buildReceipt('  ', '2026-02-28', 'aa'.repeat(32)), /number is empty/);
    assert.throws(() => buildReceipt('INV-1', '2026-02-28', 'AA'.repeat(32)), /64 lowercase hex/);
    assert.deepEqual(Object.keys(buildReceipt('INV-1', '2024-02-29', 'aa'.repeat(32))), ['schema', 'invoiceNumber', 'issueDate', 'pdfSha256']);
});

function fakeDeps(failFirstTx = false) {
    const state = { index: { network: 'stellar:testnet', issuer: null, receipts: [] } as Index, anchors: 0, txs: 0, saved: [] as string[] };
    const deps: IssueDeps = {
        issuer,
        loadIndex: () => structuredClone(state.index),
        saveIndex: (i) => { state.index = structuredClone(i); },
        savePdf: (n) => { state.saved.push(n); },
        contentSha256: () => RECEIPT_SHA,
        anchor: async () => { state.anchors += 1; return { cid: `QmAnchor${state.anchors}`, sha256: RECEIPT_SHA }; },
        recordHash: async () => {
            state.txs += 1;
            if (failFirstTx && state.txs === 1) throw new Error('tx_bad_seq');
            return TX;
        },
    };
    return { state, deps };
}

test('the same number cannot be issued twice', async () => {
    const { state, deps } = fakeDeps();
    await issueInvoice(invoice.number, invoice.issueDate, pdf, deps);
    await assert.rejects(issueInvoice(invoice.number, invoice.issueDate, pdf, deps), /already issued/);
    assert.equal(state.anchors, 1);
    assert.deepEqual(state.index.receipts, [{ invoiceNumber: 'INV-2026-001', cid: 'QmAnchor1', sha256: RECEIPT_SHA, txHash: TX }]);
});

test('when the transaction fails, the row stays with txHash null and issuing again does not anchor again', async () => {
    const { state, deps } = fakeDeps(true);
    await assert.rejects(issueInvoice(invoice.number, invoice.issueDate, pdf, deps), /tx_bad_seq/);
    assert.deepEqual(state.index.receipts, [{ invoiceNumber: 'INV-2026-001', cid: 'QmAnchor1', sha256: RECEIPT_SHA, txHash: null }]);
    const row = await issueInvoice(invoice.number, invoice.issueDate, pdf, deps);
    assert.equal(state.anchors, 1);
    assert.equal(state.txs, 2);
    assert.deepEqual(row, { invoiceNumber: 'INV-2026-001', cid: 'QmAnchor1', sha256: RECEIPT_SHA, txHash: TX });
});

// new-key makes no network call, so it runs as a real command in a scratch folder.
const newKey = (cwd: string) => spawnSync(process.execPath, ['--import', import.meta.resolve('tsx'), fileURLToPath(new URL('../src/cli.ts', import.meta.url)), 'new-key'], { cwd, encoding: 'utf8' });

test('new-key appends to a file without a final newline, keeps other lines, prints only the public key and never overwrites', () => {
    const dir = mkdtempSync(join(tmpdir(), 'invoice-key-'));
    try {
        const env = join(dir, '.env');
        writeFileSync(env, 'FOO=bar\nBAR=baz', { mode: 0o644 });
        const first = newKey(dir);
        assert.equal(first.status, 0, first.stderr);
        assert.equal(first.stderr, '');
        assert.doesNotMatch(first.stdout, /S[A-Z2-7]{55}/);
        const lines = readFileSync(env, 'utf8').split('\n');
        assert.deepEqual(lines.slice(0, 2), ['FOO=bar', 'BAR=baz']);
        const secret = /^ISSUER_SECRET=(S[A-Z2-7]{55})$/.exec(lines[2] ?? '')?.[1];
        assert.ok(secret, 'ISSUER_SECRET is on its own line');
        assert.ok(first.stdout.includes(Keypair.fromSecret(secret).publicKey()));
        assert.equal(statSync(env).mode & 0o777, 0o600);

        const before = readFileSync(env, 'utf8');
        const second = newKey(dir);
        assert.equal(second.status, 0, second.stderr);
        assert.match(second.stdout, /already has a key; keeping it/);
        assert.equal(readFileSync(env, 'utf8'), before);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('resuming refuses an invoice that changed since it was anchored', async () => {
    const { state, deps } = fakeDeps(true);
    await assert.rejects(issueInvoice(invoice.number, invoice.issueDate, pdf, deps));
    await assert.rejects(issueInvoice(invoice.number, invoice.issueDate, pdf, { ...deps, contentSha256: () => 'ff'.repeat(32) }), /changed since/);
    assert.equal(state.anchors, 1);
});
