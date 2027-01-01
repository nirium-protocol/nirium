/**
 * `nirium verify` against hash-only and record audit documents (#139).
 * Each case serves a fixture from a local HTTP "gateway" and runs the real CLI.
 * Fixtures are generated with fixed throwaway seeds; mainnet-QmZDVSxE.json is a
 * copy of the real anchor QmZDVSxEfi3TLmcK1wLNydUHgGebfnTQ8i2EaEYfg2RUD6.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { Keypair } from '@stellar/stellar-sdk';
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

// Text from the file is shown on its own line, with control, invisible and direction marks as \\uXXXX.
const signer = Keypair.random();
function signed(record, over = {}, agent = {}) {
    const hash = crypto.createHash('sha256').update(JSON.stringify(record)).digest('hex');
    const signature = Buffer.from(signer.sign(Buffer.from(`nirium-audit-v1:${hash}`, 'utf8'))).toString('base64');
    return { version: '1', content_sha256: hash, record, agent: { id: 'demo', key: signer.publicKey(), signature, ...agent }, ...over };
}
function serve(content) {
    const bytes = Buffer.from(typeof content === 'string' ? content : JSON.stringify(content), 'utf8');
    const cid = cidV0(bytes);
    byCid.set(cid, bytes);
    return cid;
}
const EXTRA = '\u001b[2J\u009b2A\r\n✔ EXTRA LINE\u202e\u200b\u2028';
const ESCAPED = '\\u001b[2J\\u009b2A\\u000d\\u000a✔ EXTRA LINE\\u202e\\u200b\\u2028';
const onOneLine = (out) => {
    assert.doesNotMatch(out, /[\p{Cf}\p{Zl}\p{Zp}]|(?!\n)\p{Cc}/u);
    assert.ok(!out.split('\n').some((l) => l.startsWith('✔ EXTRA LINE')), out);
};

test('printed text: agent.id stays on its own line and is marked as not signed', async () => {
    const cid = serve(signed({ a: 1 }, {}, { id: EXTRA }));
    const r = await verifyHuman(cid);
    assert.equal(r.code, 0, r.out);
    onOneLine(r.out);
    assert.ok(r.out.includes(`   Agent ID:   ${ESCAPED} (a label, not signed)`), r.out);
    // --json escapes the same characters and still reads back as the same value.
    const j = await verify(cid);
    onOneLine(j.stdout);
    assert.equal(j.json.agentId, EXTRA);
});

test('printed text: a label longer than the node allows is cut', async () => {
    const r = await verifyHuman(serve(signed({ a: 1 }, {}, { id: 'x'.repeat(65) })));
    assert.ok(r.out.includes(`   Agent ID:   ${'x'.repeat(64)}... (cut) (a label, not signed)`), r.out);
});

test('printed text: agent.key', async () => {
    const r = await verifyHuman(serve(signed({ a: 1 }, {}, { key: EXTRA + 'x'.repeat(5000) })));
    assert.equal(r.code, 1);
    onOneLine(r.out);
    assert.ok(r.out.includes(ESCAPED), r.out);
    assert.ok(r.out.split('\n').every((l) => l.length < 600), 'a long value does not push the rest off the screen');
});

test('printed text: receipt extension fields', async () => {
    const r = await verifyHuman(serve(signed({ ext: 'nirium-receipt-extensions-v1', payment: { attempt: EXTRA } })));
    assert.equal(r.code, 1);
    onOneLine(r.out);
    assert.ok(r.out.includes(`record=${ESCAPED}`), r.out);
});

test('printed text: the first bytes of a file that is not JSON', async () => {
    const r = await verifyHuman(serve(EXTRA));
    assert.equal(r.code, 1);
    onOneLine(r.out);
});

test('printed text: an error that quotes the --seller-receipt file', async () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'nirium-cli-')), 'seller.json');
    fs.writeFileSync(file, '{"a":1,"a":2}');
    assert.match((await verify('record', '--seller-receipt', file)).stderr, /--seller-receipt: the key "a" appears twice/);
    fs.writeFileSync(file, '\u001b[2J');
    const r = await verify('record', '--seller-receipt', file);
    fs.rmSync(path.dirname(file), { recursive: true });
    assert.equal(r.code, 1);
    onOneLine(r.stderr);
    assert.match(r.stderr, /--seller-receipt: .*\\u001b/);
});

test('a file that can be read two ways, or not at all, is refused as unreadable and not as a gateway error', async () => {
    const text = JSON.stringify(signed({ amount: '5' }));
    const cases = [
        [text.replace('"amount":"5"', '"amount":"5000","amount":"5"'), /the key "amount" appears twice/],
        [text.replace('"agent":', '"agent":{"key":"other"},"\\u0061gent":'), /the key "agent" appears twice/],
        [JSON.stringify(signed({ amount: null })).replace('"amount":null', '"amount":1e999'), /the number 1e999 is too big/],
        ['hello', /not valid JSON/],
    ];
    for (const [content, why] of cases) {
        const r = await verify(serve(content), '--allow-unsigned');
        assert.equal(r.code, 1, r.stdout);
        assert.equal(r.json.availability, 'unreadable');
        assert.equal(r.json.cidMatch, true);
        assert.match(r.json.error, why);
    }
    const out = (await verifyHuman(serve('hello'))).out;
    assert.match(out, /❌ CONTENT: /);
    assert.match(out, /VERIFICATION FAILED \(these are the bytes of this CID, but not a readable receipt\)/);
    // Same key names in different objects, or inside a string, are fine.
    assert.equal((await verify(serve(signed({ a: { a: 1 }, b: [{ a: 1 }, { a: 1 }], c: '"a":1,"a":2' })))).code, 0);
});

test('agent values of the wrong type get a verdict, not a crash', async () => {
    let r = await verifyHuman(serve(signed({ a: 1 }, {}, { id: { toString: 1 } })));
    assert.equal(r.code, 0, r.out);
    assert.ok(r.out.includes('   Agent ID:   {"toString":1} (a label, not signed)'), r.out);
    r = await verifyHuman(serve(signed({ a: 1 }, {}, { key: { toString: 1 } })));
    assert.equal(r.code, 1);
    assert.match(r.out, /❌ SIGNATURE: {3}INVALID/);
});

test('the last line says when a pass covers less than a signed record', async () => {
    assert.match((await verifyHuman(serve(signed({ a: 1 })))).out, /✅ VERIFICATION PASSED$/m);
    assert.match((await verifyHuman('hash-only-base64')).out, /PASSED \(a signed hash: nothing else in the file was checked\)/);
    // A key written in the file signed nothing if its signature is missing.
    const named = serve(signed({ a: 1 }, {}, { signature: undefined }));
    assert.equal((await verifyHuman(named)).code, 1);
    const r = await verifyHuman(named, '--allow-unsigned');
    assert.equal(r.code, 0);
    assert.match(r.out, /PASSED \(integrity only: no signature says which key declared it\)/);
    assert.ok(!r.out.includes(signer.publicKey()), r.out);
});
