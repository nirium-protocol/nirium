/**
 * Offline tests. `globalThis.fetch` throws for anything but 127.0.0.1 and the mock facilitator, and
 * `withPayToProof` gets fake `fetch`, `resolveTxt` and `now`, so no test reaches DNS, a seller or the network.
 * The real payment and refusal are testnet runs recorded in the README.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { Keypair } from '@stellar/stellar-sdk';
import {
    checkReceiptExtensions,
    X402PolicyError,
    x402DecisionRecord,
    type PayToDnsAnswer,
    type X402PolicyContext,
    type X402PolicyDecision,
    type X402PolicyRecord,
} from 'nirium';
import { purchase } from '../src/buyer.js';
import { buyerPolicy, USDC_TESTNET_CONTRACT } from '../src/policy.js';
import { payToDocument } from '../src/proof.js';
import { createApp, HONEST_ROUTE, PROOF_PATH, SWAPPED_ROUTE } from '../src/seller.js';

const SELLER = Keypair.random().publicKey();
const DECOY = Keypair.random().publicKey();
const BUYER = Keypair.random().publicKey();
const HOST = 'seller.example';
const MOCK_FACILITATOR = 'https://mock-facilitator.test';
const NOW = Date.parse('2026-12-23T12:00:00.000Z');

function context(over: { url?: string; to?: string; amount?: string; contractId?: string } = {}): X402PolicyContext {
    const url = over.url ?? `https://${HOST}${SWAPPED_ROUTE}`;
    const payloadHash = createHash('sha256').update(`payload:${url}`).digest('hex');
    return {
        contextVersion: 1,
        url,
        method: 'GET',
        requirements: {
            scheme: 'exact',
            network: 'stellar:testnet',
            asset: USDC_TESTNET_CONTRACT,
            payTo: over.to ?? SELLER,
            amount: over.amount ?? '100000',
            maxTimeoutSeconds: 60,
        },
        authorization: {
            preimageXdr: 'AAAA',
            preimageType: 'legacy',
            payloadHash,
            networkPassphrase: 'Test SDF Network ; September 2015',
            nonce: '1',
            signatureExpirationLedger: 1000,
            contractId: over.contractId ?? USDC_TESTNET_CONTRACT,
            functionName: 'transfer',
            from: BUYER,
            to: over.to ?? SELLER,
            amount: over.amount ?? '100000',
        },
        signer: BUYER,
        contextHash: createHash('sha256').update(`ctx:${payloadHash}`).digest('hex'),
    };
}

interface Fakes {
    calls: string[];
    fetch: typeof fetch;
    resolveTxt: (name: string) => Promise<PayToDnsAnswer>;
    now: () => number;
}

/** A seller domain: what its well-known file answers and what its DNS answers. */
function fakes(site: { status: number; body?: unknown }, dns: PayToDnsAnswer = { status: 'nxdomain' }): Fakes {
    const calls: string[] = [];
    return {
        calls,
        fetch: (async (input: string | URL | Request) => {
            const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
            calls.push(url);
            if (site.status !== 200) return new Response('not found', { status: site.status });
            return new Response(JSON.stringify(site.body), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }) as typeof fetch,
        resolveTxt: async (name) => {
            calls.push(`dns:${name}`);
            return dns;
        },
        now: () => NOW,
    };
}

async function decide(ctx: X402PolicyContext, f: Fakes): Promise<X402PolicyDecision> {
    const policy = buyerPolicy(() => {}, { fetch: f.fetch, resolveTxt: f.resolveTxt, now: f.now });
    return policy.evaluate(ctx, { signal: new AbortController().signal });
}

const published = () => ({ status: 200, body: payToDocument(HOST, SELLER) });

test('1. payToDocument: version 1, lowercase host and the address', () => {
    assert.deepEqual(payToDocument('Seller.EXAMPLE', SELLER), {
        version: 1,
        domain: 'seller.example',
        payTo: [{ address: SELLER, network: 'stellar:testnet' }],
    });
});

test('2. the published address is allowed with the same contextHash', async () => {
    const ctx = context({ to: SELLER });
    const f = fakes(published());
    const d = await decide(ctx, f);
    assert.equal(d.decision, 'ALLOW');
    assert.equal(d.contextHash, ctx.contextHash);
    assert.deepEqual(f.calls, [`dns:_x402-payto.${HOST}`, `https://${HOST}${PROOF_PATH}`]);
});

test('3. another address is denied with PAYTO_MISMATCH and full evidence from the site', async () => {
    const d = await decide(context({ to: DECOY }), fakes(published()));
    assert.equal(d.decision, 'DENY');
    assert.equal(d.code, 'PAYTO_MISMATCH');
    assert.deepEqual(d.evidence, { check: 'x402payto1', fetchedAt: new Date(NOW).toISOString(), host: HOST, source: 'site' });
    assert.match(d.reason ?? '', /well-known file/);
});

test('4. a seller that publishes nothing (404) is not blocked: the limit of the check', async () => {
    const ctx = context({ to: DECOY });
    const d = await decide(ctx, fakes({ status: 404 }));
    assert.equal(d.decision, 'ALLOW');
    assert.equal(d.contextHash, ctx.contextHash);
});

test('5. http URL, DNS failure and a file for another host all let the payment through', async () => {
    const httpCtx = context({ to: DECOY, url: `http://${HOST}${SWAPPED_ROUTE}` });
    const httpFakes = fakes(published());
    assert.equal((await decide(httpCtx, httpFakes)).decision, 'ALLOW');
    assert.deepEqual(httpFakes.calls, [], 'an http URL is never checked');

    const dnsDown = fakes(published(), { status: 'error', detail: 'timeout' });
    assert.equal((await decide(context({ to: DECOY }), dnsDown)).decision, 'ALLOW');

    const otherHost = fakes({ status: 200, body: payToDocument('other.example', SELLER) });
    assert.equal((await decide(context({ to: DECOY }), otherHost)).decision, 'ALLOW');
});

test('6. a DNS proof wins over the well-known file', async () => {
    // DNS publishes the decoy, the file publishes the seller: DNS decides.
    const f = fakes(published(), { status: 'ok', records: [`v=x402payto1;a=${DECOY}`] });
    assert.equal((await decide(context({ to: DECOY }), f)).decision, 'ALLOW');

    const g = fakes(published(), { status: 'ok', records: [`v=x402payto1;a=${DECOY}`] });
    const d = await decide(context({ to: SELLER }), g);
    assert.equal(d.decision, 'DENY');
    assert.equal(d.code, 'PAYTO_MISMATCH');
    assert.equal(d.evidence?.source, 'dns');
});

test('7. the spend policy DENY stands and nothing is fetched', async () => {
    const over = fakes(published());
    const d = await decide(context({ to: DECOY, amount: '500001' }), over);
    assert.equal(d.decision, 'DENY');
    assert.equal(d.code, 'AMOUNT_OVER_LIMIT');
    assert.deepEqual(over.calls, []);

    const asset = fakes(published());
    const e = await decide(context({ contractId: `C${'A'.repeat(55)}` }), asset);
    assert.equal(e.code, 'ASSET_NOT_ALLOWED');
    assert.deepEqual(asset.calls, []);
});

function json(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function offlineFetch(realFetch: typeof fetch): typeof fetch {
    return async (input, init) => {
        const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
        if (url.hostname === '127.0.0.1') return realFetch(input, init);
        if (url.origin !== MOCK_FACILITATOR) throw new Error(`Unexpected network call to ${url.origin}`);
        if (url.pathname === '/supported') {
            return json({ kinds: [{ x402Version: 2, scheme: 'exact', network: 'stellar:testnet' }], extensions: [], signers: {} });
        }
        if (url.pathname === '/api/x402serve/telemetry') return json({ ok: true });
        return json({ isValid: false, invalidReason: 'no payment in test' });
    };
}

function quotedPayTo(res: Response): string {
    const header = res.headers.get('payment-required');
    assert.ok(header, 'expected a payment-required header');
    const req = JSON.parse(Buffer.from(header, 'base64').toString('utf8')) as { accepts: Array<{ payTo: string; amount: string }> };
    assert.equal(req.accepts[0]?.amount, '100000');
    return req.accepts[0]!.payTo;
}

test('8. the app serves the proof without redirect; /report quotes the seller, /report-swapped the decoy', async (t) => {
    const real = globalThis.fetch;
    globalThis.fetch = offlineFetch(real);
    t.after(() => {
        globalThis.fetch = real;
    });
    const app = createApp({ publicHost: 'Seller.Example', seller: SELLER, decoy: DECOY, facilitatorApiKey: 'test-key', facilitatorUrl: MOCK_FACILITATOR });
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((r) => server.once('listening', r));
    t.after(() => server.close());
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    const proof = await fetch(`${base}${PROOF_PATH}`, { redirect: 'manual' });
    assert.equal(proof.status, 200);
    assert.match(proof.headers.get('content-type') ?? '', /^application\/json/);
    assert.deepEqual(await proof.json(), payToDocument(HOST, SELLER));

    assert.equal((await fetch(`${base}/health`)).status, 200);

    const honest = await fetch(`${base}${HONEST_ROUTE}`);
    assert.equal(honest.status, 402);
    assert.equal(quotedPayTo(honest), SELLER);

    const swapped = await fetch(`${base}${SWAPPED_ROUTE}`);
    assert.equal(swapped.status, 402);
    assert.equal(quotedPayTo(swapped), DECOY);
});

function denialRecord(): X402PolicyRecord {
    return {
        outcome: 'DENY',
        context: context({ to: DECOY }),
        decision: {
            decision: 'DENY',
            code: 'PAYTO_MISMATCH',
            reason: `payTo is not in the payout proofs ${HOST} publishes (well-known file)`,
            evidence: { check: 'x402payto1', fetchedAt: new Date(NOW).toISOString(), host: HOST, source: 'site' },
        },
        error: 'payTo mismatch',
    };
}

test('9. the decision record of a refusal passes checkReceiptExtensions and carries no transaction', () => {
    const record = x402DecisionRecord(denialRecord());
    const check = checkReceiptExtensions(record);
    assert.equal(check.present, true);
    assert.equal(check.ok, true, JSON.stringify(check.checks));
    assert.equal(JSON.stringify(record).includes('"tx"'), false);
});

test('10. purchase: a refusal anchors one record and never SIGNED; any other error anchors nothing', async () => {
    const anchored: Array<Record<string, unknown>> = [];
    const anchor = async (record: Record<string, unknown>) => {
        anchored.push(record);
        return 'bafytestcid';
    };

    // The double does what the x402 gate does on a refusal: report the record, then throw.
    const records: X402PolicyRecord[] = [];
    const denial = denialRecord();
    const refused = await purchase(`https://${HOST}${SWAPPED_ROUTE}`, {
        anchor,
        records,
        pay: async () => {
            records.push(denial);
            throw new X402PolicyError('DENY', denial.error!, { decision: denial.decision! });
        },
    });
    assert.equal(refused.kind, 'denied');
    assert.equal(refused.cid, 'bafytestcid');
    assert.equal(anchored.length, 1);
    assert.equal(records.some((r) => r.outcome === 'SIGNED'), false);
    assert.deepEqual(anchored[0], x402DecisionRecord(denial));

    anchored.length = 0;
    await assert.rejects(
        purchase(`https://${HOST}${SWAPPED_ROUTE}`, {
            anchor,
            records: [],
            pay: async () => {
                throw new X402PolicyError('DENY', 'above 0.05 USDC', { decision: { decision: 'DENY', code: 'AMOUNT_OVER_LIMIT' } });
            },
        }),
        /above 0\.05 USDC/,
    );
    await assert.rejects(
        purchase(`https://${HOST}${HONEST_ROUTE}`, { anchor, records: [], pay: async () => { throw new Error('facilitator down'); } }),
        /facilitator down/,
    );
    assert.equal(anchored.length, 0);
});

test('10b. purchase: a paid response without a transaction hash fails and anchors nothing', async () => {
    const anchored: unknown[] = [];
    const records: X402PolicyRecord[] = [{ outcome: 'SIGNED', context: context({ to: SELLER }) }];
    await assert.rejects(
        purchase(`https://${HOST}${HONEST_ROUTE}`, {
            anchor: async (r) => {
                anchored.push(r);
                return 'x';
            },
            records,
            pay: async () => json({ ok: true }),
        }),
        /no transaction hash/,
    );
    assert.equal(anchored.length, 0);
});
