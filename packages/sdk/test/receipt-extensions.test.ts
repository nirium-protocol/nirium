/**
 * Receipt extensions v1 (docs/receipt-extensions-v1.md), offline. Runs the built package
 * (run `npm run build` first). DNS and the well-known file are faked.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';
import { buildVectors, VECTORS_DIR } from './helpers/vectors-build.mjs';

const require = createRequire(import.meta.url);
const {
    canonicalJson, checkReceiptExtensions, x402AttemptId, x402DecisionRecord, x402PaymentRecord, sellerReceiptOf,
    withPayToProof, checkPayToProof, payToProofMessage,
} = require('../dist/index.js');
const { forwardedListMessage, normalizeTxtData } = require('../dist/payto-proof.js');
const { Keypair } = require('@stellar/stellar-sdk');
const { privateKeyToAccount, generatePrivateKey } = require('viem/accounts');

const JCS = new URL('../../../vectors/jcs/', import.meta.url);

test('RFC 8785: every published vector canonicalizes to the expected bytes', () => {
    const names = readdirSync(new URL('input/', JCS)).filter((f) => f.endsWith('.json'));
    assert.equal(names.length, 6);
    for (const n of names) {
        const input = JSON.parse(readFileSync(new URL(`input/${n}`, JCS), 'utf8'));
        assert.deepEqual(Buffer.from(canonicalJson(input), 'utf8'), readFileSync(new URL(`output/${n}`, JCS)), n);
    }
});

test('canonicalJson refuses what JSON cannot carry, instead of guessing', () => {
    const sparse: unknown[] = [1]; sparse[2] = 2;
    for (const bad of [NaN, Infinity, [1, undefined], sparse, '\ud800', 'a\udfffb', { '\udc00': 1 }, 1n, () => 1, Symbol('x'), new Date(0), new Uint8Array(1)]) {
        assert.throws(() => canonicalJson({ v: bad }), /canonicalJson/);
    }
    assert.equal(canonicalJson({ b: -0, c: '😀' }), '{"b":0,"c":"😀"}');
});

const vectors = readdirSync(VECTORS_DIR).filter((f: string) => f.endsWith('.json')).sort()
    .map((f: string) => JSON.parse(readFileSync(new URL(f, VECTORS_DIR), 'utf8')));
const byId = Object.fromEntries(vectors.map((v: any) => [v.id, v]));

test('the vector files are exactly what vectors-build.mjs produces', () => {
    assert.deepEqual(vectors, buildVectors().sort((a: any, b: any) => (a.id < b.id ? -1 : 1)));
});

for (const v of vectors) {
    test(`vector ${v.id}: ${v.expect}`, () => {
        const failing: string[] = [];
        const hash = createHash('sha256').update(JSON.stringify(v.doc.record)).digest('hex');
        if (hash !== v.doc.content_sha256) failing.push('content_sha256');
        const a = v.doc.agent;
        // Over the anchored hash, so a changed record fails on the hash alone.
        if (!Keypair.fromPublicKey(a.key).verify(Buffer.from(`nirium-audit-v1:${v.doc.content_sha256}`), Buffer.from(a.signature, 'base64'))) failing.push('signature');
        failing.push(...checkReceiptExtensions(v.doc.record, v.inputs).checks.filter((c: any) => !c.ok).map((c: any) => `${c.name} ${c.detail}`));
        assert.equal(failing.length, v.expect === 'valid' ? 0 : 1, `${v.description}\n${failing.join('\n')}`);
    });
}

test('a decision and the payment it allowed carry the same attempt id; a free-form record is not checked', () => {
    assert.equal(byId['d04-signed-joins-payment'].doc.record.intent.attempt, byId['p01-payment'].doc.record.payment.attempt);
    assert.equal(checkReceiptExtensions(byId['p17-free-form-record'].doc.record).present, false);
    assert.equal(checkReceiptExtensions(undefined).present, false);
    assert.throws(() => x402AttemptId({ amount: '1' }), /asset must be a non-empty string/);
});

test('a value of the wrong type fails its check, and never throws', () => {
    const record = (id: string, over: (r: any) => void) => { const r = structuredClone(byId[id].doc.record); over(r); return r; };
    const code = 'decision.code is known and matches the outcome';
    const cases: [any, string][] = [
        [record('p01-payment', (r) => { r.payment.tx = [r.payment.tx]; }), 'payment.tx is a transaction hash'],
        [record('p01-payment', (r) => { r.payment.tx = { toString: 1 }; }), 'payment.tx is a transaction hash'],
        [record('p01-payment', (r) => { r.payment.attempt = { toString: 1 }; }), 'payment.attempt == attempt(payment)'],
        [record('d01-deny-amount', (r) => { r.intent.attempt = { toString: 1 }; }), 'intent.attempt == attempt(intent)'],
        [record('p11-response', (r) => { r.response.sha256 = [r.response.sha256]; }), 'response is { sha256: 64 hex }, on a payment'],
        [record('p04-seller-jws', (r) => { r.seller.sha256 = [r.seller.sha256]; }), 'seller is { format: jws|eip712, sha256: 64 hex }, on a payment'],
        [record('d03-deny-payto-mismatch', (r) => { r.decision.evidence.host = [r.decision.evidence.host]; }), code],
        [record('d03-deny-payto-mismatch', (r) => { r.decision.evidence.fetchedAt = [r.decision.evidence.fetchedAt]; }), code],
        [record('d03-deny-payto-mismatch', (r) => { r.decision.outcome = { toString: 1 }; }), code],
    ];
    for (const [r, name] of cases) {
        assert.deepEqual(checkReceiptExtensions(r).checks.filter((c: any) => !c.ok).map((c: any) => c.name), [name]);
    }
});

const PAYER = Keypair.random().publicKey();
const SELLER = Keypair.random().publicKey();
const ATTACKER = Keypair.random().publicKey();
const URL_PAID = 'https://seller.example/v1/market';
const ctx = (to = SELLER) => ({
    contextVersion: 1, url: URL_PAID, method: 'GET', contextHash: 'c'.repeat(64), signer: PAYER,
    requirements: { scheme: 'exact', network: 'stellar:testnet', asset: 'CTOKEN', payTo: to, amount: '1000', maxTimeoutSeconds: 60 },
    authorization: { contractId: 'CTOKEN', functionName: 'transfer', from: PAYER, to, amount: '1000', nonce: '42', payloadHash: 'd'.repeat(64) },
});

test('the builders refuse records that would not verify', () => {
    const tx = 'ab'.repeat(32);
    const receipt = (over = {}) => ({ format: 'eip712', signature: '0x00', payload: { version: 1, network: 'stellar:testnet', resourceUrl: URL_PAID, payer: PAYER, issuedAt: 1, ...over } });
    const record = x402PaymentRecord({ context: ctx(), tx: tx.toUpperCase(), sellerReceipt: receipt(), responseBody: new TextEncoder().encode('hi').buffer });
    assert.equal(record.payment.tx, tx);
    assert.equal(checkReceiptExtensions(record, { sellerReceipt: receipt(), responseBody: 'hi' }).ok, true);
    assert.throws(() => x402PaymentRecord({ context: ctx(), tx, sellerReceipt: receipt({ payer: ATTACKER }) }), /for another payment: payload.payer/);
    assert.throws(() => x402PaymentRecord({ context: ctx(), tx: 'nope' }), /64 hex/);
    assert.throws(() => x402PaymentRecord({ context: ctx(), tx, purpose: { b: 1, 2: 'x', a: 1, 10: 'y' } }), /integer-like keys/);
    const entry = (decision: object) => ({ outcome: 'DENY', context: ctx(), decision });
    assert.throws(() => x402DecisionRecord(entry({ decision: 'DENY', code: 'NEEDS_APPROVAL' })), /does not go with outcome DENY/);
    assert.throws(() => x402DecisionRecord(entry({ decision: 'DENY', code: 'toString' })), /unknown decision.code/);
    assert.throws(() => x402DecisionRecord({ outcome: 'CONTEXT_MISMATCH', error: 'x' }), /names no payment/);
    assert.equal(x402DecisionRecord({ outcome: 'TIMEOUT', context: ctx(), error: 'no decision within 5000 ms' }).decision.reason, 'no decision within 5000 ms');
});

test("sellerReceiptOf reads the seller's receipt from PAYMENT-RESPONSE", () => {
    const receipt = { format: 'jws', signature: 'a.b.c' };
    const res = (settle: unknown) => new Response('{}', { headers: { 'PAYMENT-RESPONSE': Buffer.from(JSON.stringify(settle)).toString('base64') } });
    assert.deepEqual(sellerReceiptOf(res({ success: true, extensions: { 'offer-receipt': { info: { receipt } } } })), receipt);
    assert.equal(sellerReceiptOf(res({ success: true })), undefined);
    assert.equal(sellerReceiptOf(new Response('{}')), undefined);
    assert.equal(sellerReceiptOf(new Response('{}', { headers: { 'PAYMENT-RESPONSE': '%%%' } })), undefined);
});

// ---- Payout proofs -----------------------------------------------------------------------------

const NAME = '_x402-payto.seller.example';
const NOW = () => Date.parse('2026-12-16T18:00:00Z');
function net(txt: string[], file?: unknown) {
    const calls: string[] = [];
    const f = async (url: string) => {
        calls.push(String(url));
        const u = new URL(url);
        if (u.hostname === 'cloudflare-dns.com') {
            assert.equal(u.searchParams.get('name'), NAME);
            return Response.json({ Status: 0, Answer: txt.map((data) => ({ type: 16, data })) });
        }
        return file === undefined ? new Response('', { status: 404 }) : Response.json(file);
    };
    return { fetch: f, calls };
}
const check = (payTo: string, n: ReturnType<typeof net>) => checkPayToProof({ url: URL_PAID, payTo, network: 'stellar:testnet' }, { fetch: n.fetch, now: NOW });

test('payout proofs for Stellar addresses: verified, mismatch, and absent when nothing is published', async () => {
    const proof = `v=x402payto1; a=${SELLER}; n=stellar`;
    assert.equal((await check(SELLER, net([proof]))).outcome, 'verified');
    assert.equal((await check(ATTACKER, net([proof]))).outcome, 'mismatch');
    assert.equal((await check(ATTACKER, net([]))).outcome, 'absent');
    // Only an EVM proof: it says nothing about a Stellar payTo.
    assert.equal((await check(ATTACKER, net([`v=x402payto1; a=0x${'1'.repeat(40)}`]))).outcome, 'absent');
    const site = { version: 1, domain: 'seller.example', payTo: [{ address: SELLER, network: 'stellar:pubnet' }] };
    assert.deepEqual([(await check(ATTACKER, net([], site))).outcome, (await check(SELLER, net([], site))).source], ['mismatch', 'site']);
    // A signature by a Stellar key is not defined in the draft: reported, never a verdict.
    const signed = await check(SELLER, net([`${proof}; d=2026-12-01; s=0xabc`]));
    assert.deepEqual([signed.outcome, signed.signature], ['verified', 'unverifiable']);
});

test('a relay list signed by a proven 0x wallet makes its Stellar payees `forwarded`, not `mismatch`', async () => {
    const wallet = privateKeyToAccount(generatePrivateKey());
    const signature = await wallet.signMessage({ message: forwardedListMessage('seller.example', '2026-12-01', [ATTACKER]) });
    const file = { version: 1, domain: 'seller.example', payTo: [], forwarded: { addresses: [ATTACKER], issued: '2026-12-01', signer: wallet.address, signature } };
    const txt = [`v=x402payto1; a=${SELLER}; n=stellar`, `v=x402payto1; a=${wallet.address}`];
    assert.equal((await check(ATTACKER, net(txt, file))).outcome, 'forwarded');
    assert.equal((await check(PAYER, net(txt, file))).outcome, 'mismatch');
    assert.match(payToProofMessage('Seller.example', SELLER, '2026-12-01'), /Domain: seller.example\nPay-to: G/);
    assert.equal(normalizeTxtData('"v=x402payto1; a=ab" "c\\"d"'), 'v=x402payto1; a=abc"d');
});

test('withPayToProof: only a mismatch changes the answer, with evidence; the inner DENY stands', async () => {
    const opts = { signal: new AbortController().signal };
    const seen: string[] = [];
    class Engine {
        version = 'v7';
        next: any = { decision: 'ALLOW', contextHash: 'c'.repeat(64), policyVersion: 'v7' };
        async evaluate() { return this.next; }
        async currentVersion() { return this.version; }
        onDecision(r: any) { seen.push(`${this.version} ${r.outcome}`); }
    }
    const engine = new Engine();
    const n = net([`v=x402payto1; a=${SELLER}; n=stellar`]);
    const policy = withPayToProof(engine, { fetch: n.fetch, now: NOW });
    assert.equal(await policy.evaluate(ctx(SELLER), opts), engine.next);

    const deny = await policy.evaluate(ctx(ATTACKER), opts);
    assert.deepEqual([deny.decision, deny.code, deny.policyVersion], ['DENY', 'PAYTO_MISMATCH', 'v7']);
    assert.deepEqual(deny.evidence, { check: 'x402payto1', fetchedAt: '2026-12-16T18:00:00.000Z', host: 'seller.example', source: 'dns' });
    assert.equal(checkReceiptExtensions(x402DecisionRecord({ outcome: 'DENY', context: ctx(ATTACKER), decision: deny })).ok, true);

    assert.equal(await policy.currentVersion(ctx(), opts), 'v7');
    policy.onDecision({ outcome: 'DENY' });
    assert.deepEqual(seen, ['v7 DENY']);

    const before = n.calls.length;
    engine.next = { decision: 'DENY', reason: 'over limit' };
    assert.equal(await policy.evaluate(ctx(ATTACKER), opts), engine.next);
    assert.equal(n.calls.length, before, 'no lookup when the policy already refused');

    engine.next = { decision: 'ALLOW' };
    const offline = withPayToProof(engine, { fetch: async () => { throw new Error('offline'); } });
    assert.equal(await offline.evaluate(ctx(ATTACKER), opts), engine.next, 'DNS down never blocks');
    assert.throws(() => withPayToProof({} as any), /evaluate/);
});
