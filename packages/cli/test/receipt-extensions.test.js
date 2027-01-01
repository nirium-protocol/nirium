/**
 * `nirium verify` on records with receipt extensions v1 (docs/receipt-extensions-v1.md).
 * Runs the real CLI against a local "gateway" that serves the conformance vectors
 * (vectors/receipts, shared with the SDK and the GitHub Action).
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { cidV0 } from './helpers/cid.js';

const cliRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.resolve(cliRoot, '../../vectors/receipts');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nirium-ext-'));
const byCid = new Map();
const vectors = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort().map((f) => {
    const v = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    const bytes = Buffer.from(JSON.stringify(v.doc));
    v.cid = cidV0(bytes);
    byCid.set(v.cid, bytes);
    v.args = [];
    if (v.inputs?.sellerReceipt) {
        const file = path.join(tmp, `${v.id}.seller.json`);
        fs.writeFileSync(file, JSON.stringify(v.inputs.sellerReceipt));
        v.args.push('--seller-receipt', file);
    }
    if (v.inputs?.responseBody) {
        const file = path.join(tmp, `${v.id}.body`);
        fs.writeFileSync(file, v.inputs.responseBody);
        v.args.push('--response-body', file);
    }
    return v;
});

let server;
let gateway;
test.before(async () => {
    server = http.createServer((req, res) => {
        const bytes = byCid.get(decodeURIComponent(req.url.replace(/^\/ipfs\//, '')));
        if (!bytes) { res.writeHead(404).end(); return; }
        res.writeHead(200, { 'content-type': 'application/json' }).end(bytes);
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    gateway = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => { server?.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

function run(cid, ...args) {
    return new Promise((resolve) => {
        const child = spawn(process.execPath, [path.join(cliRoot, 'bin/nirium.js'), 'verify', cid, '--gateway', gateway, '--retries', '0', ...args], { cwd: cliRoot });
        let out = '';
        child.stdout.on('data', (d) => { out += d; });
        child.stderr.on('data', (d) => { out += d; });
        child.on('close', (code) => resolve({ code, out }));
    });
}

test('every conformance vector gets its verdict', async () => {
    assert.equal(vectors.length, 28);
    for (const v of vectors) {
        const { code, out } = await run(v.cid, ...v.args, '--json');
        assert.equal(code, v.expect === 'valid' ? 0 : 1, `${v.id}: ${v.description}\n${out}`);
        const r = JSON.parse(out);
        // The three cases about the signed bytes themselves fail there; every other one on an extension.
        const onBytes = ['p14-record-changed-after-signing', 'p15-signed-by-another-key'].includes(v.id);
        assert.equal(r.extensions.ok, v.expect === 'valid' || onBytes, v.id);
    }
});

test('the human output names the failing check and what was not checked', async () => {
    const at = (id) => vectors.find((v) => v.id === id);
    let r = await run(at('d05-code-wrong-outcome').cid);
    assert.match(r.out, /❌ EXTENSIONS: {2}INVALID/);
    assert.match(r.out, /NEEDS_APPROVAL does not go with outcome DENY/);
    assert.match(r.out, /❌ VERIFICATION FAILED/);
    r = await run(at('p09-seller-not-given').cid);
    assert.match(r.out, /✔ EXTENSIONS: {2}VALID/);
    assert.match(r.out, /ℹ seller receipt digest \(NOT checked/);
    r = await run(at('p17-free-form-record').cid);
    assert.equal(r.code, 0, r.out);
    assert.doesNotMatch(r.out, /EXTENSIONS/);
});

test('asking to check a file the record does not bind fails, it is never ignored', async () => {
    const file = path.join(tmp, 'x.json');
    fs.writeFileSync(file, '{}');
    for (const id of ['p01-payment', 'p17-free-form-record']) {
        for (const flag of ['--seller-receipt', '--response-body']) {
            const { cid } = vectors.find((v) => v.id === id);
            const r = await run(cid, flag, file);
            assert.equal(r.code, 1, `${id} ${flag}\n${r.out}`);
            assert.match(r.out, new RegExp(`${flag} `));
        }
    }
    fs.writeFileSync(file, 'not json');
    assert.match((await run(vectors[0].cid, '--seller-receipt', file)).out, /--seller-receipt: /);
});

test('a value of the wrong type fails its check, like in the SDK', async () => {
    // Same cases as packages/sdk/test/receipt-extensions.test.ts. The record is not signed: only the extension is looked at.
    const cases = [
        ['p01-payment', (r) => { r.payment.tx = [r.payment.tx]; }, 'payment.tx is a transaction hash'],
        ['p01-payment', (r) => { r.payment.attempt = { toString: 1 }; }, 'payment.attempt == attempt(payment)'],
        ['p11-response', (r) => { r.response.sha256 = [r.response.sha256]; }, 'response is { sha256: 64 hex }, on a payment'],
        ['p04-seller-jws', (r) => { r.seller.sha256 = [r.seller.sha256]; }, 'seller is { format: jws|eip712, sha256: 64 hex }, on a payment'],
        ['d03-deny-payto-mismatch', (r) => { r.decision.evidence.host = [r.decision.evidence.host]; }, 'decision.code is known and matches the outcome'],
        ['d03-deny-payto-mismatch', (r) => { r.decision.outcome = { toString: 1 }; }, 'decision.code is known and matches the outcome'],
    ];
    for (const [id, change, name] of cases) {
        const { record } = structuredClone(vectors.find((v) => v.id === id).doc);
        change(record);
        const bytes = Buffer.from(JSON.stringify({ content_sha256: createHash('sha256').update(JSON.stringify(record)).digest('hex'), record }));
        byCid.set(cidV0(bytes), bytes);
        const { code, out } = await run(cidV0(bytes), '--allow-unsigned', '--json');
        assert.equal(code, 1, out);
        assert.deepEqual(JSON.parse(out).extensions?.checks.filter((c) => !c.ok).map((c) => c.name), [name]);
    }
});
