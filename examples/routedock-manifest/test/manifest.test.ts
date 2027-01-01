import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';

import { fetchManifest, RouteDockClient, signManifest, verifyManifestSignature } from '@routedock/routedock';
import { Keypair } from '@stellar/stellar-sdk';

import { buildManifest, PAID_PATH } from '../src/manifest.ts';
import { createApp } from '../src/server.ts';

const PRICE = '0.02';

function signed() {
    const payee = Keypair.random();
    const manifest = buildManifest({ network: 'stellar:testnet', payee: payee.publicKey(), priceUsdc: PRICE });
    return { payee, manifest: signManifest(manifest, payee.secret()) };
}

async function serve(t: TestContext, facilitatorUrl?: string) {
    const payee = Keypair.random();
    // The facilitator is only contacted when the paid route gets a request.
    const server = createApp({
        payeeSecret: payee.secret(),
        facilitatorApiKey: 'unused-in-tests',
        facilitatorUrl,
    }).listen(0);
    t.after(() => server.close());
    await new Promise<void>((resolve) => server.once('listening', () => resolve()));
    return { payee: payee.publicKey(), url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

const client = (expectedPayee: string) =>
    new RouteDockClient({ wallet: Keypair.random().secret(), network: 'testnet', expectedPayee });

test('the signature verifies against the payee', () => {
    const { payee, manifest } = signed();
    assert.doesNotThrow(() => verifyManifestSignature(manifest, payee.publicKey()));
});

test('another payee, or a changed price, fails', () => {
    const { payee, manifest } = signed();
    assert.throws(() => verifyManifestSignature(manifest, Keypair.random().publicKey()));
    const cheaper = { ...manifest, pricing: { x402: { ...manifest.pricing.x402!, amount: '0.01' } } };
    assert.throws(() => verifyManifestSignature(cheaper, payee.publicKey()));
});

test('the served manifest passes RouteDock\'s own schema and signature checks', async (t) => {
    const { payee, url } = await serve(t);
    const manifest = await fetchManifest(url, undefined, undefined, payee);
    assert.equal(manifest.payee, payee);
    assert.equal(manifest.endpoints.report?.path, PAID_PATH);
});

test('a RouteDock client finds the price of the paid route', async (t) => {
    const { payee, url } = await serve(t);
    const estimate = await client(payee).estimateCost(url + PAID_PATH);
    assert.deepEqual([estimate.mode, estimate.amount, estimate.asset], ['x402', PRICE, 'USDC']);
});

test('a RouteDock client that expects another payee refuses', async (t) => {
    const { url } = await serve(t);
    await assert.rejects(client(Keypair.random().publicKey()).estimateCost(url + PAID_PATH), /payee/i);
});

test('an unpaid request answers 402 with the header RouteDock looks for', async (t) => {
    const facilitator = createServer((_req, res) => {
        res.setHeader('content-type', 'application/json').end(JSON.stringify({
            kinds: [{ x402Version: 2, scheme: 'exact', network: 'stellar:testnet', extra: { areFeesSponsored: true } }],
            extensions: [],
            signers: {},
        }));
    }).listen(0, '127.0.0.1');
    t.after(() => facilitator.close());
    await new Promise<void>((resolve) => facilitator.once('listening', () => resolve()));
    const { url } = await serve(t, `http://127.0.0.1:${(facilitator.address() as AddressInfo).port}`);

    const res = await fetch(url + PAID_PATH);
    assert.equal(res.status, 402);
    assert.ok(res.headers.get('payment-required'));
    assert.equal(res.headers.get('x-payment-requirements'), res.headers.get('payment-required'));
});
