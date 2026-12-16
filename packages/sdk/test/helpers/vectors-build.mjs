// Builds the conformance vectors in vectors/receipts (docs/receipt-extensions-v1.md).
//   npm run build && node test/helpers/vectors-build.mjs   writes them
//   test/receipt-extensions.test.ts                        checks every one, and that the files are up to date
//
// The payer key is a TEST key whose seed is public on purpose: sha256("nirium receipt vectors: payer").
// Nothing here was ever paid: the transaction hash is made up. Seller receipts carry placeholder
// signatures: the vectors test the digest and the fields Nirium binds, never the seller's signature.

import { writeFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { Keypair } = require('@stellar/stellar-sdk');
const { canonicalJson, x402DecisionRecord, x402PaymentRecord, RECEIPT_EXTENSIONS } = require('../../dist/index.js');

const sha = (s) => createHash('sha256').update(s).digest('hex');
const keypair = (name) => Keypair.fromRawEd25519Seed(createHash('sha256').update(`nirium receipt vectors: ${name}`).digest());
const PAYER = keypair('payer').publicKey();
const OTHER = keypair('other').publicKey();
const PAYTO = keypair('payto').publicKey();
const NETWORK = 'stellar:testnet';
const USDC = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';
const RESOURCE = 'https://seller.example/v1/report';
const TX = '5e'.repeat(32);
const BODY = '{"report":"daily","items":3}';
const purpose = { ref: 'order-42' };
const clone = (o) => JSON.parse(JSON.stringify(o));
const b64url = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');

// What policy.onDecision receives, with only the fields the builders read.
const context = {
    contextVersion: 1, url: RESOURCE, method: 'GET', contextHash: 'a'.repeat(64), signer: PAYER,
    requirements: { scheme: 'exact', network: NETWORK, asset: USDC, payTo: PAYTO, amount: '100000', maxTimeoutSeconds: 60 },
    authorization: { contractId: USDC, functionName: 'transfer', from: PAYER, to: PAYTO, amount: '100000', nonce: '6241874893041874211', payloadHash: 'b'.repeat(64) },
};

function sign(record, signer = 'payer') {
    const content_sha256 = sha(JSON.stringify(record));
    const statement = `nirium-audit-v1:${content_sha256}`;
    const signature = Buffer.from(keypair(signer).sign(Buffer.from(statement))).toString('base64');
    return { version: '1.1.0', node: 'audit-external', content_sha256, record, agent: { key: PAYER, alg: 'ed25519', statement, signature }, network: NETWORK };
}
/** Changes a record and puts it back in canonical order, so only the intended check fails. */
const edit = (record, f) => { const r = clone(record); f(r); return JSON.parse(canonicalJson(r)); };

const sellerPayload = { version: 1, network: NETWORK, resourceUrl: RESOURCE, payer: PAYER, issuedAt: 1765843200, transaction: TX };
const JWS = (payload) => ({ format: 'jws', signature: `${b64url({ alg: 'EdDSA', kid: 'did:web:seller.example#key-1' })}.${b64url(payload)}.${'A'.repeat(86)}` });
const SELLER_JWS = JWS(sellerPayload);
const SELLER_EIP712 = { format: 'eip712', payload: sellerPayload, signature: `0x${'11'.repeat(65)}` };
const sellerRef = (r) => ({ format: r.format, sha256: sha(canonicalJson(r)) });

export function buildVectors() {
    const v = [];
    const put = (kind) => (id, expect, description, doc, inputs) => v.push({ id, kind, expect, description, ...(inputs ? { inputs } : {}), doc });
    const pay = put('payment');
    const dec = put('decision');

    const plain = x402PaymentRecord({ context, tx: TX, purpose });
    pay('p01-payment', 'valid', 'One settled payment with its attempt id, sha256(canonical(amount, asset, from, network, nonce, resource, to)).', sign(plain));
    pay('p02-attempt-wrong', 'invalid', 'payment.attempt is not the attempt of this payment (re-signed, so only that check fails).', sign(edit(plain, (r) => { r.payment.attempt = '0'.repeat(64); })));
    pay('p03-attempt-without-resource', 'invalid', 'A payment that does not name its paid URL has no attempt.', sign(edit(plain, (r) => { delete r.payment.resource; })));
    pay('p04-seller-jws', 'valid', "seller binds the seller's JWS receipt; the payload is the decoded middle part.",
        sign(x402PaymentRecord({ context, tx: TX, purpose, sellerReceipt: SELLER_JWS })), { sellerReceipt: SELLER_JWS });
    pay('p05-seller-eip712', 'valid', "seller binds the seller's eip712 receipt.",
        sign(x402PaymentRecord({ context, tx: TX, purpose, sellerReceipt: SELLER_EIP712 })), { sellerReceipt: SELLER_EIP712 });
    pay('p06-seller-digest-mismatch', 'invalid', 'The seller receipt given is not the one whose digest was signed.',
        sign(x402PaymentRecord({ context, tx: TX, purpose, sellerReceipt: SELLER_JWS })), { sellerReceipt: JWS({ ...sellerPayload, issuedAt: sellerPayload.issuedAt + 1 }) });
    const otherPayer = JWS({ ...sellerPayload, payer: OTHER });
    pay('p07-seller-other-payer', 'invalid', "The digest matches, but the seller's receipt names another payer.",
        sign(edit(plain, (r) => { r.seller = sellerRef(otherPayer); })), { sellerReceipt: otherPayer });
    const otherTx = JWS({ ...sellerPayload, transaction: '5f'.repeat(32) });
    pay('p08-seller-other-transaction', 'invalid', "The digest matches, but the seller's receipt names another transaction.",
        sign(edit(plain, (r) => { r.seller = sellerRef(otherTx); })), { sellerReceipt: otherTx });
    pay('p09-seller-not-given', 'valid', "Without the seller's receipt, seller is reported as present and not checked.",
        sign(x402PaymentRecord({ context, tx: TX, purpose, sellerReceipt: SELLER_JWS })));
    pay('p10-seller-bad-format', 'invalid', 'seller.format must be jws or eip712.', sign(edit(plain, (r) => { r.seller = { format: 'pdf', sha256: 'c'.repeat(64) }; })));
    pay('p11-response', 'valid', 'response.sha256 is the sha256 of the body bytes (UTF-8 text here).',
        sign(x402PaymentRecord({ context, tx: TX, purpose, responseBody: BODY })), { responseBody: BODY });
    pay('p12-response-other-body', 'invalid', 'The body given is not the one whose hash was signed.',
        sign(x402PaymentRecord({ context, tx: TX, purpose, responseBody: BODY })), { responseBody: `${BODY} ` });
    pay('p13-response-extra-field', 'invalid', 'response carries only sha256.', sign(edit(plain, (r) => { r.response = { sha256: sha(BODY), size: BODY.length }; })));
    const changed = sign(plain); changed.record = edit(plain, (r) => { r.purpose.ref = 'order-43'; });
    pay('p14-record-changed-after-signing', 'invalid', 'The record changed after signing: content_sha256 no longer matches.', changed);
    pay('p15-signed-by-another-key', 'invalid', "Signed by a key that is not agent.key.", sign(plain, 'other'));
    const { ext, ...rest } = clone(plain);
    pay('p16-not-canonical', 'invalid', 'Keys out of canonical order: JSON.stringify and RFC 8785 would give two hashes for one record.', sign({ ...rest, ext }));
    pay('p17-free-form-record', 'valid', 'A record without `ext` is free-form: its own `seller` and `response` fields mean what its author says, and are not checked.',
        sign({ seller: 'Acme', response: 200, payment: { attempt: 2 } }));

    const decide = (decision, outcome = decision.decision) => x402DecisionRecord({ outcome, context, decision: { policyVersion: 'rules-v1', ...decision } }, { purpose });
    const evidence = { check: 'x402payto1', fetchedAt: '2026-12-16T18:00:00.000Z', host: 'seller.example', source: 'dns' };
    const deny = decide({ decision: 'DENY', code: 'AMOUNT_OVER_LIMIT', reason: 'amount 100000 above limit 50000' });
    const mismatch = decide({ decision: 'DENY', code: 'PAYTO_MISMATCH', evidence });
    dec('d01-deny-amount', 'valid', 'DENY with code AMOUNT_OVER_LIMIT and the attempt id.', sign(deny));
    dec('d02-wait-approval', 'valid', 'WAIT with code NEEDS_APPROVAL.', sign(decide({ decision: 'WAIT', code: 'NEEDS_APPROVAL' })));
    dec('d03-deny-payto-mismatch', 'valid', 'DENY PAYTO_MISMATCH with what was read, where and when.', sign(mismatch));
    dec('d04-signed-joins-payment', 'valid', 'A SIGNED decision whose intent.attempt equals payment.attempt of p01: the two records join.', sign(decide({ decision: 'ALLOW' }, 'SIGNED')));
    dec('d05-code-wrong-outcome', 'invalid', 'NEEDS_APPROVAL goes only with WAIT.', sign(edit(deny, (r) => { r.decision.code = 'NEEDS_APPROVAL'; })));
    dec('d06-unknown-code', 'invalid', 'decision.code outside the closed list.', sign(edit(deny, (r) => { r.decision.code = 'TOO_EXPENSIVE'; })));
    dec('d07-mismatch-without-evidence', 'invalid', 'PAYTO_MISMATCH needs decision.evidence.', sign(edit(mismatch, (r) => { delete r.decision.evidence; })));
    dec('d08-evidence-other-code', 'invalid', 'decision.evidence goes only with PAYTO_MISMATCH.', sign(edit(mismatch, (r) => { r.decision.code = 'PAYTO_NOT_ALLOWED'; })));
    dec('d09-evidence-bad-source', 'invalid', 'evidence.source is dns or site.', sign(edit(mismatch, (r) => { r.decision.evidence.source = 'cache'; })));
    dec('d10-attempt-wrong', 'invalid', 'intent.attempt is not the attempt of this intent.', sign(edit(deny, (r) => { r.intent.attempt = '0'.repeat(64); })));
    dec('d11-no-code', 'valid', 'A DENY without a code: the code is optional.', sign(decide({ decision: 'DENY', reason: 'not today' })));
    if (ext !== RECEIPT_EXTENSIONS) throw new Error('unexpected ext');
    return v;
}

export const VECTORS_DIR = new URL('../../../../vectors/receipts/', import.meta.url);

if (import.meta.url === `file://${process.argv[1]}`) {
    const vectors = buildVectors();
    mkdirSync(VECTORS_DIR, { recursive: true });
    for (const f of readdirSync(VECTORS_DIR)) if (f.endsWith('.json')) rmSync(new URL(f, VECTORS_DIR));
    for (const vec of vectors) writeFileSync(new URL(`${vec.id}.json`, VECTORS_DIR), `${JSON.stringify(vec, null, 2)}\n`);
    console.log(`wrote ${vectors.length} vectors to ${VECTORS_DIR.pathname}`);
}
