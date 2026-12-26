/**
 * Post-quantum receipt signature (ML-DSA-65), offline. Runs the built package
 * (run `npm run build` first), like audit-sign.test.ts.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';

const require = createRequire(import.meta.url);
const sdk = require('../dist/index.js');
const { pqKeygen, attestPq, verifyPq, pqKeyId, pqKeyRegistrationOperation, findPqKeyRegistration,
    checkPqKeyRegistration, findFirstPqKeyRegistration, auditContentSha256, attestAuditRecord, PQ_REGISTRATION_KEY } = sdk;
const { Keypair, Operation } = require('@stellar/stellar-sdk');

const RECORD = { order: 'A-12', amount: '0.05', asset: 'USDC', approvedBy: 'policy-v1' };
const SHA = auditContentSha256({ record: RECORD });
const SEED = new Uint8Array(32).fill(7);

test('same seed gives the same key pair; sizes are FIPS 204 ML-DSA-65', () => {
    const a = pqKeygen(SEED);
    const b = pqKeygen(SEED);
    assert.deepEqual(Buffer.from(a.publicKey), Buffer.from(b.publicKey));
    assert.equal(a.publicKey.length, 1952);
    assert.equal(a.secretKey.length, 4032);
    assert.throws(() => pqKeygen(new Uint8Array(31)), /32 bytes/);
});

test('attestPq signs the same statement as the ed25519 agent signature', () => {
    const keys = pqKeygen(SEED);
    const pq = attestPq(SHA, keys);
    assert.equal(pq.alg, 'ml-dsa-65');
    assert.equal(Buffer.from(pq.signature, 'base64').length, 3309);
    assert.deepEqual(verifyPq(pq, SHA), { ok: true });
    // The ed25519 signature on the same receipt covers the same bytes.
    const kp = Keypair.random();
    const agent = attestAuditRecord({ record: RECORD }, kp);
    assert.ok(kp.verify(Buffer.from(`nirium-audit-v1:${SHA}`), Buffer.from(agent.signature, 'base64')));
    // Upper-case hash is the same statement.
    assert.deepEqual(verifyPq(pq, SHA.toUpperCase()), { ok: true });
});

test('a changed record fails', () => {
    const pq = attestPq(SHA, pqKeygen(SEED));
    const other = auditContentSha256({ record: { ...RECORD, amount: '5.00' } });
    const r = verifyPq(pq, other);
    assert.equal(r.ok, false);
    assert.match(r.error, /does not verify/);
});

test('one flipped bit in the signature fails', () => {
    const pq = attestPq(SHA, pqKeygen(SEED));
    const sig = Buffer.from(pq.signature, 'base64');
    sig[100] ^= 1;
    assert.equal(verifyPq({ ...pq, signature: sig.toString('base64') }, SHA).ok, false);
});

test('another key fails', () => {
    const pq = attestPq(SHA, pqKeygen(SEED));
    const otherKey = Buffer.from(pqKeygen(new Uint8Array(32).fill(8)).publicKey).toString('base64');
    assert.equal(verifyPq({ ...pq, key: otherKey }, SHA).ok, false);
});

test('malformed blocks fail with a reason, never throw', () => {
    const pq = attestPq(SHA, pqKeygen(SEED));
    const cases: Array<[unknown, RegExp]> = [
        [null, /must be an object/],
        [[], /must be an object/],
        [{ ...pq, alg: 'ed25519' }, /pq.alg/],
        [{ ...pq, key: 'not base64!' }, /pq.key/],
        [{ ...pq, key: '' }, /pq.key/],
        [{ ...pq, signature: undefined }, /pq.signature/],
        [{ ...pq, signature: Buffer.from(pq.signature, 'base64').subarray(0, 3000).toString('base64') }, /3309 bytes/],
        [{ ...pq, key: Buffer.alloc(32).toString('base64') }, /1952 bytes/],
    ];
    for (const [input, re] of cases) {
        const r = verifyPq(input, SHA);
        assert.equal(r.ok, false);
        assert.match(r.error, re);
    }
    assert.match(verifyPq(pq, 'abc').error, /64 hex/);
});

test('registration operation stores sha-256 of the public key under nirium-pq-v1', () => {
    const keys = pqKeygen(SEED);
    const id = pqKeyId(keys.publicKey);
    assert.equal(id, createHash('sha256').update(keys.publicKey).digest('hex'));
    assert.equal(pqKeyId(Buffer.from(keys.publicKey).toString('base64')), id);
    const op = pqKeyRegistrationOperation(keys.publicKey);
    const parsed = Operation.fromXDRObject(op);
    assert.equal(parsed.type, 'manageData');
    assert.equal(parsed.name, PQ_REGISTRATION_KEY);
    assert.equal(Buffer.from(parsed.value).toString('hex'), id);
});

function horizonStub(pages: any[][]) {
    const urls: string[] = [];
    const fetchImpl = (async (url: string) => {
        urls.push(url);
        const i = urls.length - 1;
        const records = pages[i] ?? [];
        return new Response(JSON.stringify({ _embedded: { records }, _links: { next: { href: `https://h.invalid/next/${i + 1}` } } }),
            { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    return { fetchImpl, urls };
}

const OTHER_VALUE = Buffer.alloc(32, 9).toString('base64');

function regOps(account: string, publicKey: Uint8Array) {
    const value = Buffer.from(pqKeyId(publicKey), 'hex').toString('base64');
    return (o: object) => ({ type: 'manage_data', name: PQ_REGISTRATION_KEY, value, transaction_successful: true, source_account: account, ...o });
}

test('findPqKeyRegistration: the first own, successful registration counts (failed, foreign and deleted ones are skipped)', async () => {
    const account = Keypair.random().publicKey();
    const keys = pqKeygen(SEED);
    const op = regOps(account, keys.publicKey);
    const filler = Array.from({ length: 200 }, () => ({ type: 'payment' }));
    const { fetchImpl, urls } = horizonStub([
        filler,
        [
            op({ value: OTHER_VALUE, transaction_successful: false, transaction_hash: 'failed-other' }),
            op({ value: OTHER_VALUE, source_account: Keypair.random().publicKey(), transaction_hash: 'someone-else' }),
            op({ value: '', transaction_hash: 'deletion' }),
            op({ transaction_hash: 'good', created_at: '2026-12-04T18:00:00Z' }),
            op({ value: OTHER_VALUE, transaction_hash: 'later-other', created_at: '2026-12-05T18:00:00Z' }),
        ],
    ]);
    const reg = await findPqKeyRegistration(account, keys.publicKey, { horizonUrl: 'https://h.invalid/', fetchImpl });
    assert.deepEqual(reg, { account, keyId: pqKeyId(keys.publicKey), txHash: 'good', registeredAt: '2026-12-04T18:00:00Z' });
    assert.equal(urls[0], `https://h.invalid/accounts/${account}/operations?order=asc&limit=200`);
    assert.equal(urls.length, 2);
});

test('a key registered after another key does not count, even if registered before the receipt', async () => {
    // The attack: after ed25519 breaks, someone registers their own ML-DSA key on the victim's account.
    const account = Keypair.random().publicKey();
    const keys = pqKeygen(SEED);
    const op = regOps(account, keys.publicKey);
    const { fetchImpl } = horizonStub([[
        op({ value: OTHER_VALUE, transaction_hash: 'first-other', created_at: '2026-12-01T00:00:00Z' }),
        op({ transaction_hash: 'second-this', created_at: '2026-12-04T18:00:00Z' }),
    ]]);
    assert.equal(await findPqKeyRegistration(account, keys.publicKey, { fetchImpl }), null);
    const check = await checkPqKeyRegistration(account, keys.publicKey, { fetchImpl: horizonStub([[
        op({ value: OTHER_VALUE, transaction_hash: 'first-other', created_at: '2026-12-01T00:00:00Z' }),
        op({ transaction_hash: 'second-this', created_at: '2026-12-04T18:00:00Z' }),
    ]]).fetchImpl });
    assert.equal(check.status, 'not-first');
    assert.deepEqual(check.first, { account, keyId: Buffer.alloc(32, 9).toString('hex'), txHash: 'first-other', registeredAt: '2026-12-01T00:00:00Z' });
});

test('checkPqKeyRegistration says first / not-registered; findFirstPqKeyRegistration returns the first key whatever it is', async () => {
    const account = Keypair.random().publicKey();
    const keys = pqKeygen(SEED);
    const op = regOps(account, keys.publicKey);
    const first = await checkPqKeyRegistration(account, keys.publicKey, { fetchImpl: horizonStub([[op({ transaction_hash: 'a', created_at: 't' })]]).fetchImpl });
    assert.equal(first.status, 'first');
    assert.equal(first.first?.txHash, 'a');
    const none = await checkPqKeyRegistration(account, keys.publicKey, { fetchImpl: horizonStub([[{ type: 'payment' }]]).fetchImpl });
    assert.deepEqual(none, { status: 'not-registered', first: null });
    const any = await findFirstPqKeyRegistration(account, { fetchImpl: horizonStub([[op({ value: OTHER_VALUE, transaction_hash: 'b', created_at: 't2' })]]).fetchImpl });
    assert.equal(any?.keyId, Buffer.alloc(32, 9).toString('hex'));
});

test('findPqKeyRegistration returns null when absent, and for an unknown account', async () => {
    const account = Keypair.random().publicKey();
    const { fetchImpl } = horizonStub([[{ type: 'payment' }]]);
    assert.equal(await findPqKeyRegistration(account, pqKeygen(SEED).publicKey, { fetchImpl }), null);
    const notFound = (async () => new Response('{}', { status: 404 })) as typeof fetch;
    assert.equal(await findPqKeyRegistration(account, pqKeygen(SEED).publicKey, { fetchImpl: notFound }), null);
    await assert.rejects(() => findPqKeyRegistration('GBAD', pqKeygen(SEED).publicKey, { fetchImpl }), /G\.\.\. address/);
});

test('a history longer than maxPages throws instead of saying "not registered"', async () => {
    const account = Keypair.random().publicKey();
    const filler = Array.from({ length: 200 }, () => ({ type: 'payment' }));
    const { fetchImpl, urls } = horizonStub([filler, filler, filler]);
    await assert.rejects(() => findPqKeyRegistration(account, pqKeygen(SEED).publicKey, { fetchImpl, maxPages: 2 }), /longer than 2 pages/);
    assert.equal(urls.length, 2);
});

test('an answer without the list of operations throws instead of saying "not registered"', async () => {
    const account = Keypair.random().publicKey();
    for (const body of ['{}', 'null', '{"_embedded":{"records":{}}}']) {
        const fetchImpl = (async () => new Response(body, { status: 200 })) as typeof fetch;
        await assert.rejects(() => checkPqKeyRegistration(account, pqKeygen(SEED).publicKey, { fetchImpl }), /without a list of operations/);
    }
});
