import { appendFileSync, chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { Keypair } from '@stellar/stellar-sdk';
import { anchorReceipt, load, receiptSha256 } from './audit.js';
import { fund, readRecord, recordHash } from './ledger.js';
import { parseInvoice, renderInvoicePdf } from './pdf.js';
import { checkInvoice, issueInvoice, type Index, type IssueDeps } from './receipt.js';

const INDEX = 'records/receipts.json';
const ENV = '.env';
const SAMPLES = ['invoices/INV-2026-001.json', 'invoices/INV-2026-002.json'];
const pdfPath = (invoiceNumber: string): string => `invoices/${invoiceNumber}.pdf`;
const [command, ...args] = process.argv.slice(2);

function readIndex(): Index {
    return existsSync(INDEX) ? (JSON.parse(readFileSync(INDEX, 'utf8')) as Index) : { network: 'stellar:testnet', issuer: null, receipts: [] };
}

/** The issuer key only comes from .env, never from the command line, so it does not end up in shell history. */
function issuerKey(): Keypair {
    if (existsSync(ENV)) process.loadEnvFile(ENV);
    const secret = process.env.ISSUER_SECRET;
    if (!secret) throw new Error('No ISSUER_SECRET in .env. Run `npm run new-key` first.');
    return Keypair.fromSecret(secret);
}

function newKey(): void {
    const existing = existsSync(ENV) ? readFileSync(ENV, 'utf8') : '';
    const current = /^ISSUER_SECRET=(S[A-Z2-7]{55})\s*$/m.exec(existing);
    if (current) {
        console.log(`.env already has a key; keeping it.\n  public ${Keypair.fromSecret(current[1]!).publicKey()}`);
        return;
    }
    const key = Keypair.random();
    // Without this, a file that does not end in a newline would glue the key onto its last line.
    const separator = existing && !existing.endsWith('\n') ? '\n' : '';
    appendFileSync(ENV, `${separator}ISSUER_SECRET=${key.secret()}\n`, { mode: 0o600 });
    chmodSync(ENV, 0o600);
    console.log(`New testnet key saved in .env (mode 600).\n  public ${key.publicKey()}`);
}

async function issue(file: string): Promise<void> {
    const invoice = parseInvoice(JSON.parse(readFileSync(file, 'utf8')));
    const key = issuerKey();
    await fund(key);
    const deps: IssueDeps = {
        issuer: key.publicKey(),
        loadIndex: readIndex,
        saveIndex: (index) => {
            mkdirSync('records', { recursive: true });
            writeFileSync(INDEX, `${JSON.stringify(index, null, 2)}\n`);
        },
        savePdf: (n, pdf) => writeFileSync(pdfPath(n), pdf),
        contentSha256: receiptSha256,
        anchor: (receipt) => anchorReceipt(receipt, key),
        recordHash: (n, sha256) => recordHash(key, n, sha256),
    };
    const row = await issueInvoice(invoice.number, invoice.issueDate, renderInvoicePdf(invoice), deps);
    console.log(`${row.invoiceNumber} issued\n  pdf     ${pdfPath(row.invoiceNumber)}\n  receipt ${row.cid}\n  tx      ${row.txHash}`);
}

/** Needs no secret: the issuer's public key is in records/receipts.json. */
async function check(invoiceNumber?: string, pdfFile?: string): Promise<boolean> {
    const index = readIndex();
    if (!index.issuer) throw new Error(`Nothing issued yet: ${INDEX} has no issuer.`);
    const rows = invoiceNumber ? index.receipts.filter((r) => r.invoiceNumber === invoiceNumber) : index.receipts;
    if (rows.length === 0) throw new Error(invoiceNumber ? `Invoice ${invoiceNumber} is not in ${INDEX}.` : `${INDEX} lists no invoices.`);
    let allOk = true;
    for (const row of rows) {
        const file = pdfFile ?? pdfPath(row.invoiceNumber);
        const anchored = await load(row.cid);
        const ledger = row.txHash ? await readRecord(row.txHash) : null;
        const errors = checkInvoice({ pdf: readFileSync(file), anchored, expected: { ...row, issuer: index.issuer }, ledger });
        console.log(`${errors.length === 0 ? 'OK  ' : 'FAIL'} ${row.invoiceNumber}  ${file}`);
        console.log(`  receipt ${row.cid} signed by ${anchored.signer ?? 'nobody'}`);
        console.log(`  tx      ${row.txHash ?? 'none'}${ledger ? ` (ledger time ${ledger.closedAt})` : ''}`);
        for (const e of errors) console.log(`  FAIL: ${e}`);
        allOk &&= errors.length === 0;
    }
    return allOk;
}

/** Copies the PDF, changes one byte and checks the copy. Always exits 1: a copy that passed would be a bug. */
async function tamper(invoiceNumber: string): Promise<void> {
    mkdirSync('tampered', { recursive: true });
    const copy = `tampered/${invoiceNumber}.pdf`;
    copyFileSync(pdfPath(invoiceNumber), copy);
    const bytes = readFileSync(copy);
    const at = Math.floor(bytes.length / 2);
    bytes[at] = bytes[at]! ^ 0x01;
    writeFileSync(copy, bytes);
    console.log(`Changed byte ${at} of ${copy}.`);
    if (await check(invoiceNumber, copy)) console.error('UNEXPECTED: the changed copy passed.');
    process.exitCode = 1;
}

const USAGE = 'new-key\ndemo\nissue <invoice.json>\ncheck [invoiceNumber] [file.pdf]\ntamper <invoiceNumber>';

async function main(): Promise<void> {
    if (command === 'new-key') newKey();
    else if (command === 'demo') {
        for (const file of SAMPLES) {
            try {
                await issue(file);
            } catch (e) {
                // Running the demo again is fine: issued invoices stay as they are.
                if (!/already issued/.test(String(e))) throw e;
                console.log((e as Error).message);
            }
        }
    } else if (command === 'issue' && args[0]) await issue(args[0]);
    else if (command === 'check' && !(args[1] && !args[0])) process.exitCode = (await check(args[0], args[1])) ? 0 : 1;
    else if (command === 'tamper' && args[0]) await tamper(args[0]);
    else {
        console.error(USAGE);
        process.exitCode = 2;
    }
}

try {
    await main();
} catch (e) {
    console.error(`Error: ${e instanceof Error ? e.message : String(e)}`);
    process.exitCode = 1;
}
