// Offline: no network, no funds. Uses a real mainnet envelope (public data) as the fixture.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { Networks, TransactionBuilder, FeeBumpTransaction, xdr } from '@stellar/stellar-sdk';
import {
    authPayload,
    contractAccountAuths,
    keyId,
    mlDsaAuthorizer,
    ML_DSA_65_SIGNATURE_BYTES,
} from '../src/ml-dsa-auth.js';

const fx = JSON.parse(readFileSync(new URL('./fixtures/mainnet-x402-payment.json', import.meta.url), 'utf8')) as {
    tx: string;
    accountContract: string;
    ownerPublicKeyHex: string;
    envelopeXdr: string;
};
const ownerKey = Uint8Array.from(Buffer.from(fx.ownerPublicKeyHex, 'hex'));

function firstEntry(): xdr.SorobanAuthorizationEntry {
    const parsed = TransactionBuilder.fromXDR(fx.envelopeXdr, Networks.PUBLIC);
    const inner = parsed instanceof FeeBumpTransaction ? parsed.innerTransaction : parsed;
    return (inner.operations[0] as unknown as { auth: xdr.SorobanAuthorizationEntry[] }).auth[0];
}

test('the mainnet payment was authorized by the contract account with ML-DSA-65', () => {
    const auths = contractAccountAuths(fx.envelopeXdr, Networks.PUBLIC);
    assert.equal(auths.length, 1);
    const [a] = auths;
    assert.equal(a.account, fx.accountContract);
    assert.equal(a.credentialsType, 'sorobanCredentialsAddressV2');
    assert.equal(a.signature.length, ML_DSA_65_SIGNATURE_BYTES);
    assert.equal(ml_dsa65.verify(a.signature, a.payload, ownerKey), true);
    assert.equal(keyId(ownerKey), 'a468a032ded629996a57422e4243ff72ec15013c0d9805ee1330bab1b3ab126c');
});

test('one changed byte in the signature does not verify', () => {
    const [a] = contractAccountAuths(fx.envelopeXdr, Networks.PUBLIC);
    const sig = Uint8Array.from(a.signature);
    sig[100] ^= 0x01;
    assert.equal(ml_dsa65.verify(sig, a.payload, ownerKey), false);
});

test('the signature is bound to the network: the testnet payload does not verify', () => {
    const [a] = contractAccountAuths(fx.envelopeXdr, Networks.PUBLIC);
    const testnetPayload = authPayload(firstEntry(), a.validUntilLedgerSeq, Networks.TESTNET);
    assert.equal(ml_dsa65.verify(a.signature, testnetPayload, ownerKey), false);
});

test('another key does not verify the mainnet signature', () => {
    const [a] = contractAccountAuths(fx.envelopeXdr, Networks.PUBLIC);
    const other = ml_dsa65.keygen(randomBytes(32));
    assert.equal(ml_dsa65.verify(a.signature, a.payload, other.publicKey), false);
});

test('mlDsaAuthorizer signs the payload with pure ML-DSA-65 and an empty context', async () => {
    const key = ml_dsa65.keygen(randomBytes(32));
    const validUntil = 70_000_000;
    const signed = await mlDsaAuthorizer(fx.accountContract, key.secretKey)(
        firstEntry(), undefined as never, validUntil, Networks.TESTNET,
    );
    const creds = (signed.credentials as unknown as { addressV2?: { signature: { type: string; bytes: { value: Uint8Array } }; signatureExpirationLedger: number } }).addressV2;
    assert.ok(creds, 'address-bound (CAP-71) credentials are kept');
    assert.equal(creds.signatureExpirationLedger, validUntil);
    assert.equal(creds.signature.type, 'scvBytes');
    const sig = Uint8Array.from(creds.signature.bytes.value);
    assert.equal(sig.length, ML_DSA_65_SIGNATURE_BYTES);
    const payload = authPayload(signed, validUntil, Networks.TESTNET);
    assert.equal(ml_dsa65.verify(sig, payload, key.publicKey), true);
    // The contract verifies with an empty FIPS 204 context; a non-empty one would not pass.
    assert.equal(ml_dsa65.verify(sig, payload, key.publicKey, { context: new TextEncoder().encode('x') }), false);
});
