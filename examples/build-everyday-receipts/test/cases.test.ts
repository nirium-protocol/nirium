import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Keypair } from '@stellar/stellar-sdk';
import { admit, cases, checkCase, entryMessage, schemaOf, type Anchored, type Case } from '../src/cases.js';

// No network and no real keys: the verifier result is given.
const files = (name: string): Uint8Array => readFileSync(new URL(`../files/${name}`, import.meta.url));
const keysOf = (c: Case) => Object.fromEntries(c.steps.map((s) => [s.role, s.role.toUpperCase()]));
const holder = Keypair.random();
const build = (c: Case): Anchored<Record<string, unknown>>[] => c.steps.map((s, i) => ({
    cid: `Qm${i}`, sha256: `h${i}`, ok: true, signer: s.role.toUpperCase(),
    record: { schema: schemaOf(c, s), ...s.fields, ...s.live?.(() => holder, `h${i - 1}`), ...(i > 0 ? { refers: { cid: `Qm${i - 1}`, sha256: `h${i - 1}` } } : {}) },
}));

for (const c of cases(files)) {
    test(`${c.id} passes as anchored`, () => assert.deepEqual(checkCase(c, build(c), keysOf(c), files), []));
    test(`${c.id} fails when another key signed`, () => {
        const r = build(c);
        r[0]!.signer = 'SOMEONE';
        assert.match(checkCase(c, r, keysOf(c), files).join('\n'), /does not verify with the key/);
    });
}

const one = (id: string) => cases(files).find((c) => c.id === id)!;
const change = (id: string, step: number, field: string, value: unknown) => {
    const c = one(id);
    const r = build(c);
    r[step]!.record[field] = value;
    return checkCase(c, r, keysOf(c), files).join('\n');
};

test('a changed bank account is caught', () => assert.match(change('supplier-account', 0, 'account', '000000000000009999'), /account on the invoice/));
test('another accepted price is caught', () => assert.match(change('accepted-quote', 1, 'total', '15000.00'), /accepted price/));
test('a total that does not add up is caught', () => assert.match(change('change-order', 0, 'after', '30000.00'), /new total/));
test('a swapped photo is caught', () => assert.match(change('rental-handover', 1, 'photoSha256', 'ff'), /not the file that was signed/));
test('a charge above what the difference explains is caught', () => assert.match(change('ride', 2, 'charged', '120.00'), /The charge/));
const ticket = { sha256: 'h0', holderKey: holder.publicKey() };
const signs = (who: Keypair, code: string) => Buffer.from(who.sign(entryMessage('h0', code))).toString('base64');

test('the holder gets in once', () => {
    const used = new Set<string>();
    assert.equal(admit(used, ticket, 'code-1', signs(holder, 'code-1')), null);
    assert.match(admit(used, ticket, 'code-2', signs(holder, 'code-2'))!, /already used/);
});
test('a copy of the ticket does not get in', () => {
    assert.match(admit(new Set(), ticket, 'code-1', signs(Keypair.random(), 'code-1'))!, /does not hold the key/);
});
test('a signature recorded earlier does not get in', () => {
    assert.match(admit(new Set(), ticket, 'code-2', signs(holder, 'code-1'))!, /does not hold the key/);
});
test('an entry signed by another key is caught', () => assert.match(change('event-ticket', 1, 'holderSignature', signs(Keypair.random(), 'x')), /did not prove the key/));

test('a step that points elsewhere is caught', () => assert.match(change('stay-booking', 1, 'refers', { cid: 'QmX', sha256: 'x' }), /step before it/));
