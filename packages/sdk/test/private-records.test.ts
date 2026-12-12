/**
 * Private records, offline. Runs the built package (run `npm run build` first).
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';

const require = createRequire(import.meta.url);
const {
    Agent, sealRecord, verifyRecordChain, hmacRef, canonicalJson, privateRecordSha256, PRIVATE_RECORD_VERSION,
} = require('../dist/index.js');
const { Keypair } = require('@stellar/stellar-sdk');
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

const N0 = '0'.repeat(63) + '1';
const N1 = '0'.repeat(63) + '2';
const N2 = '0'.repeat(63) + '3';

test('canonical JSON sorts keys at every level and refuses non-JSON values', () => {
    assert.equal(canonicalJson({ b: 1, a: { d: [2, { z: 1, y: 2 }], c: 'x' } }), '{"a":{"c":"x","d":[2,{"y":2,"z":1}]},"b":1}');
    assert.throws(() => canonicalJson({ a: undefined }), /undefined/);
    assert.throws(() => canonicalJson({ a: NaN }), /finite/);
    assert.throws(() => canonicalJson({ a: 1n }), /bigint/);
});

test('same body and nonce give the same hash, whatever the key order', () => {
    const a = sealRecord({ loan: 'L-1', amount: 5000 }, { nonce: N0 });
    const b = sealRecord({ amount: 5000, loan: 'L-1' }, { nonce: N0 });
    assert.equal(a.sha256, b.sha256);
    assert.equal(a.sha256, privateRecordSha256(a.record));
    assert.equal(a.record.v, PRIVATE_RECORD_VERSION);
});

test('a fresh random nonce each time: the same body never gives the same hash twice', () => {
    const a = sealRecord({ loan: 'L-1', amount: 5000 });
    const b = sealRecord({ loan: 'L-1', amount: 5000 });
    assert.notEqual(a.record.nonce, b.record.nonce);
    assert.notEqual(a.sha256, b.sha256);
    assert.match(a.record.nonce, /^[0-9a-f]{64}$/);
});

test('without the nonce a low-entropy record is guessable; with it, the same search finds nothing', () => {
    const sha = (s: string) => createHash('sha256').update(s).digest('hex');
    const bare = sha(canonicalJson({ loan: 'L-1', amount: 5000 }));
    const sealed = sealRecord({ loan: 'L-1', amount: 5000 });
    let foundBare = false;
    let foundSealed = false;
    for (let amount = 0; amount <= 20000; amount += 100) {
        const guess = sha(canonicalJson({ loan: 'L-1', amount }));
        if (guess === bare) foundBare = true;
        if (guess === sealed.sha256) foundSealed = true;
    }
    assert.equal(foundBare, true);
    assert.equal(foundSealed, false);
});

test('a chain of three verifies, and matches its anchored hashes', () => {
    const r0 = sealRecord({ step: 'accepted' }, { chain: true, nonce: N0 });
    const r1 = sealRecord({ step: 'disbursed' }, { after: r0, nonce: N1 });
    const r2 = sealRecord({ step: 'repaid' }, { after: r1, nonce: N2 });
    assert.deepEqual([r0.record.seq, r1.record.seq, r2.record.seq], [0, 1, 2]);
    assert.equal(r0.record.prev, null);
    assert.equal(r1.record.prev, r0.sha256);
    const check = verifyRecordChain([r0.record, r1.record, r2.record], [r0.sha256, r1.sha256, r2.sha256]);
    assert.deepEqual(check, { ok: true, problems: [] });
});

test('editing a middle record breaks its anchored hash and the link after it', () => {
    const r0 = sealRecord({ step: 'accepted' }, { chain: true, nonce: N0 });
    const r1 = sealRecord({ step: 'disbursed', amount: 5000 }, { after: r0, nonce: N1 });
    const r2 = sealRecord({ step: 'repaid' }, { after: r1, nonce: N2 });
    const edited = { ...r1.record, body: { step: 'disbursed', amount: 50000 } };
    const check = verifyRecordChain([r0.record, edited, r2.record], [r0.sha256, r1.sha256, r2.sha256]);
    assert.equal(check.ok, false);
    assert.deepEqual(check.problems.map((p: any) => p.index), [1, 2]);
    assert.match(check.problems[0].reason, /anchored hash/);
    assert.match(check.problems[1].reason, /prev does not match/);
});

test('dropped, reordered or unchained records are reported', () => {
    const r0 = sealRecord({ step: 'a' }, { chain: true, nonce: N0 });
    const r1 = sealRecord({ step: 'b' }, { after: r0, nonce: N1 });
    const r2 = sealRecord({ step: 'c' }, { after: r1, nonce: N2 });
    assert.equal(verifyRecordChain([r0.record, r2.record]).ok, false);
    assert.equal(verifyRecordChain([r1.record, r0.record]).ok, false);
    assert.equal(verifyRecordChain([sealRecord({ step: 'x' }).record]).ok, false);
    assert.equal(verifyRecordChain([]).ok, false);
    assert.throws(() => sealRecord({ step: 'y' }, { after: sealRecord({ step: 'x' }) }), /not part of a chain/);
    assert.throws(() => sealRecord({ step: 'y' }, { after: { ...r0, sha256: 'f'.repeat(64) } }), /does not match/);
});

test('hmacRef is stable per key and scope, differs across scopes, and needs a 32-byte key', () => {
    const key = 'k'.repeat(32);
    assert.equal(hmacRef(key, 'loan-1', 'MPESA-QX12'), hmacRef(key, 'loan-1', 'MPESA-QX12'));
    assert.notEqual(hmacRef(key, 'loan-1', 'MPESA-QX12'), hmacRef(key, 'loan-2', 'MPESA-QX12'));
    assert.notEqual(hmacRef(key, 'loan-1', 'MPESA-QX12'), hmacRef('j'.repeat(32), 'loan-1', 'MPESA-QX12'));
    assert.match(hmacRef(key, 'loan-1', 'MPESA-QX12'), /^[0-9a-f]{64}$/);
    assert.throws(() => hmacRef('short', 'loan-1', 'x'), /32 bytes/);
    assert.throws(() => hmacRef(key, '', 'x'), /scope/);
});

test('anchoring a sealed record sends only its hash and the signature, never the body or nonce', async () => {
    const bodies: any[] = [];
    globalThis.fetch = (async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body));
        bodies.push(body);
        return new Response(JSON.stringify({ cid: 'QmTest', content_sha256: body.hash, anchoredAt: '2026-12-12T00:00:00Z', attestedBy: body.agent?.key }), { status: 201, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    const kp = Keypair.random();
    const sealed = sealRecord({ borrower: '+254700000000', amount: 5000 });
    const agent = new Agent({ apiKey: 'test-placeholder', baseUrl: 'https://backend.invalid' });
    const anchor = await agent.anchorAuditRecord({ hash: sealed.sha256, signer: kp, tag: 'loan' });
    assert.equal(anchor.contentSha256, sealed.sha256);
    const sent = JSON.stringify(bodies[0]);
    assert.equal(sent.includes('+254700000000'), false);
    assert.equal(sent.includes(sealed.record.nonce), false);
    assert.equal(bodies[0].record, undefined);
});
