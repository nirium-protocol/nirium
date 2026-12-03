import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Keypair } from '@stellar/stellar-sdk';
import { buildChargeRecord, shouldAnchor, signRecord, sha256Hex, RECORD_KIND } from '../src/receipt.js';
import type { SettleRequest, SettleResponse } from '../src/receipt.js';

const C = 'ab'.repeat(32);
const req = (): SettleRequest => ({
  x402Version: 2,
  paymentPayload: {
    resource: { url: 'https://seller.example/api/answer' },
    payload: { payer: 'GPAYER', commitment: C },
  },
  paymentRequirements: { scheme: 'batch-settlement', network: 'stellar:testnet', amount: '50000', asset: 'CUSDC', payTo: 'CLEDGER' },
});
const res = (over: Partial<SettleResponse> = {}): SettleResponse => ({
  success: true,
  transaction: C,
  extensions: { prepaidLedger: { chargeId: 'ch_1', contractChargeId: '7', state: 'admitted' } },
  ...over,
});
const served = { method: 'GET', path: '/api/answer', bodySha256: sha256Hex('') };

test('the record carries the resource and the request inside, next to the charge ids', () => {
  const r = buildChargeRecord(req(), res(), served, '2026-11-29T00:00:00.000Z');
  assert.equal(r.kind, RECORD_KIND);
  assert.equal(r.resource, 'https://seller.example/api/answer');
  assert.equal(r.resourceAssertedBy, 'seller');
  assert.deepEqual(r.request, served);
  assert.equal(r.commitment, C);
  assert.equal(r.chargeId, 'ch_1');
  assert.equal(r.contractChargeId, '7');
  assert.equal(r.amount, '50000');
});

test('only the first successful settle gets a receipt', () => {
  assert.equal(shouldAnchor(res()), true);
  assert.equal(shouldAnchor(res({ success: false })), false);
  assert.equal(
    shouldAnchor(res({ extensions: { prepaidLedger: { chargeId: 'ch_1', replayed: true } } })),
    false,
  );
});

test('a receipt that could not say what the charge was for is refused', () => {
  const noResource = req();
  delete noResource.paymentPayload.resource;
  assert.throws(() => buildChargeRecord(noResource, res(), served, 't'), /resource\.url/);
  assert.throws(() => buildChargeRecord(req(), res({ extensions: {} }), served, 't'), /chargeId/);
  assert.throws(() => buildChargeRecord(req(), res({ transaction: 'cd'.repeat(32) }), served, 't'), /another commitment/);
  assert.throws(() => buildChargeRecord(req(), res(), { method: '', path: '' }, 't'), /method and path/);
});

test('the seller signs nirium-audit-v1:<sha256 of the exact record>', () => {
  const kp = Keypair.random();
  const record = buildChargeRecord(req(), res(), served, 't');
  const { contentSha256, agent } = signRecord(record, kp);
  assert.equal(contentSha256, sha256Hex(JSON.stringify(record)));
  assert.equal(agent.key, kp.publicKey());
  assert.ok(kp.verify(Buffer.from(`nirium-audit-v1:${contentSha256}`), Buffer.from(agent.signature, 'base64')));
});

test('changing the resource after signing breaks the signature', () => {
  const kp = Keypair.random();
  const record = buildChargeRecord(req(), res(), served, 't');
  const { agent } = signRecord(record, kp);
  const tampered = { ...record, resource: 'https://seller.example/api/other' };
  const sha = sha256Hex(JSON.stringify(tampered));
  assert.equal(kp.verify(Buffer.from(`nirium-audit-v1:${sha}`), Buffer.from(agent.signature, 'base64')), false);
});
