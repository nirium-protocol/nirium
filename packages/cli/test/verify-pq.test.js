/**
 * `nirium verify` on receipts with a post-quantum signature (`pq`, ML-DSA-65).
 * Runs the real CLI against a local "gateway" and a local "Horizon".
 * testnet-QmPW2nfY.json is a copy of the real testnet anchor
 * QmPW2nfYSztABDoLuc1fgCgURtfCNUuKmdnN2DDjqUV7p6 (4 Dec 2026, Nirium self-test), whose
 * signer registered its pq key in tx e773af42...22d6 two seconds before the anchor.
 * The other fixtures are that document changed by hand.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { cidV0 } from './helpers/cid.js';

const cliRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = path.join(cliRoot, 'bin/nirium.js');
const fixtures = path.join(cliRoot, 'test/fixtures/verify-pq');

const cidOf = new Map();
const byCid = new Map();
for (const f of fs.readdirSync(fixtures).filter((x) => x.endsWith('.json'))) {
    const bytes = fs.readFileSync(path.join(fixtures, f));
    const cid = cidV0(bytes);
    cidOf.set(f.replace(/\.json$/, ''), cid);
    byCid.set(cid, bytes);
}
const REAL = JSON.parse(fs.readFileSync(path.join(fixtures, 'testnet-QmPW2nfY.json'), 'utf8'));
const ACCOUNT = REAL.agent.key;
const KEY_HASH = crypto.createHash('sha256').update(Buffer.from(REAL.pq.key, 'base64')).digest('base64');
const REG_TX = 'e773af42a90f14252cdc1bc2b8b9e04a4c84e4fafcd5185555777c98551222d6';
const OTHER_HASH = Buffer.alloc(32, 9).toString('base64');
const OTHER_TX = 'aa'.repeat(32);

// Horizon mode, switched per test.
let horizonMode = 'before';
const registration = (createdAt, extra = {}) => ({
    type: 'manage_data', name: 'nirium-pq-v1', value: KEY_HASH, transaction_successful: true,
    source_account: ACCOUNT, transaction_hash: REG_TX, created_at: createdAt, ...extra,
});

let gatewayServer;
let horizonServer;
let gateway;
let horizon;

test.before(async () => {
    gatewayServer = http.createServer((req, res) => {
        const bytes = byCid.get(decodeURIComponent(req.url.replace(/^\/ipfs\//, '')));
        if (!bytes) { res.writeHead(404).end(); return; }
        res.writeHead(200, { 'content-type': 'application/json' }).end(bytes);
    });
    horizonServer = http.createServer((req, res) => {
        assert.equal(req.url, `/accounts/${ACCOUNT}/operations?order=asc&limit=200`);
        if (horizonMode === 'down') { res.writeHead(503).end(); return; }
        if (horizonMode === 'long') {
            // 200 operations per page, forever: the CLI must give up and say it could not tell.
            const records = Array.from({ length: 200 }, () => ({ type: 'payment' }));
            res.writeHead(200, { 'content-type': 'application/json' })
                .end(JSON.stringify({ _embedded: { records }, _links: { next: { href: `${horizon}${req.url}` } } }));
            return;
        }
        if (horizonMode === 'no-list') { res.writeHead(200, { 'content-type': 'application/json' }).end('{}'); return; }
        const records = {
            before: [registration('2026-12-04T18:06:22Z')],
            after: [registration('2026-12-05T00:00:00Z')],
            none: [{ type: 'payment' }],
            // a failed tx and someone else's op with the same value must not count
            spoofed: [registration('2026-12-01T00:00:00Z', { transaction_successful: false }),
                registration('2026-12-01T00:00:00Z', { source_account: 'GOTHER' })],
            // the attack: another key registered first; ours comes later, still before the anchor
            'other-first': [registration('2026-12-01T00:00:00Z', { value: OTHER_HASH, transaction_hash: OTHER_TX }),
                registration('2026-12-04T18:06:22Z')],
            // failed or foreign registrations of another key, and a deletion, do not make it "first"
            'noise-first': [registration('2026-12-01T00:00:00Z', { value: OTHER_HASH, transaction_successful: false }),
                registration('2026-12-01T00:00:00Z', { value: OTHER_HASH, source_account: 'GOTHER' }),
                registration('2026-12-02T00:00:00Z', { value: '' }),
                registration('2026-12-04T18:06:22Z'),
                registration('2026-12-05T00:00:00Z', { value: OTHER_HASH, transaction_hash: OTHER_TX })],
        }[horizonMode];
        res.writeHead(200, { 'content-type': 'application/json' })
            .end(JSON.stringify({ _embedded: { records }, _links: { next: { href: 'unused' } } }));
    });
    await Promise.all([
        new Promise((r) => gatewayServer.listen(0, '127.0.0.1', r)),
        new Promise((r) => horizonServer.listen(0, '127.0.0.1', r)),
    ]);
    gateway = `http://127.0.0.1:${gatewayServer.address().port}`;
    horizon = `http://127.0.0.1:${horizonServer.address().port}`;
});
test.after(() => { gatewayServer?.close(); horizonServer?.close(); });

function run(fixture, ...extra) {
    return new Promise((resolve) => {
        const child = spawn(process.execPath, [cli, 'verify', cidOf.get(fixture), '--gateway', gateway, '--retries', '0', '--horizon', horizon, ...extra], { cwd: cliRoot });
        let out = '';
        child.stdout.on('data', (d) => { out += d; });
        child.stderr.on('data', (d) => { out += d; });
        child.on('close', (code) => resolve({ code, out }));
    });
}

test('real receipt: both signatures valid, key registered before the anchor', async () => {
    horizonMode = 'before';
    const { code, out } = await run('testnet-QmPW2nfY');
    assert.equal(code, 0, out);
    assert.match(out, /✔ SIGNATURE: {3}VALID/);
    assert.match(out, /✔ PQ SIGNATURE: VALID \(ML-DSA-65/);
    assert.match(out, new RegExp(`✔ PQ KEY: +REGISTERED by ${ACCOUNT} on 2026-12-04T18:06:22Z, before the anchor \\(tx ${REG_TX}\\)`));
    assert.match(out, /✅ VERIFICATION PASSED/);
});

test('--json carries pqStatus and the registration', async () => {
    horizonMode = 'before';
    const { code, out } = await run('testnet-QmPW2nfY', '--json');
    assert.equal(code, 0, out);
    const r = JSON.parse(out);
    assert.equal(r.pqStatus, 'valid');
    assert.deepEqual(r.pqRegistration, { status: 'before-anchor', horizon, txHash: REG_TX, registeredAt: '2026-12-04T18:06:22Z' });
});

test('one flipped bit in the pq signature fails the whole receipt', async () => {
    const { code, out } = await run('pq-signature-flipped');
    assert.equal(code, 1);
    assert.match(out, /✔ SIGNATURE: {3}VALID/);
    assert.match(out, /❌ PQ SIGNATURE: INVALID/);
    assert.match(out, /❌ VERIFICATION FAILED/);
});

test('pq with the agent signature removed fails', async () => {
    const { code, out } = await run('pq-without-agent', '--allow-unsigned');
    assert.equal(code, 1);
    assert.match(out, /❌ PQ SIGNATURE: INVALID/);
});

test('a receipt without pq is reported as before', async () => {
    const { code, out } = await run('pq-removed');
    assert.equal(code, 0, out);
    assert.doesNotMatch(out, /PQ /);
    assert.match(out, /✅ VERIFICATION PASSED/);
});

test('key registered after the anchor, or never: warning, still passes on ed25519', async () => {
    horizonMode = 'after';
    let r = await run('testnet-QmPW2nfY');
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /⚠ PQ KEY: +registered on 2026-12-05T00:00:00Z, AFTER this receipt/);
    horizonMode = 'none';
    r = await run('testnet-QmPW2nfY');
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /⚠ PQ KEY: +NOT REGISTERED/);
    horizonMode = 'spoofed';
    r = await run('testnet-QmPW2nfY');
    assert.match(r.out, /⚠ PQ KEY: +NOT REGISTERED/);
});

test('another key registered first: ours does not count, --require-pq fails', async () => {
    horizonMode = 'other-first';
    let r = await run('testnet-QmPW2nfY');
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, new RegExp(`⚠ PQ KEY: +NOT THE ACCOUNT'S KEY: ${ACCOUNT} registered a different post-quantum key first, on 2026-12-01T00:00:00Z \\(tx ${OTHER_TX}\\)`));
    r = await run('testnet-QmPW2nfY', '--json');
    assert.deepEqual(JSON.parse(r.out).pqRegistration, { status: 'not-first', horizon, txHash: OTHER_TX, registeredAt: '2026-12-01T00:00:00Z' });
    r = await run('testnet-QmPW2nfY', '--require-pq');
    assert.equal(r.code, 1);
    assert.match(r.out, /not the first one the signer's account registered/);
});

test('failed, foreign and deleted entries before ours, and another key after: ours is still the first', async () => {
    horizonMode = 'noise-first';
    const r = await run('testnet-QmPW2nfY', '--require-pq');
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, new RegExp(`✔ PQ KEY: +REGISTERED by ${ACCOUNT} on 2026-12-04T18:06:22Z, before the anchor \\(tx ${REG_TX}\\)`));
});

test('history too long to read: "not checked", never "not registered"', async () => {
    horizonMode = 'long';
    const { code, out } = await run('testnet-QmPW2nfY');
    assert.equal(code, 0, out);
    assert.match(out, /ℹ PQ KEY: +NOT CHECKED \(account history longer than 5000 operations, not fully read\)/);
    assert.doesNotMatch(out, /NOT REGISTERED/);
});

test('Horizon down: registration not checked, said plainly', async () => {
    horizonMode = 'down';
    const { code, out } = await run('testnet-QmPW2nfY');
    assert.equal(code, 0, out);
    assert.match(out, /ℹ PQ KEY: +NOT CHECKED \(Horizon answered 503\)/);
});

test('--require-pq: passes only with a pq key registered before the anchor', async () => {
    horizonMode = 'before';
    assert.equal((await run('testnet-QmPW2nfY', '--require-pq')).code, 0);
    horizonMode = 'none';
    let r = await run('testnet-QmPW2nfY', '--require-pq');
    assert.equal(r.code, 1);
    assert.match(r.out, /--require-pq was given/);
    r = await run('pq-removed', '--require-pq');
    assert.equal(r.code, 1);
    assert.match(r.out, /No post-quantum signature/);
    horizonMode = 'down';
    assert.equal((await run('testnet-QmPW2nfY', '--require-pq')).code, 1);
});

test('an answer without the list of operations is NOT CHECKED, never "not registered"', async () => {
    horizonMode = 'no-list';
    const r = await run('testnet-QmPW2nfY');
    assert.match(r.out, /ℹ PQ KEY: +NOT CHECKED \(Horizon answered without a list of operations\)/);
    assert.equal((await run('testnet-QmPW2nfY', '--require-pq')).code, 1);
});

test('a network name that is not one of ours has no Horizon, whatever the word is', async () => {
    const bytes = Buffer.from(JSON.stringify({ ...REAL, network: 'constructor' }));
    cidOf.set('network-constructor', cidV0(bytes));
    byCid.set(cidV0(bytes), bytes);
    const r = await run('network-constructor', '--horizon', '');
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /ℹ PQ KEY: +NOT CHECKED \(No Horizon for network "constructor"/);
});
