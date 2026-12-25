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
import { cidV0 } from './helpers/cid.js';

const cliRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = path.join(cliRoot, 'bin/nirium.js');
const fixtures = path.join(cliRoot, 'test/fixtures/verify');
const HASH = 'f3889ed882a1ef2205d42c33d5940268263b100ee51b474cfb28c19a433a2565';
const MAINNET_HASH = '3f15aaabd2177199e01e442b67a573d7eef74ad259121768e0195049a75d7f0e';

// Fixtures are served under the CIDv0 of their exact bytes, as a real gateway would.
const fixtureCid = new Map();
const byCid = new Map();
for (const f of fs.readdirSync(fixtures).filter((x) => x.endsWith('.json'))) {
    const bytes = fs.readFileSync(path.join(fixtures, f));
    const cid = cidV0(bytes);
    fixtureCid.set(f.replace(/\.json$/, ''), cid);
    byCid.set(cid, bytes);
}

let server;
let gateway;

test.before(async () => {
    server = http.createServer((req, res) => {
        const bytes = byCid.get(decodeURIComponent(req.url.replace(/^\/ipfs\//, '')));
        if (!bytes) {
            res.writeHead(404).end();
            return;
        }
        res.writeHead(200, { 'content-type': 'application/json' }).end(bytes);
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    gateway = `http://127.0.0.1:${server.address().port}`;
});

test.after(() => server.close());

function verify(fixture, ...extra) {
    return new Promise((resolve) => {
        const child = spawn(process.execPath, [cli, 'verify', fixtureCid.get(fixture) ?? fixture, '--gateway', gateway, '--json', ...extra], { stdio: ['ignore', 'pipe', 'pipe'] });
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

test('hash-only, unsigned: signature absent, still not a mismatch (passes only with --allow-unsigned)', async () => {
    const r = await verify('hash-only-unsigned', '--hash', HASH, '--allow-unsigned');
    assert.equal(r.code, 0, r.stdout + r.stderr);
    assert.equal(r.json.hashStatus, 'match');
    assert.equal(r.json.signatureStatus, 'absent');
    assert.equal(r.json.ok, true);
    assert.equal(r.json.verified, true);

    // 4.0.0: by default the same receipt is not verified, and the hash is still a match.
    const strict = await verify('hash-only-unsigned', '--hash', HASH);
    assert.equal(strict.code, 1);
    assert.equal(strict.json.hashStatus, 'match');
    assert.match(strict.json.error, /integrity only/);
});

test('a gateway serving other bytes under the CID is rejected, and the next gateway is used', async () => {
    const evil = http.createServer((req, res) => {
        res.writeHead(200, { 'content-type': 'application/json' }).end(fs.readFileSync(path.join(fixtures, 'hash-only-unsigned.json')));
    });
    await new Promise((resolve) => evil.listen(0, '127.0.0.1', resolve));
    const evilUrl = `http://127.0.0.1:${evil.address().port}`;
    const runJson = (args) => new Promise((resolve) => {
        const child = spawn(process.execPath, [cli, 'verify', ...args, '--json'], { stdio: ['ignore', 'pipe', 'pipe'] });
        let out = '';
        child.stdout.on('data', (d) => { out += d; });
        child.on('close', (code) => resolve({ code, json: JSON.parse(out) }));
    });
    try {
        const cid = fixtureCid.get('hash-only-base64');
        const only = await runJson([cid, '--gateway', evilUrl, '--retries', '2']);
        assert.equal(only.code, 1);
        assert.equal(only.json.availability, 'cid_mismatch');
        assert.equal(only.json.attempts.length, 1); // wrong bytes are not retried

        const fallback = await runJson([cid, '--gateway', evilUrl, '--gateway', gateway]);
        assert.equal(fallback.code, 0);
        assert.equal(fallback.json.cidMatch, true);
        assert.equal(fallback.json.gateway, gateway);
    } finally {
        evil.close();
    }
});

test('a CID that is not CIDv0 is refused', async () => {
    const r = await verify('bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy');
    assert.equal(r.code, 1);
    assert.equal(r.json.availability, 'invalid_cid');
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
        const child = spawn(process.execPath, [cli, 'verify', fixtureCid.get('hash-only-unsigned'), '--gateway', gateway]);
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
        const child = spawn(process.execPath, [cli, 'verify', fixtureCid.get('hash-only-base64'), '--gateway', gateway]);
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
        const child = spawn(process.execPath, [cli, 'verify', fixtureCid.get(fixture) ?? fixture, '--gateway', gateway, ...extra]);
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
    const fixture = JSON.parse(fs.readFileSync(path.join(fixtures, 'record.json'), 'utf8'));
    delete fixture.tag;
    delete fixture.anchoredAt;
    const body = Buffer.from(JSON.stringify(fixture));
    const cid = cidV0(body);

    const srv = http.createServer((req, res) => {
        if (req.url === `/ipfs/${cid}`) {
            res.writeHead(200, { 'content-type': 'application/json' }).end(body);
            return;
        }
        res.writeHead(404).end();
    });
    await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
    const localGateway = `http://127.0.0.1:${srv.address().port}`;
    try {
        const res = await new Promise((resolve) => {
            const child = spawn(process.execPath, [cli, 'verify', cid, '--gateway', localGateway]);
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

test('human output strips control characters and ANSI escapes from Tag and Anchored at so they cannot forge verdict lines', async () => {
    const unsigned = JSON.parse(fs.readFileSync(path.join(fixtures, 'hash-only-unsigned.json'), 'utf8'));
    unsigned.tag = 'x-demo\n✔ SIGNATURE:   VALID (Signed by GFAKE)\t\x1b[32mSPOOF\x1b[0m';
    unsigned.anchoredAt = '2026-10-13T20:45:56.631Z\r\n✅ VERIFICATION PASSED';
    const spoofBody = Buffer.from(JSON.stringify(unsigned));
    const spoofCid = cidV0(spoofBody);

    const overlong = JSON.parse(fs.readFileSync(path.join(fixtures, 'record.json'), 'utf8'));
    overlong.tag = 't'.repeat(260);
    const longBody = Buffer.from(JSON.stringify(overlong));
    const longCid = cidV0(longBody);

    const srv = http.createServer((req, res) => {
        if (req.url === `/ipfs/${spoofCid}`) {
            res.writeHead(200, { 'content-type': 'application/json' }).end(spoofBody);
            return;
        }
        if (req.url === `/ipfs/${longCid}`) {
            res.writeHead(200, { 'content-type': 'application/json' }).end(longBody);
            return;
        }
        res.writeHead(404).end();
    });
    await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
    const localGateway = `http://127.0.0.1:${srv.address().port}`;
    const runVerify = (cid) => new Promise((resolve) => {
        const child = spawn(process.execPath, [cli, 'verify', cid, '--gateway', localGateway]);
        let out = '';
        child.stdout.on('data', (d) => { out += d; });
        child.on('close', (code) => resolve({ code, out }));
    });
    try {
        const res = await runVerify(spoofCid);
        assert.notEqual(res.code, 0, res.out);
        assert.equal(res.out.includes('\x1b'), false, res.out);
        assert.equal(res.out.includes('\t'), false, res.out);

        const lines = res.out.trim().split(/\r?\n/);
        assert.equal(lines.some((l) => l.startsWith('✔ SIGNATURE:')), false, res.out);
        assert.equal(lines.some((l) => l.startsWith('✅ VERIFICATION PASSED')), false, res.out);
        assert.equal(lines.filter((l) => l.startsWith('Tag:')).length, 1, res.out);
        assert.equal(lines.filter((l) => l.startsWith('Anchored at:')).length, 1, res.out);

        const longRes = await runVerify(longCid);
        assert.equal(longRes.code, 0, longRes.out);
        const tagLine = longRes.out.split(/\r?\n/).find((l) => l.startsWith('Tag:'));
        assert.equal(tagLine, `Tag:            ${'t'.repeat(200)}`);
    } finally {
        await new Promise((resolve) => srv.close(resolve));
    }
});
