// Offline: a real mainnet receipt (public, fetched once from IPFS) checked with no network.
// The receipt is for the same mainnet payment as mainnet-x402-payment.json, so every check
// except the key registration and the Soroban simulation runs here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Networks } from '@stellar/stellar-sdk';
import { receiptCid } from 'nirium';
import { checkEnvelope } from '../src/check-tx.js';
import { checkPayment, checkSignatures, type ReceiptDocument } from '../src/verify-receipt.js';
import { paymentRecord, refusalRecord } from '../src/receipt-record.js';

const CID = 'QmVWPyY7fX3c5VaCNvSKATTyz7pUW888EeyBhAt8xZ8rM1';
const bytes = readFileSync(new URL('./fixtures/mainnet-receipt-QmVWPyY7.json', import.meta.url));
const doc = JSON.parse(bytes.toString('utf8')) as ReceiptDocument;
const payment = JSON.parse(readFileSync(new URL('./fixtures/mainnet-x402-payment.json', import.meta.url), 'utf8')) as {
    tx: string;
    accountContract: string;
    ownerPublicKeyHex: string;
    envelopeXdr: string;
};
const chain = checkEnvelope(payment.envelopeXdr, Networks.PUBLIC, {
    [payment.accountContract]: Uint8Array.from(Buffer.from(payment.ownerPublicKeyHex, 'hex')),
});
const copy = (): ReceiptDocument => JSON.parse(JSON.stringify(doc));
const byName = (checks: { name: string; ok: boolean }[]) => Object.fromEntries(checks.map((c) => [c.name, c.ok]));

test('the fixture bytes give back the CID, and one changed byte does not', () => {
    assert.equal(receiptCid(bytes), CID);
    const changed = Buffer.from(bytes);
    changed[changed.length - 3] ^= 1;
    assert.notEqual(receiptCid(changed), CID);
});

test('record hash, Ed25519 and ML-DSA-65 signatures all verify', () => {
    const { checks } = checkSignatures(doc);
    assert.deepEqual(byName(checks), { 'record hash': true, 'ed25519 signature': true, 'ML-DSA-65 signature': true });
    assert.equal(doc.pq?.alg, 'ml-dsa-65');
});

test('changing the record breaks the hash and both signatures', () => {
    const d = copy();
    (d.record!.payment as { amount: string }).amount = '5.00';
    assert.deepEqual(byName(checkSignatures(d).checks), {
        'record hash': false,
        'ed25519 signature': false,
        'ML-DSA-65 signature': false,
    });
});

test('a changed ML-DSA-65 signature fails on its own, Ed25519 still passes', () => {
    const d = copy();
    const sig = Buffer.from(d.pq!.signature, 'base64');
    sig[100] ^= 1;
    d.pq!.signature = sig.toString('base64');
    const r = byName(checkSignatures(d).checks);
    assert.equal(r['ed25519 signature'], true);
    assert.equal(r['ML-DSA-65 signature'], false);
});

test('the statement written in the document is not trusted', () => {
    const d = copy();
    if (d.agent) d.agent.statement = 'nirium-audit-v1:' + '0'.repeat(64);
    assert.ok(checkSignatures(d).checks.every((c) => c.ok));
});

test('the mainnet payment matches the record and was authorized with ML-DSA-65', () => {
    assert.equal((doc.record!.payment as { tx: string }).tx, payment.tx);
    assert.deepEqual(byName(checkPayment(doc, chain, 'mainnet')), {
        'payment matches the record': true,
        'payment authorized with ML-DSA-65': true,
    });
});

test('a record that claims another amount or payee does not match the transaction', () => {
    for (const change of [{ amount: '0.06' }, { to: 'GAWKJSO3XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX' }]) {
        const d = copy();
        Object.assign(d.record!.payment as object, change);
        assert.equal(byName(checkPayment(d, chain, 'mainnet'))['payment matches the record'], false);
    }
});

test('a record naming another owner key fails the authorization check', () => {
    const d = copy();
    (d.record!.payerAccount as { ownerKeyId: string }).ownerKeyId = 'ff'.repeat(32);
    assert.equal(byName(checkPayment(d, chain, 'mainnet'))['payment authorized with ML-DSA-65'], false);
});

const payer = { address: payment.accountContract, ownerKeyId: 'a468a032ded629996a57422e4243ff72ec15013c0d9805ee1330bab1b3ab126c' };
const limits = { maxAmount: '1000000' };

test('payment record: smallest units plus decimal, and no field the node reads as a G account', () => {
    const r = paymentRecord({
        net: 'testnet', mode: 'direct', madeIn: 'direct.ts', purpose: 'test', tx: 'ab'.repeat(32),
        payer, to: 'GC4Q5TWWXI7IHN6DYCBEKCOWJWCKY4JE2NLKLU5SE3YL44IUUFPKUOPC', asset: 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA',
        amount: '500000', limits, at: '2026-12-09T00:00:00.000Z',
    });
    assert.equal(r.type, 'payment');
    assert.equal(r.network, 'stellar:testnet');
    assert.deepEqual((r.payment as { amount: string; amountDecimal: string }).amountDecimal, '0.05');
    assert.equal((r.payerAccount as { contract: string }).contract, payment.accountContract);
    assert.ok(!JSON.stringify(r).includes('"address"'));
});

test('refusal record: a decision, with what was asked and why it was refused', () => {
    const r = refusalRecord({
        net: 'mainnet', madeIn: 'pay.ts', reason: '500000 is above the limit of 10', payer, limits: { maxAmount: '10' },
        requested: { amount: '500000', asset: 'USDC', payTo: 'GC4Q5TWWXI7IHN6DYCBEKCOWJWCKY4JE2NLKLU5SE3YL44IUUFPKUOPC' },
    });
    assert.equal(r.type, 'decision');
    assert.equal(r.decision, 'refused');
    assert.equal(r.network, 'stellar:pubnet');
    assert.equal((r.requested as { amountDecimal: string }).amountDecimal, '0.05');
    assert.ok(!('payment' in r));
});
