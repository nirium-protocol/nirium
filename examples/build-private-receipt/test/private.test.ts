import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileSha256, sealToFile } from '../src/private.js';

const nonce = '11'.repeat(32);

test('the bytes of the file give the anchored hash', () => {
    const { text, sha256 } = sealToFile({ discount: '12%' });
    assert.equal(fileSha256(text), sha256);
});

test('one changed character gives another hash', () => {
    const { text, sha256 } = sealToFile({ discount: '12%' }, nonce);
    assert.notEqual(fileSha256(text.replace('12%', '13%')), sha256);
    assert.notEqual(fileSha256(`${text}\n`), sha256);
});

test('the same record sealed twice cannot be matched', () => {
    assert.notEqual(sealToFile({ discount: '12%' }).sha256, sealToFile({ discount: '12%' }).sha256);
});
