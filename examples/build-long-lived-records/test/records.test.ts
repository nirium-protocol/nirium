import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Keypair } from '@stellar/stellar-sdk';
import { PQ_REGISTRATION_KEY, attestPq, pqKeyId, pqKeygen, verifyPq } from 'nirium';
import type { VerifyCli } from '../src/audit.js';
import { type ReceiptMeta, checkDocument, sha256, signAndAnchorDocument } from '../src/records.js';

const signer = Keypair.random();
const firstPq = pqKeygen(new Uint8Array(32).fill(1));
const secondPq = pqKeygen(new Uint8Array(32).fill(2));
const doc = Buffer.from('Board resolution 2026-12: retain signed archive for 25 years.\n');

const horizonStub = (keys: Uint8Array[]): typeof fetch => async () => new Response(JSON.stringify({
    _embedded: {
        records: keys.map((pk, idx) => ({
            type: 'manage_data', name: PQ_REGISTRATION_KEY,
            value: Buffer.from(pqKeyId(pk), 'hex').toString('base64'),
            transaction_successful: true, source_account: signer.publicKey(),
            transaction_hash: `tx_${idx + 1}`, created_at: `2026-12-20T00:0${idx}:00Z`,
        })),
    },
}), { status: 200 });

const cliStub = (expectedHash: string, pqAttestation: ReturnType<typeof attestPq>): VerifyCli => (_cid, hash) => {
    const hashMatch = hash === expectedHash;
    const pqValid = hashMatch && verifyPq(pqAttestation, hash).ok;
    return {
        ok: hashMatch && pqValid, hashMatch, signatureStatus: 'valid', signerKey: signer.publicKey(),
        pqStatus: pqValid ? 'valid' : 'invalid', pqRegistrationStatus: 'before-anchor', error: null,
    };
};

async function makeFixture() {
    let anchoredBody: Record<string, unknown> | undefined;
    const receipt = await signAndAnchorDocument(doc, signer, firstPq, {
        fetchImpl: horizonStub([firstPq.publicKey]),
        agent: {
            async anchorAuditRecord(opts) {
                anchoredBody = opts as unknown as Record<string, unknown>;
                return { cid: 'QmTestLongLivedReceipt', contentSha256: sha256(doc), anchoredAt: '2026-12-20T00:05:00Z', attestedBy: signer.publicKey(), pqAttested: true };
            },
        },
    });
    return { receipt, anchoredBody, pqAttestation: attestPq(receipt.sha256, firstPq) };
}

test('valid document, both signatures, and first registered key pass', async () => {
    const { receipt, anchoredBody, pqAttestation } = await makeFixture();
    assert.equal(anchoredBody?.tag, 'wave12-long-lived-records');
    const out = await checkDocument(doc, receipt, cliStub(receipt.sha256, pqAttestation), { fetchImpl: horizonStub([firstPq.publicKey]) });
    assert.equal(out.ok, true);
    assert.deepEqual(out.errors, []);
    assert.equal(out.registration.status, 'first');
});

test('changed document fails', async () => {
    const { receipt, pqAttestation } = await makeFixture();
    const out = await checkDocument(Buffer.from('Tampered document\n'), receipt, cliStub(receipt.sha256, pqAttestation), { fetchImpl: horizonStub([firstPq.publicKey]) });
    assert.equal(out.ok, false);
    assert.match(out.errors.join(' '), /Document hash does not match/);
});

test('changed post-quantum signature fails', async () => {
    const { receipt, pqAttestation } = await makeFixture();
    const sigBytes = Buffer.from(pqAttestation.signature, 'base64');
    sigBytes[0] = (sigBytes[0] ?? 0) ^ 0xff;
    const out = await checkDocument(doc, receipt, cliStub(receipt.sha256, { ...pqAttestation, signature: sigBytes.toString('base64') }), { fetchImpl: horizonStub([firstPq.publicKey]) });
    assert.equal(out.ok, false);
    assert.match(out.errors.join(' '), /did not find a valid post-quantum \(ML-DSA-65\) signature/);
});

test('key registered after the account first key fails', async () => {
    const { receipt } = await makeFixture();
    const secondReceipt: ReceiptMeta = { ...receipt, pqPublicKey: Buffer.from(secondPq.publicKey).toString('base64'), pqKeyId: pqKeyId(secondPq.publicKey) };
    const out = await checkDocument(doc, secondReceipt, cliStub(receipt.sha256, attestPq(receipt.sha256, secondPq)), { fetchImpl: horizonStub([firstPq.publicKey, secondPq.publicKey]) });
    assert.equal(out.ok, false);
    assert.equal(out.registration.status, 'not-first');
    assert.match(out.errors.join(' '), /registered after the account's first key/);
});
