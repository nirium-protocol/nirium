/**
 * `nirium anchor --sign --pq` and `nirium pq keygen|id|register`.
 *
 * The fake node checks the ML-DSA-65 signature over the same statement as the
 * ed25519 one, like the real node (services/pqAttestation.ts), and answers
 * pqAttested. The fake Horizon serves the account, its operations and the
 * transaction submit, so `pq register` runs its real code path, offline.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { Keypair, TransactionBuilder, Networks } from '@stellar/stellar-sdk';

const cliRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = path.join(cliRoot, 'bin/nirium.js');

const SEED = 'ab'.repeat(32);
const keysFor = (hex) => ml_dsa65.keygen(new Uint8Array(Buffer.from(hex, 'hex')));
const keyIdFor = (hex) => crypto.createHash('sha256').update(Buffer.from(keysFor(hex).publicKey)).digest('hex');

// ---------- fake Audit Trail node ----------
let lastRequest = null;
let confirmPq = true;
const agentServer = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (d) => chunks.push(d));
    req.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        lastRequest = body;
        const contentSha = body.hash
            ? String(body.hash).toLowerCase()
            : crypto.createHash('sha256').update(JSON.stringify(body.record ?? {})).digest('hex');
        const statement = Buffer.from(`nirium-audit-v1:${contentSha}`, 'utf8');
        if (body.pq) {
            const ok = body.agent && body.pq.alg === 'ml-dsa-65'
                && ml_dsa65.verify(Buffer.from(body.pq.signature, 'base64'), statement, Buffer.from(body.pq.key, 'base64'));
            if (!ok) {
                res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'pq signature is invalid' }));
                return;
            }
        }
        res.writeHead(201, { 'content-type': 'application/json' }).end(JSON.stringify({
            cid: 'QmTestPq',
            content_sha256: contentSha,
            ...(body.agent ? { attestedBy: body.agent.key } : {}),
            ...(body.pq && confirmPq ? { pqAttested: true } : {}),
            anchoredAt: '2026-12-08T00:00:00.000Z',
        }));
    });
});

// ---------- fake Horizon ----------
let horizonOps = [];
let submitted = null;
const horizonServer = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const json = (code, obj) => res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(obj));
    const m = url.pathname.match(/^\/accounts\/([^/]+)(\/operations)?$/);
    if (req.method === 'GET' && m && m[2]) {
        if (m[1] === 'GMISSING') return json(404, { status: 404 });
        return json(200, { _embedded: { records: horizonOps }, _links: {} });
    }
    if (req.method === 'GET' && m) {
        return json(200, {
            id: m[1], account_id: m[1], sequence: '1000', subentry_count: 0,
            balances: [], signers: [], thresholds: {}, flags: {}, data: {}, _links: {},
        });
    }
    if (req.method === 'POST' && url.pathname === '/transactions') {
        const chunks = [];
        req.on('data', (d) => chunks.push(d));
        req.on('end', () => {
            const form = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
            const tx = TransactionBuilder.fromXDR(form.get('tx'), Networks.TESTNET);
            submitted = tx;
            json(200, { hash: Buffer.from(tx.hash()).toString('hex'), ledger: 4242, successful: true });
        });
        return;
    }
    const t = url.pathname.match(/^\/transactions\/([0-9a-f]{64})$/);
    if (req.method === 'GET' && t) return json(200, { hash: t[1], created_at: '2026-12-08T01:02:03Z' });
    json(404, { status: 404 });
});

let agentBase;
let horizonBase;
let home;

test.before(async () => {
    agentServer.listen(0, '127.0.0.1');
    horizonServer.listen(0, '127.0.0.1');
    await Promise.all([once(agentServer, 'listening'), once(horizonServer, 'listening')]);
    agentBase = `http://127.0.0.1:${agentServer.address().port}`;
    horizonBase = `http://127.0.0.1:${horizonServer.address().port}`;
});

test.after(() => Promise.all([agentServer, horizonServer].map((s) => new Promise((r) => s.close(() => r())))));

test.beforeEach(() => {
    lastRequest = null; confirmPq = true; horizonOps = []; submitted = null;
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'nirium-pq-'));
});

function run(args, env = {}, input) {
    return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [cli, ...args], {
            env: { ...process.env, HOME: home, USERPROFILE: home, ...env },
            stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
        });
        let stdout = '';
        let stderr = '';
        const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('timed out')); }, 15_000);
        child.stdout.on('data', (d) => { stdout += d; });
        child.stderr.on('data', (d) => { stderr += d; });
        child.on('close', (code) => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
        child.on('error', reject);
        if (input !== undefined) child.stdin.end(input);
    });
}

const HASH = 'c'.repeat(64);

test('anchor --sign --pq-seed-env sends a pq block the node verifies, and reports pqAttested', async () => {
    const kp = Keypair.random();
    const r = await run(['anchor', '--url', agentBase, '--hash', HASH, '--sign', '--key-env', 'K', '--pq-seed-env', 'PQ', '--json'],
        { K: kp.secret(), PQ: SEED });
    assert.equal(r.code, 0, r.stdout + r.stderr);
    const out = JSON.parse(r.stdout);
    assert.equal(out.pqAttested, true);
    assert.equal(lastRequest.pq.alg, 'ml-dsa-65');
    assert.equal(Buffer.from(lastRequest.pq.key, 'base64').length, 1952);
    assert.equal(lastRequest.agent.key, kp.publicKey());
    assert.ok(!r.stdout.includes(SEED), 'the seed must never be printed');
    assert.ok(!JSON.stringify(lastRequest).includes(SEED), 'the seed must never be sent');
});

test('anchor --pq with --record signs the record hash, same statement as --sign', async () => {
    const kp = Keypair.random();
    const r = await run(['anchor', '--url', agentBase, '--record', '{"order":"A-12"}', '--sign', '--key-env', 'K', '--pq-seed-env', 'PQ'],
        { K: kp.secret(), PQ: SEED });
    assert.equal(r.code, 0, r.stdout + r.stderr);
    assert.match(r.stdout, new RegExp(`Post-quantum:\\s+ML-DSA-65 signature stored \\(key id ${keyIdFor(SEED)}\\)`));
});

test('anchor --pq without --sign fails locally, nothing is sent', async () => {
    const r = await run(['anchor', '--url', agentBase, '--hash', HASH, '--pq-seed-env', 'PQ', '--json'], { PQ: SEED });
    assert.equal(r.code, 1);
    assert.match(JSON.parse(r.stdout).error, /--pq needs --sign/);
    assert.equal(lastRequest, null);
});

test('anchor --pq with a malformed seed fails locally, nothing is sent', async () => {
    const kp = Keypair.random();
    const r = await run(['anchor', '--url', agentBase, '--hash', HASH, '--sign', '--key-env', 'K', '--pq-seed-env', 'PQ', '--json'],
        { K: kp.secret(), PQ: 'not-hex' });
    assert.equal(r.code, 1);
    assert.match(JSON.parse(r.stdout).error, /not 64 hex characters/);
    assert.equal(lastRequest, null);
});

test('anchor --pq fails when the node does not confirm pqAttested', async () => {
    confirmPq = false;
    const kp = Keypair.random();
    const r = await run(['anchor', '--url', agentBase, '--hash', HASH, '--sign', '--key-env', 'K', '--pq-seed-env', 'PQ', '--json'],
        { K: kp.secret(), PQ: SEED });
    assert.equal(r.code, 1);
    assert.match(JSON.parse(r.stdout).error, /did not confirm the post-quantum signature/);
});

test('pq keygen stores a seed it never prints, refuses to replace it, and pq id matches it', async () => {
    const g = await run(['pq', 'keygen', '--json']);
    assert.equal(g.code, 0, g.stdout + g.stderr);
    const cfg = JSON.parse(fs.readFileSync(path.join(home, '.niriumrc.json'), 'utf8'));
    assert.match(cfg.pqSeed, /^[0-9a-f]{64}$/);
    assert.ok(!g.stdout.includes(cfg.pqSeed));
    assert.equal(JSON.parse(g.stdout).keyId, keyIdFor(cfg.pqSeed));

    const again = await run(['pq', 'keygen', '--json']);
    assert.equal(again.code, 1);
    assert.match(JSON.parse(again.stdout).error, /already exists/);

    const id = await run(['pq', 'id', '--json']);
    assert.equal(JSON.parse(id.stdout).keyId, keyIdFor(cfg.pqSeed));

    const list = await run(['config', 'list']);
    assert.match(list.stdout, /pqSeed:\s+\(set, hidden\)/);
    assert.ok(!list.stdout.includes(cfg.pqSeed));
    const get = await run(['config', 'get', 'pqSeed']);
    assert.ok(!get.stdout.includes(cfg.pqSeed));
});

test('config set pqSeed takes the seed on stdin, never as an argument', async () => {
    const bad = await run(['config', 'set', 'pqSeed', SEED]);
    assert.equal(bad.code, 1);
    const ok = await run(['config', 'set', 'pqSeed'], {}, `${SEED}\n`);
    assert.equal(ok.code, 0, ok.stdout + ok.stderr);
    const id = await run(['pq', 'id', '--json']);
    assert.equal(JSON.parse(id.stdout).keyId, keyIdFor(SEED));
});

test('pq register submits manage_data nirium-pq-v1 = key id, signed by the account', async () => {
    const kp = Keypair.random();
    const r = await run(['pq', 'register', '--horizon', horizonBase, '--key-env', 'K', '--pq-seed-env', 'PQ', '--json'],
        { K: kp.secret(), PQ: SEED });
    assert.equal(r.code, 0, r.stdout + r.stderr);
    const out = JSON.parse(r.stdout);
    assert.equal(out.alreadyRegistered, false);
    assert.equal(out.registeredAt, '2026-12-08T01:02:03Z');
    assert.equal(submitted.operations.length, 1);
    const op = submitted.operations[0];
    assert.equal(op.type, 'manageData');
    assert.equal(op.name, 'nirium-pq-v1');
    assert.equal(Buffer.from(op.value).toString('hex'), keyIdFor(SEED));
    assert.equal(submitted.source, kp.publicKey());
    // ed25519 is deterministic: re-signing the unsigned copy with the account key must give the same envelope.
    assert.equal(submitted.signatures.length, 1);
    const resigned = TransactionBuilder.fromXDR(submitted.toEnvelope().toXDR('base64'), Networks.TESTNET);
    resigned.signatures.length = 0;
    resigned.sign(kp);
    assert.equal(resigned.toEnvelope().toXDR('base64'), submitted.toEnvelope().toXDR('base64'));
});

test('pq register refuses when the account registered a different key first', async () => {
    const kp = Keypair.random();
    horizonOps = [{ type: 'manage_data', name: 'nirium-pq-v1', value: Buffer.from('ff'.repeat(32), 'hex').toString('base64'),
        transaction_successful: true, source_account: kp.publicKey(), transaction_hash: 'e'.repeat(64), created_at: '2026-12-01T00:00:00Z' }];
    const r = await run(['pq', 'register', '--horizon', horizonBase, '--key-env', 'K', '--pq-seed-env', 'PQ', '--json'],
        { K: kp.secret(), PQ: SEED });
    assert.equal(r.code, 1);
    assert.match(JSON.parse(r.stdout).error, /different post-quantum key first/);
    assert.equal(submitted, null);
});

test('pq register is a no-op when this key is already the first one', async () => {
    const kp = Keypair.random();
    horizonOps = [{ type: 'manage_data', name: 'nirium-pq-v1', value: Buffer.from(keyIdFor(SEED), 'hex').toString('base64'),
        transaction_successful: true, source_account: kp.publicKey(), transaction_hash: 'd'.repeat(64), created_at: '2026-12-02T00:00:00Z' }];
    const r = await run(['pq', 'register', '--horizon', horizonBase, '--key-env', 'K', '--pq-seed-env', 'PQ', '--json'],
        { K: kp.secret(), PQ: SEED });
    assert.equal(r.code, 0, r.stdout + r.stderr);
    assert.equal(JSON.parse(r.stdout).alreadyRegistered, true);
    assert.equal(submitted, null);
});

test('pq register on stellar:pubnet needs --yes-mainnet, nothing is sent without it', async () => {
    const kp = Keypair.random();
    const r = await run(['pq', 'register', '-n', 'stellar:pubnet', '--horizon', horizonBase, '--key-env', 'K', '--pq-seed-env', 'PQ', '--json'],
        { K: kp.secret(), PQ: SEED });
    assert.equal(r.code, 1);
    assert.match(JSON.parse(r.stdout).error, /--yes-mainnet/);
    assert.equal(submitted, null);
});
