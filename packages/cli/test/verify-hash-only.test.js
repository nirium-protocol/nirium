/**
 * `nirium verify` against hash-only and record audit documents (#139).
 * Each case serves a fixture from a local HTTP "gateway" and runs the real CLI.
 * Fixtures are generated with fixed throwaway seeds; mainnet-QmZDVSxE.json is a
 * copy of the real anchor QmZDVSxEfi3TLmcK1wLNydUHgGebfnTQ8i2EaEYfg2RUD6.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const cliRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = path.join(cliRoot, 'bin/nirium.js');
const fixtures = path.join(cliRoot, 'test/fixtures/verify');
const HASH = 'f3889ed882a1ef2205d42c33d5940268263b100ee51b474cfb28c19a433a2565';
const MAINNET_HASH = '3f15aaabd2177199e01e442b67a573d7eef74ad259121768e0195049a75d7f0e';

let server;
let gateway;

test.before(async () => {
    server = http.createServer((req, res) => {
        const name = decodeURIComponent(req.url.replace(/^\/ipfs\//, ''));
        const file = path.join(fixtures, `${name}.json`);
        if (!/^[\w.-]+$/.test(name) || !fs.existsSync(file)) {
            res.writeHead(404).end();
            return;
        }
        res.writeHead(200, { 'content-type': 'application/json' }).end(fs.readFileSync(file));
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    gateway = `http://127.0.0.1:${server.address().port}`;
});

test.after(() => server.close());

function verify(fixture, ...extra) {
    return new Promise((resolve) => {
        const child = spawn(process.execPath, [cli, 'verify', fixture, '--gateway', gateway, '--json', ...extra], { stdio: ['ignore', 'pipe', 'pipe'] });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (d) => { stdout += d; });
        child.stderr.on('data', (d) => { stderr += d; });
        child.on('close', (code) => {
            let json;
            try { json = JSON.parse(stdout); } catch { /* not JSON */ }
            resolve({ code, json, stdout, stderr });
        });
    });
}

test('hash-only, no --hash: hash unchecked, signature verified over content_sha256', async () => {
    const r = await verify('hash-only-base64');
    assert.equal(r.code, 0, r.stdout + r.stderr);
    assert.equal(r.json.mode, 'hash-only');
    assert.equal(r.json.hashStatus, 'unchecked');
    assert.equal(r.json.signatureStatus, 'valid');
    assert.equal(r.json.signatureScheme, 'ed25519');
    assert.equal(r.json.statement, `nirium-audit-v1:${HASH}`);
    assert.equal(r.json.ok, true);
    assert.equal(r.json.verified, true);
});

test('hash-only, --hash matches (prefix and uppercase accepted)', async () => {
    const r = await verify('hash-only-base64', '--hash', `sha-256:${HASH.toUpperCase()}`);
    assert.equal(r.code, 0, r.stdout + r.stderr);
    assert.equal(r.json.hashStatus, 'match');
    assert.equal(r.json.hashMatch, true);
});

test('hash-only, --evidence file matches', async () => {
    const r = await verify('hash-only-base64', '--evidence', path.join(fixtures, 'evidence.txt'));
    assert.equal(r.code, 0, r.stdout + r.stderr);
    assert.equal(r.json.hashStatus, 'match');
});

test('hash-only, --hash different from the anchor fails', async () => {
    const r = await verify('hash-only-base64', '--hash', 'a'.repeat(64));
    assert.equal(r.code, 1);
    assert.equal(r.json.hashStatus, 'mismatch');
});

test('hash-only, invalid --hash is refused', async () => {
    const r = await verify('hash-only-base64', '--hash', 'not-a-hash');
    assert.equal(r.code, 1);
    assert.match(r.stderr, /Invalid sha-256 hash/);
});

test('hash-only, hex signature is accepted', async () => {
    const r = await verify('hash-only-hex');
    assert.equal(r.code, 0, r.stdout + r.stderr);
    assert.equal(r.json.signatureStatus, 'valid');
});

test('hash-only, SEP-53 (Freighter signMessage) signature is accepted', async () => {
    const r = await verify('hash-only-sep53');
    assert.equal(r.code, 0, r.stdout + r.stderr);
    assert.equal(r.json.signatureStatus, 'valid');
    assert.equal(r.json.signatureScheme, 'sep53');
});

test('hash-only, signature from another key is invalid', async () => {
    const r = await verify('hash-only-other-key');
    assert.equal(r.code, 1);
    assert.equal(r.json.signatureStatus, 'invalid');
});

test('hash-only, tampered content_sha256 breaks the signature', async () => {
    const r = await verify('hash-only-tampered');
    assert.equal(r.code, 1);
    assert.equal(r.json.signatureStatus, 'invalid');
});

test('hash-only, unsigned: signature absent, still not a mismatch', async () => {
    const r = await verify('hash-only-unsigned', '--hash', HASH);
    assert.equal(r.code, 0, r.stdout + r.stderr);
    assert.equal(r.json.hashStatus, 'match');
    assert.equal(r.json.signatureStatus, 'absent');
    assert.equal(r.json.ok, true);
    assert.equal(r.json.verified, true);
});

test('hash-only, unsigned, no --hash: nothing was actually checked, so this is not a pass (#149)', async () => {
    const r = await verify('hash-only-unsigned');
    assert.equal(r.json.hashStatus, 'unchecked');
    assert.equal(r.json.signatureStatus, 'absent');
    assert.equal(r.json.ok, false);
    assert.equal(r.json.verified, false);
    assert.notEqual(r.code, 0);
});

test('human output says NOTHING VERIFIED, not VERIFICATION PASSED, when both checks are skipped (#149)', async () => {
    const r = await new Promise((resolve) => {
        const child = spawn(process.execPath, [cli, 'verify', 'hash-only-unsigned', '--gateway', gateway]);
        let out = '';
        child.stdout.on('data', (d) => { out += d; });
        child.on('close', (code) => resolve({ code, out }));
    });
    assert.notEqual(r.code, 0);
    assert.match(r.out, /NOTHING VERIFIED/);
    assert.doesNotMatch(r.out, /VERIFICATION PASSED/);
});

test('record mode is unchanged: valid record passes', async () => {
    const r = await verify('record');
    assert.equal(r.code, 0, r.stdout + r.stderr);
    assert.equal(r.json.mode, 'record');
    assert.equal(r.json.hashStatus, 'match');
    assert.equal(r.json.signatureStatus, 'valid');
});

test('record mode: tampered record fails hash and signature', async () => {
    const r = await verify('record-tampered');
    assert.equal(r.code, 1);
    assert.equal(r.json.hashStatus, 'mismatch');
    assert.equal(r.json.signatureStatus, 'invalid');
});

test('real mainnet hash-only anchor QmZDVSxE… verifies', async () => {
    const r = await verify('mainnet-QmZDVSxE', '--hash', MAINNET_HASH);
    assert.equal(r.code, 0, r.stdout + r.stderr);
    assert.equal(r.json.hashStatus, 'match');
    assert.equal(r.json.signatureStatus, 'valid');
});

test('human output says NOT CHECKED, not MISMATCH, for hash-only without --hash', async () => {
    const r = await new Promise((resolve) => {
        const child = spawn(process.execPath, [cli, 'verify', 'hash-only-base64', '--gateway', gateway]);
        let out = '';
        child.stdout.on('data', (d) => { out += d; });
        child.on('close', (code) => resolve({ code, out }));
    });
    assert.equal(r.code, 0);
    assert.match(r.out, /NOT CHECKED/);
    assert.doesNotMatch(r.out, /MISMATCH/);
    assert.match(r.out, /VERIFICATION PASSED/);
});

function verifyHuman(fixture, ...extra) {
    return new Promise((resolve) => {
        const child = spawn(process.execPath, [cli, 'verify', fixture, '--gateway', gateway, ...extra]);
        let out = '';
        child.stdout.on('data', (d) => { out += d; });
        child.on('close', (code) => resolve({ code, out }));
    });
}

const mismatchLine = (out) => out.split('\n').find((l) => l.includes('MISMATCH'));

test('record mode, intact record but --hash differs: names the anchored hash once and shows yours', async () => {
    const other = 'a'.repeat(64);
    const j = await verify('record', '--hash', other);
    assert.equal(j.code, 1);
    assert.equal(j.json.hashStatus, 'mismatch');
    assert.equal(j.json.providedHash, other);
    const line = mismatchLine((await verifyHuman('record', '--hash', other)).out);
    assert.ok(line);
    assert.equal(line.split(j.json.expectedHash).length - 1, 1, line);
    assert.ok(line.includes(`Yours (--hash/--evidence): ${other}`), line);
    assert.ok(!line.includes('Recomputed from record'), line);
});

test('record mode, tampered record: shows the recomputed hash next to the anchored one', async () => {
    const j = await verify('record-tampered');
    const line = mismatchLine((await verifyHuman('record-tampered')).out);
    assert.ok(line);
    assert.ok(line.includes(`Anchored: ${j.json.expectedHash}`), line);
    assert.ok(line.includes(`Recomputed from record: ${j.json.computedHash}`), line);
    assert.ok(!line.includes('Yours'), line);
});

test('hash-only, --hash differs: shows the anchored hash and yours', async () => {
    const other = 'b'.repeat(64);
    const line = mismatchLine((await verifyHuman('hash-only-base64', '--hash', other)).out);
    assert.ok(line);
    assert.ok(line.includes(`Anchored: ${HASH}, Yours (--hash/--evidence): ${other}`), line);
});

test('human output prints Tag and Anchored at when present and leaves --json unchanged', async () => {
    const res = await verifyHuman('mainnet-QmZDVSxE');
    assert.equal(res.code, 0, res.out);
    assert.ok(res.out.includes('Tag:            x-demo'), res.out);
    assert.ok(
        res.out.includes("Anchored at:    2026-10-13T20:45:56.631Z (anchoring node's clock, not a ledger time)"),
        res.out
    );

    const jsonRes = await verifyHuman('mainnet-QmZDVSxE', '--json');
    assert.equal(jsonRes.code, 0);
    const parsed = JSON.parse(jsonRes.out);
    assert.equal('tag' in parsed, false);
    assert.equal('anchoredAt' in parsed, false);
});

test('human output omits Tag and Anchored at when absent from the document', async () => {
    const { default: http } = await import('node:http');
    const { readFileSync } = await import('node:fs');
    const fixture = JSON.parse(readFileSync(new URL('./fixtures/verify/record.json', import.meta.url), 'utf8'));
    delete fixture.tag;
    delete fixture.anchoredAt;

    const srv = http.createServer((_req, res) => {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(fixture));
    });
    await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
    const localGateway = `http://127.0.0.1:${srv.address().port}`;
    try {
        const res = await new Promise((resolve) => {
            const child = spawn(process.execPath, [cli, 'verify', 'record-without-meta', '--gateway', localGateway]);
            let out = '';
            child.stdout.on('data', (d) => { out += d; });
            child.on('close', (code) => resolve({ code, out }));
        });
        assert.equal(res.code, 0, res.out);
        assert.equal(res.out.includes('Tag:'), false, res.out);
        assert.equal(res.out.includes('Anchored at:'), false, res.out);
    } finally {
        await new Promise((resolve) => srv.close(resolve));
    }
});
