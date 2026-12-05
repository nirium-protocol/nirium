/**
 * Second post-quantum receipt signature (SLH-DSA-SHA2-128s, FIPS 205), offline.
 * Runs the built package (run `npm run build` first), like pq-sign.test.ts.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const sdk = require('../dist/index.js');
const { slhKeygen, attestSlh, verifySlh, slhKeyId, slhKeyRegistrationOperation, checkSlhKeyRegistration,
    findFirstSlhKeyRegistration, SLH_REGISTRATION_KEY, pqKeygen, attestPq, verifyPq, auditContentSha256,
    findFirstPqKeyRegistration } = sdk;
const { Keypair, Operation } = require('@stellar/stellar-sdk');

const RECORD = { order: 'A-12', amount: '0.05', asset: 'USDC', approvedBy: 'policy-v1' };
const SHA = auditContentSha256({ record: RECORD });
const SEED = new Uint8Array(48).fill(7);
// Signing takes about a second, so sign once and reuse.
const KEYS = slhKeygen(SEED);
const SLH = attestSlh(SHA, KEYS);

test('same seed gives the same key pair; sizes are FIPS 205 SLH-DSA-SHA2-128s', () => {
    const b = slhKeygen(SEED);
    assert.deepEqual(Buffer.from(KEYS.publicKey), Buffer.from(b.publicKey));
    assert.equal(KEYS.publicKey.length, 32);
    assert.equal(KEYS.secretKey.length, 64);
    assert.throws(() => slhKeygen(new Uint8Array(32)), /48 bytes/);
});

test('attestSlh signs the same statement as agent and pq, and both verify on one receipt', () => {
    assert.equal(SLH.alg, 'slh-dsa-sha2-128s');
    assert.equal(Buffer.from(SLH.signature, 'base64').length, 7856);
    assert.deepEqual(verifySlh(SLH, SHA), { ok: true });
    assert.deepEqual(verifySlh(SLH, SHA.toUpperCase()), { ok: true });
    const pq = attestPq(SHA, pqKeygen(new Uint8Array(32).fill(7)));
    assert.deepEqual(verifyPq(pq, SHA), { ok: true });
});

test('a changed record fails', () => {
    const other = auditContentSha256({ record: { ...RECORD, amount: '5.00' } });
    const r = verifySlh(SLH, other);
    assert.equal(r.ok, false);
    assert.match(r.error, /does not verify/);
});

test('one flipped bit in the signature fails', () => {
    const sig = Buffer.from(SLH.signature, 'base64');
    for (const i of [0, 100, 7855]) {
        const bad = Buffer.from(sig);
        bad[i] ^= 1;
        assert.equal(verifySlh({ ...SLH, signature: bad.toString('base64') }, SHA).ok, false, `bit at byte ${i}`);
    }
});

test('another key fails', () => {
    const otherKey = Buffer.from(slhKeygen(new Uint8Array(48).fill(8)).publicKey).toString('base64');
    assert.equal(verifySlh({ ...SLH, key: otherKey }, SHA).ok, false);
});

test('an ML-DSA block in the slh field fails, and an slh block in the pq field fails', () => {
    const pq = attestPq(SHA, pqKeygen(new Uint8Array(32).fill(7)));
    assert.match(verifySlh(pq, SHA).error, /slh.alg/);
    assert.equal(verifyPq(SLH, SHA).ok, false);
});

test('malformed blocks fail with a reason, never throw', () => {
    const cases: Array<[unknown, RegExp]> = [
        [null, /must be an object/],
        [[], /must be an object/],
        [{ ...SLH, alg: 'ml-dsa-65' }, /slh.alg/],
        [{ ...SLH, key: 'not base64!' }, /slh.key/],
        [{ ...SLH, key: '' }, /slh.key/],
        [{ ...SLH, signature: undefined }, /slh.signature/],
        [{ ...SLH, signature: Buffer.from(SLH.signature, 'base64').subarray(0, 7000).toString('base64') }, /7856 bytes/],
        [{ ...SLH, key: Buffer.alloc(48).toString('base64') }, /32 bytes/],
    ];
    for (const [input, re] of cases) {
        const r = verifySlh(input, SHA);
        assert.equal(r.ok, false);
        assert.match(r.error, re);
    }
    assert.match(verifySlh(SLH, 'abc').error, /64 hex/);
});

test('registration operation stores the raw 32-byte public key under nirium-slh-v1', () => {
    const id = slhKeyId(KEYS.publicKey);
    assert.equal(id, Buffer.from(KEYS.publicKey).toString('hex'));
    assert.equal(slhKeyId(Buffer.from(KEYS.publicKey).toString('base64')), id);
    assert.throws(() => slhKeyId(new Uint8Array(31)), /32 bytes/);
    const parsed = Operation.fromXDRObject(slhKeyRegistrationOperation(KEYS.publicKey));
    assert.equal(parsed.type, 'manageData');
    assert.equal(parsed.name, SLH_REGISTRATION_KEY);
    assert.equal(Buffer.from(parsed.value).toString('hex'), id);
});

function horizonStub(pages: any[][]) {
    const urls: string[] = [];
    const fetchImpl = (async (url: string) => {
        urls.push(url);
        const i = urls.length - 1;
        return new Response(JSON.stringify({ _embedded: { records: pages[i] ?? [] }, _links: { next: { href: `https://h.invalid/next/${i + 1}` } } }),
            { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    return { fetchImpl, urls };
}

const OTHER_VALUE = Buffer.alloc(32, 9).toString('base64');
const op = (account: string, o: object) => ({ type: 'manage_data', name: SLH_REGISTRATION_KEY,
    value: Buffer.from(KEYS.publicKey).toString('base64'), transaction_successful: true, source_account: account, ...o });

test('only the first own, successful registration counts; a later key does not', async () => {
    const account = Keypair.random().publicKey();
    const first = await checkSlhKeyRegistration(account, KEYS.publicKey, { fetchImpl: horizonStub([[
        op(account, { value: OTHER_VALUE, transaction_successful: false, transaction_hash: 'failed' }),
        op(account, { value: OTHER_VALUE, source_account: Keypair.random().publicKey(), transaction_hash: 'foreign' }),
        op(account, { value: '', transaction_hash: 'deletion' }),
        op(account, { transaction_hash: 'good', created_at: '2026-12-05T18:00:00Z' }),
        op(account, { value: OTHER_VALUE, transaction_hash: 'later', created_at: '2026-12-06T18:00:00Z' }),
    ]]).fetchImpl });
    assert.equal(first.status, 'first');
    assert.deepEqual(first.first, { account, keyId: slhKeyId(KEYS.publicKey), txHash: 'good', registeredAt: '2026-12-05T18:00:00Z' });
    // Another key was registered first: this one does not count, even if it was registered before the receipt.
    const notFirst = await checkSlhKeyRegistration(account, KEYS.publicKey, { fetchImpl: horizonStub([[
        op(account, { value: OTHER_VALUE, transaction_hash: 'other-first', created_at: '2026-12-01T00:00:00Z' }),
        op(account, { transaction_hash: 'this-second', created_at: '2026-12-05T18:00:00Z' }),
    ]]).fetchImpl });
    assert.equal(notFirst.status, 'not-first');
    assert.equal(notFirst.first?.txHash, 'other-first');
});

test('the slh and pq registrations are separate entries', async () => {
    const account = Keypair.random().publicKey();
    const { fetchImpl } = horizonStub([[op(account, { transaction_hash: 'slh-only', created_at: 't' })], [op(account, { transaction_hash: 'slh-only', created_at: 't' })]]);
    assert.equal((await findFirstSlhKeyRegistration(account, { fetchImpl }))?.txHash, 'slh-only');
    assert.equal(await findFirstPqKeyRegistration(account, { fetchImpl }), null);
});

test('not-registered, unknown account, bad address and a too-long history', async () => {
    const account = Keypair.random().publicKey();
    assert.deepEqual(await checkSlhKeyRegistration(account, KEYS.publicKey, { fetchImpl: horizonStub([[{ type: 'payment' }]]).fetchImpl }),
        { status: 'not-registered', first: null });
    const notFound = (async () => new Response('{}', { status: 404 })) as typeof fetch;
    assert.equal(await findFirstSlhKeyRegistration(account, { fetchImpl: notFound }), null);
    await assert.rejects(() => checkSlhKeyRegistration('GBAD', KEYS.publicKey, {}), /G\.\.\. address/);
    const filler = Array.from({ length: 200 }, () => ({ type: 'payment' }));
    await assert.rejects(() => findFirstSlhKeyRegistration(account, { fetchImpl: horizonStub([filler, filler]).fetchImpl, maxPages: 2 }), /longer than 2 pages/);
});
