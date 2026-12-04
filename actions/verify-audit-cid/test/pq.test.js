// Post-quantum signature (pq, ML-DSA-65) and the first-key rule in the Action.
// testnet-QmPW2nfY.json is a copy of the real testnet anchor
// QmPW2nfYSztABDoLuc1fgCgURtfCNUuKmdnN2DDjqUV7p6 (4 Dec 2026, Nirium self-test), whose
// signer registered its pq key in tx e773af42...22d6 two seconds before the anchor.
// The other fixtures are that document changed by hand (same files as nirium-cli's tests).
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { computeCidV0, fetchAndVerifyCid, verifyAuditDocument } from '../lib/verify.js';

const dir = new URL('./fixtures/pq/', import.meta.url);
const bytesOf = (name) => fs.readFileSync(new URL(`${name}.json`, dir));
const docOf = (name) => JSON.parse(bytesOf(name).toString('utf8'));
const REAL = docOf('testnet-QmPW2nfY');
const ACCOUNT = REAL.agent.key;
const KEY_HASH = crypto.createHash('sha256').update(Buffer.from(REAL.pq.key, 'base64')).digest('base64');
const REG_TX = 'e773af42a90f14252cdc1bc2b8b9e04a4c84e4fafcd5185555777c98551222d6';
const OTHER_HASH = Buffer.alloc(32, 9).toString('base64');
const OTHER_TX = 'aa'.repeat(32);
const HORIZON = 'https://horizon.test';

const registration = (createdAt, extra = {}) => ({
  type: 'manage_data', name: 'nirium-pq-v1', value: KEY_HASH, transaction_successful: true,
  source_account: ACCOUNT, transaction_hash: REG_TX, created_at: createdAt, ...extra,
});
const HORIZON_RECORDS = {
  before: [registration('2026-12-04T18:06:22Z')],
  after: [registration('2026-12-05T00:00:00Z')],
  none: [{ type: 'payment' }],
  'other-first': [registration('2026-12-01T00:00:00Z', { value: OTHER_HASH, transaction_hash: OTHER_TX }), registration('2026-12-04T18:06:22Z')],
  'noise-first': [
    registration('2026-12-01T00:00:00Z', { value: OTHER_HASH, transaction_successful: false }),
    registration('2026-12-01T00:00:00Z', { value: OTHER_HASH, source_account: 'GOTHER' }),
    registration('2026-12-02T00:00:00Z', { value: '' }),
    registration('2026-12-04T18:06:22Z'),
    registration('2026-12-05T00:00:00Z', { value: OTHER_HASH, transaction_hash: OTHER_TX }),
  ],
};

// One fetch for both the gateway and Horizon, like the Action uses.
function stub(fixture, mode) {
  const bytes = bytesOf(fixture);
  const calls = { horizon: 0 };
  const fetchFn = async (url) => {
    if (url.includes('/ipfs/')) return new Response(bytes, { status: 200 });
    calls.horizon += 1;
    assert.ok(url.startsWith(`${HORIZON}/accounts/${ACCOUNT}/operations?order=asc&limit=200`), url);
    if (mode === 'down') return new Response('', { status: 503 });
    if (mode === 'long') {
      const records = Array.from({ length: 200 }, () => ({ type: 'payment' }));
      return Response.json({ _embedded: { records }, _links: { next: { href: url } } });
    }
    return Response.json({ _embedded: { records: HORIZON_RECORDS[mode] }, _links: { next: { href: 'unused' } } });
  };
  return { cid: computeCidV0(bytes), fetchFn, calls };
}
const run = (fixture, mode, extra = {}) => {
  const s = stub(fixture, mode);
  return fetchAndVerifyCid(s.cid, { gateway: 'https://gw.example/ipfs/', fetchFn: s.fetchFn, horizonUrl: HORIZON, ...extra })
    .then((r) => ({ ...r, horizonCalls: s.calls.horizon }));
};

test('offline: the real receipt has a valid pq next to a valid agent', () => {
  const r = verifyAuditDocument(REAL);
  assert.equal(r.ok, true);
  assert.equal(r.signatureStatus, 'valid');
  assert.equal(r.pqStatus, 'valid');
});

test('offline: one flipped bit in pq fails the whole document', () => {
  const r = verifyAuditDocument(docOf('pq-signature-flipped'));
  assert.equal(r.signatureStatus, 'valid');
  assert.equal(r.pqStatus, 'invalid');
  assert.equal(r.ok, false);
});

test('offline: pq with the agent signature removed is invalid, even with require-signature false', () => {
  const r = verifyAuditDocument(docOf('pq-without-agent'), undefined, { requireSignature: false });
  assert.equal(r.pqStatus, 'invalid');
  assert.equal(r.ok, false);
});

test('offline: a document without pq is reported as before', () => {
  const r = verifyAuditDocument(docOf('pq-removed'));
  assert.equal(r.pqStatus, 'absent');
  assert.equal(r.ok, true);
});

test('the statement written in pq is ignored (the verifier rebuilds it); another alg fails', () => {
  const doc = structuredClone(REAL);
  doc.pq.statement = 'nirium-audit-v1:' + '0'.repeat(64);
  assert.equal(verifyAuditDocument(doc).pqStatus, 'valid', 'the declared statement is ignored');
  doc.pq.alg = 'ml-dsa-44';
  assert.equal(verifyAuditDocument(doc).pqStatus, 'invalid');
});

test('fetch: key registered before the anchor, the account first', async () => {
  const r = await run('testnet-QmPW2nfY', 'before', { requirePq: true });
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.pqRegistration, { status: 'before-anchor', horizon: HORIZON, txHash: REG_TX, registeredAt: '2026-12-04T18:06:22Z' });
});

test('fetch: another key registered first does not count; require-pq fails', async () => {
  let r = await run('testnet-QmPW2nfY', 'other-first');
  assert.equal(r.ok, true, 'still passes on ed25519 without require-pq');
  assert.deepEqual(r.pqRegistration, { status: 'not-first', horizon: HORIZON, txHash: OTHER_TX, registeredAt: '2026-12-01T00:00:00Z' });
  r = await run('testnet-QmPW2nfY', 'other-first', { requirePq: true });
  assert.equal(r.ok, false);
  assert.match(r.error, /not the first one the signer's account registered/);
});

test('fetch: failed, foreign and deleted entries first, another key after: ours still counts', async () => {
  const r = await run('testnet-QmPW2nfY', 'noise-first', { requirePq: true });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.pqRegistration.status, 'before-anchor');
});

test('fetch: after the anchor, never, Horizon down, history too long', async () => {
  assert.equal((await run('testnet-QmPW2nfY', 'after')).pqRegistration.status, 'after-anchor');
  assert.equal((await run('testnet-QmPW2nfY', 'none')).pqRegistration.status, 'not-found');
  const down = await run('testnet-QmPW2nfY', 'down');
  assert.equal(down.ok, true);
  assert.deepEqual(down.pqRegistration, { status: 'unknown', horizon: HORIZON, error: 'Horizon answered 503' });
  const long = await run('testnet-QmPW2nfY', 'long');
  assert.equal(long.pqRegistration.status, 'unknown');
  assert.match(long.pqRegistration.error, /longer than 5000 operations/);
  for (const mode of ['after', 'none', 'down', 'long']) {
    assert.equal((await run('testnet-QmPW2nfY', mode, { requirePq: true })).ok, false, mode);
  }
});

test('fetch: no Horizon lookup when pq is absent or invalid; require-pq fails without pq', async () => {
  const removed = await run('pq-removed', 'before');
  assert.equal(removed.horizonCalls, 0);
  assert.equal(removed.pqRegistration, undefined);
  const flipped = await run('pq-signature-flipped', 'before');
  assert.equal(flipped.horizonCalls, 0);
  assert.equal(flipped.ok, false);
  const required = await run('pq-removed', 'before', { requirePq: true });
  assert.equal(required.ok, false);
  assert.match(required.error, /No post-quantum signature/);
});

test('fetch: Horizon defaults to the document network', async () => {
  const bytes = bytesOf('testnet-QmPW2nfY');
  const seen = [];
  const fetchFn = async (url) => {
    if (url.includes('/ipfs/')) return new Response(bytes, { status: 200 });
    seen.push(url);
    return Response.json({ _embedded: { records: HORIZON_RECORDS.before }, _links: {} });
  };
  await fetchAndVerifyCid(computeCidV0(bytes), { gateway: 'https://gw.example/ipfs/', fetchFn });
  assert.ok(seen[0].startsWith('https://horizon-testnet.stellar.org/accounts/'), seen[0]);
});
