// Receipt extensions v1 in the Action, against the conformance vectors the SDK and the CLI also run.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { checkReceiptExtensions } from '../lib/receipt-extensions.js';
import { verifyAuditDocument } from '../lib/verify.js';

const dir = new URL('../../../vectors/receipts/', import.meta.url);
const vectors = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort()
  .map((f) => JSON.parse(fs.readFileSync(new URL(f, dir), 'utf8')));

// Invalid only against a file this Action is never given.
const NEEDS_OUTSIDE_FILE = ['p06-seller-digest-mismatch', 'p07-seller-other-payer', 'p08-seller-other-transaction', 'p12-response-other-body'];

test('every conformance vector gets its verdict', () => {
  assert.equal(vectors.length, 28);
  for (const v of vectors) {
    const r = verifyAuditDocument(v.doc);
    assert.equal(r.ok, v.expect === 'valid' || NEEDS_OUTSIDE_FILE.includes(v.id), `${v.id}: ${v.description}`);
    if (NEEDS_OUTSIDE_FILE.includes(v.id)) assert.equal(checkReceiptExtensions(v.doc.record, v.inputs).ok, false, v.id);
  }
});

test('a record without ext is not checked', () => {
  const r = verifyAuditDocument(vectors.find((v) => v.id === 'p17-free-form-record').doc);
  assert.deepEqual(r.extensions, { present: false, ok: true, checks: [] });
});
