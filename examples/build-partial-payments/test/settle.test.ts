import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fromStroops, settle, toStroops, type Anchored, type Invoice, type PartPayment, type Transfer } from '../src/settle.js';

// No network and no real keys: the verifier result and the ledger rows are given.
const invoice: Anchored<Invoice> = {
    cid: 'QmInvoice', sha256: 'aa', ok: true, signer: 'SELLER',
    record: { schema: 'example.invoice.v1', invoice: 'F-142', total: '100.00', asset: 'XLM', seller: 'SELLER', buyer: 'BUYER' },
};
const transfer = (txHash: string, amount: string, over: Partial<Transfer> = {}): Transfer =>
    ({ txHash, amount, from: 'BUYER', to: 'SELLER', memoHash: 'aa', ...over });
const receipt = (cid: string, txHash: string, amount: string, remainingAfter: string, over: Partial<PartPayment> = {}): Anchored<PartPayment> => ({
    cid, sha256: cid, ok: true, signer: 'BUYER',
    record: {
        schema: 'example.invoice-payment.v1', invoice: 'F-142', pays: { cid: 'QmInvoice', sha256: 'aa' }, part: 1,
        network: 'stellar:testnet', txHash, amount, asset: 'XLM', from: 'BUYER', to: 'SELLER', remainingAfter, ...over,
    },
});
const two = [receipt('r1', 't1', '40.00', '60.00'), receipt('r2', 't2', '35.00', '25.00')];
const ledger = [transfer('t1', '40.0000000'), transfer('t2', '35.0000000')];

test('two parts leave the rest pending', () => {
    const s = settle(invoice, two, ledger);
    assert.deepEqual([s.paid, s.pending, s.errors], ['75.00', '25.00', []]);
});

test('the third part closes the invoice', () => {
    const s = settle(invoice, [...two, receipt('r3', 't3', '25.00', '0.00')], [...ledger, transfer('t3', '25.0000000')]);
    assert.deepEqual([s.paid, s.pending, s.overpaid, s.errors], ['100.00', '0.00', '0.00', []]);
});

test('a payment with no receipt is still counted and shown', () => {
    const s = settle(invoice, two.slice(0, 1), ledger);
    assert.equal(s.paid, '75.00');
    assert.equal(s.parts[1]?.receipt, null);
});

test('the same payment cannot be counted twice', () => {
    const s = settle(invoice, [...two, receipt('copy', 't1', '40.00', '60.00')], ledger);
    assert.equal(s.paid, '75.00');
    assert.match(s.errors.join(), /repeats a payment/);
});

test('a receipt with no payment on the ledger fails and adds nothing', () => {
    const s = settle(invoice, [...two, receipt('r9', 't9', '25.00', '0.00')], ledger);
    assert.equal(s.pending, '25.00');
    assert.match(s.errors.join(), /does not show/);
});

test('payments for another invoice, payer or payee do not count', () => {
    const s = settle(invoice, [], [transfer('a', '1', { memoHash: 'bb' }), transfer('b', '1', { from: 'OTHER' }), transfer('c', '1', { to: 'OTHER' })]);
    assert.equal(s.paid, '0.00');
});

test('a receipt that lies about the amount or the balance fails', () => {
    assert.match(settle(invoice, [receipt('r1', 't1', '90.00', '60.00')], ledger).errors.join(), /another amount/);
    assert.match(settle(invoice, [receipt('r1', 't1', '40.00', '0.00')], ledger).errors.join(), /the ledger gives 60.00/);
});

test('a receipt signed by someone else fails', () => {
    const r = { ...two[0]!, signer: 'OTHER' };
    assert.match(settle(invoice, [r], ledger).errors.join(), /key of the payer/);
});

test('paying more than the total is shown', () => {
    const s = settle(invoice, [], [transfer('t1', '110')]);
    assert.deepEqual([s.pending, s.overpaid], ['0.00', '10.00']);
});

test('amounts are exact', () => {
    assert.equal(fromStroops(toStroops('0.1') + toStroops('0.2')), '0.30');
    assert.equal(fromStroops(toStroops('0.0000001')), '0.0000001');
});
