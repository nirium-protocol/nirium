import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkRefund, type Anchored, type Payment, type Refund, type Transfer } from '../src/refund.js';

// No network and no real keys: the verifier result and the ledger rows are given.
const original: Anchored<Payment> = {
    cid: 'QmPay', sha256: 'aa', ok: true, signer: 'BUYER',
    record: { schema: 'example.payment.v1', network: 'stellar:testnet', txHash: 'p1', amount: '10.00', asset: 'XLM', from: 'BUYER', to: 'SELLER' },
};
const refund = (over: Partial<Refund> = {}, anchored: Partial<Anchored<Refund>> = {}): Anchored<Refund> => ({
    cid: 'QmBack', sha256: 'bb', ok: true, signer: 'SELLER',
    record: {
        schema: 'example.refund.v1', refunds: { cid: 'QmPay', sha256: 'aa' }, reason: 'Damaged item', network: 'stellar:testnet',
        txHash: 'r1', amount: '4.00', asset: 'XLM', from: 'SELLER', to: 'BUYER', ...over,
    },
    ...anchored,
});
const received: Transfer[] = [{ txHash: 'p1', from: 'BUYER', to: 'SELLER', amount: '10.0000000', memoHash: null }];
const back = (txHash = 'r1', amount = '4.0000000', memoHash = 'aa'): Transfer => ({ txHash, from: 'SELLER', to: 'BUYER', amount, memoHash });

test('a partial refund leaves the rest', () => {
    const r = checkRefund(original, refund(), received, [back()]);
    assert.deepEqual([r.paid, r.refunded, r.kept, r.errors], ['10.00', '4.00', '6.00', []]);
});

test('money that went back without a record still counts', () => {
    const r = checkRefund(original, refund(), received, [back(), back('r2', '1.0000000')]);
    assert.deepEqual([r.refunded, r.kept, r.errors], ['5.00', '5.00', []]);
});

const fails: [string, Anchored<Refund>, Transfer[], RegExp][] = [
    ['signed by someone else', refund({}, { signer: 'OTHER' }), [back()], /key of whoever was paid/],
    ['pointing at another receipt', refund({ refunds: { cid: 'QmOther', sha256: 'cc' } }), [back()], /another receipt/],
    ['without a reason', refund({ reason: ' ' }), [back()], /no reason/],
    ['with a memo of something else', refund(), [back('r1', '4.0000000', 'ff')], /does not show this refund/],
    ['stating another amount', refund({ amount: '5.00' }), [back()], /another amount/],
    ['returning more than was paid', refund({ amount: '11.00' }), [back('r1', '11.0000000')], /More went back/],
    ['going to a third account', refund({ to: 'OTHER' }), [back()], /way the payment came/],
];
for (const [name, rec, rows, error] of fails) {
    test(`fails when ${name}`, () => assert.match(checkRefund(original, rec, received, rows).errors.join('\n'), error));
}

test('fails when the original payment is not on the ledger', () => {
    assert.match(checkRefund(original, refund(), [], [back()]).errors.join('\n'), /does not show the payment/);
});
