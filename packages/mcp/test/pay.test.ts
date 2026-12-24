import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Keypair } from '@stellar/stellar-sdk';
import { getUsdcAddress } from '@x402/stellar';
import { createNiriumMcpServer, type NiriumMcpOptions } from '../src/index.js';
import { DailySpend, formatUsdc, isPrivateAddress, parseUsdc, readPayPolicy } from '../src/pay.js';

const TESTNET = 'stellar:testnet' as const;
const PAY_TO = Keypair.random().publicKey();
const TX = 'ab'.repeat(32);
const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64');
const tempFile = () => join(mkdtempSync(join(tmpdir(), 'nirium-pay-')), 'spend.json');

const option = (over: Record<string, unknown> = {}) => ({
    scheme: 'exact', network: TESTNET, asset: getUsdcAddress(TESTNET), amount: '100000', payTo: PAY_TO,
    maxTimeoutSeconds: 60, extra: { areFeesSponsored: true }, ...over,
});

/** A seller that answers 402 until it gets a payment. Records every request. */
function seller({ accepts = [option()], settle = { success: true, transaction: TX, network: TESTNET } as unknown, onPaid }: {
    accepts?: unknown[]; settle?: unknown; onPaid?: () => Response;
} = {}) {
    const calls: { url: string; init: RequestInit; paid: boolean }[] = [];
    const anchored: any[] = [];
    const fetchFn = (async (input: any, init: RequestInit = {}) => {
        const url = String(input);
        if (url.includes('/api/audit/log')) {
            const body = JSON.parse(String(init.body));
            anchored.push(body);
            return new Response(JSON.stringify({ cid: 'QmTest', attestedBy: body.agent?.key }));
        }
        const paid = new Headers(init.headers).has('PAYMENT-SIGNATURE');
        calls.push({ url, init, paid });
        if (!paid) return new Response('{}', { status: 402, headers: { 'PAYMENT-REQUIRED': b64({ x402Version: 2, resource: { url }, accepts }) } });
        if (onPaid) return onPaid();
        return new Response('{"answer":42}', { headers: settle ? { 'PAYMENT-RESPONSE': b64(settle) } : {} });
    }) as typeof fetch;
    return { calls, anchored, fetchFn };
}

const LIMITS = { maxPerPayment: '0.05', maxPerDay: '0.02' };

async function connect(options: NiriumMcpOptions) {
    const signed: any[] = [];
    const server = createNiriumMcpServer({
        apiUrl: 'http://node.test', rpcUrl: 'http://rpc.test', stellarKey: Keypair.random().secret(),
        resolveHost: async () => ['93.184.216.34'],
        paySigner: { createPaymentPayload: async (pr: any) => { signed.push(pr); return { x402Version: 2, payload: { transaction: 'AAAA' }, accepted: pr.accepts[0] } as any; } },
        ...options,
        pay: options.pay && { stateFile: tempFile(), ...options.pay },
    });
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test', version: '1' });
    await Promise.all([server.connect(b), client.connect(a)]);
    const call = async (name: string, args: Record<string, unknown>) => {
        const res: any = await client.callTool({ name, arguments: args });
        const raw = res.content[0].text as string;
        let json: any;
        try { json = JSON.parse(raw); } catch { json = undefined; }
        return { isError: !!res.isError, raw, json };
    };
    return { call, signed, close: () => client.close() };
}

const URL_OK = 'https://api.seller.example/report';

test('amounts: parsed exactly, anything odd is rejected', () => {
    assert.equal(parseUsdc('0.10'), 1_000_000n);
    assert.equal(parseUsdc('1'), 10_000_000n);
    assert.equal(parseUsdc('0.0000001'), 1n);
    for (const bad of ['', '0', '0.0', '-1', '1e3', '1,5', '$1', '0.00000001', 'NaN', 'Infinity', ' ']) assert.equal(parseUsdc(bad), null, bad);
    assert.equal(formatUsdc(1_000_000n), '0.10');
    assert.equal(formatUsdc(1n), '0.0000001');
});

test('policy: off without both limits, with a bad limit, or on mainnet without a host list', () => {
    assert.equal(readPayPolicy({}, false).enabled, false);
    assert.equal(readPayPolicy({ maxPerPayment: '1' }, false).enabled, false);
    assert.equal(readPayPolicy({ maxPerPayment: '1', maxPerDay: 'lots' }, false).enabled, false);
    assert.equal(readPayPolicy({ maxPerPayment: '1', maxPerDay: '2' }, false).enabled, true);
    assert.match(readPayPolicy({ maxPerPayment: '1', maxPerDay: '2' }, true).reason, /ALLOWED_HOSTS is required/);
    assert.equal(readPayPolicy({ maxPerPayment: '1', maxPerDay: '2', allowedHosts: 'api.a.com' }, true).enabled, true);
    for (const bad of ['*.a.com', 'https://a.com', 'a.com/x']) assert.equal(readPayPolicy({ maxPerPayment: '1', maxPerDay: '2', allowedHosts: bad }, false).enabled, false, bad);
});

test('private addresses, IPv4 and IPv6, mapped ones too', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', '::', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:a9fe:a9fe', 'nonsense'])
        assert.equal(isPrivateAddress(ip), true, ip);
    for (const ip of ['93.184.216.34', '2606:4700::1111']) assert.equal(isPrivateAddress(ip), false, ip);
});

test('off by default: pays nothing and says how to turn it on; the price check still works', async () => {
    const s = seller();
    const c = await connect({ fetchFn: s.fetchFn, pay: {} });
    const res = await c.call('pay_x402_url', { url: URL_OK });
    assert.equal(res.isError, true);
    assert.match(res.raw, /NIRIUM_PAY_MAX_PER_PAYMENT/);
    assert.equal(s.calls.length, 0);

    const price = await c.call('check_x402_price', { url: URL_OK });
    assert.equal(price.json.price.amount, '0.01');
    assert.equal(price.json.canPay, false);
    assert.equal(c.signed.length, 0);
    await c.close();
});

test('pays once, returns the answer, and stops at the daily limit without signing', async () => {
    const s = seller();
    const c = await connect({ fetchFn: s.fetchFn, pay: LIMITS });
    for (const spent of ['0.01 USDC', '0.02 USDC']) {
        const res = await c.call('pay_x402_url', { url: URL_OK });
        assert.equal(res.isError, false, res.raw);
        assert.equal(res.json.paid, true);
        assert.equal(res.json.transaction, TX);
        assert.equal(res.json.spentToday, spent);
        assert.equal(res.json.response.body, '{"answer":42}');
        assert.equal('receipt' in res.json, false);
    }
    const third = await c.call('pay_x402_url', { url: URL_OK });
    assert.equal(third.isError, true);
    assert.equal(third.json.refused, 'OVER_DAILY_LIMIT');
    assert.equal(c.signed.length, 2);
    assert.equal(s.anchored.length, 0);
    await c.close();
});

test('parallel calls cannot pass the daily limit together', async () => {
    const s = seller();
    const c = await connect({ fetchFn: s.fetchFn, pay: LIMITS });
    const all = await Promise.all(Array.from({ length: 6 }, () => c.call('pay_x402_url', { url: URL_OK })));
    assert.equal(all.filter((r) => r.json.paid === true).length, 2);
    assert.equal(c.signed.length, 2);
    await c.close();
});

test('over the limit per payment or over maxPrice: refused, nothing signed; maxPrice cannot raise the limit', async () => {
    const s = seller({ accepts: [option({ amount: '600000' })] });
    const c = await connect({ fetchFn: s.fetchFn, pay: { maxPerPayment: '0.05', maxPerDay: '5' } });
    assert.equal((await c.call('pay_x402_url', { url: URL_OK })).json.refused, 'OVER_PAYMENT_LIMIT');
    assert.equal((await c.call('pay_x402_url', { url: URL_OK, maxPrice: '100' })).json.refused, 'OVER_PAYMENT_LIMIT');
    assert.equal((await c.call('pay_x402_url', { url: URL_OK, maxPrice: '0.01' })).json.refused, 'OVER_MAX_PRICE');
    assert.equal((await c.call('pay_x402_url', { url: URL_OK, maxPrice: 'any' })).json.refused, 'OVER_MAX_PRICE');
    assert.equal(c.signed.length, 0);
    await c.close();
});

test('only USDC, exact, on this network, for a short time', async () => {
    const other = Keypair.random().publicKey();
    for (const bad of [
        { asset: getUsdcAddress('stellar:pubnet') }, { network: 'stellar:pubnet' }, { network: 'eip155:8453' }, { scheme: 'upto' },
        { amount: '0' }, { amount: '-5' }, { amount: '1.5' }, { payTo: 'not-an-address' }, { maxTimeoutSeconds: 86_400 }, { maxTimeoutSeconds: undefined },
    ]) {
        const c = await connect({ fetchFn: seller({ accepts: [option(bad)] }).fetchFn, pay: LIMITS });
        assert.equal((await c.call('pay_x402_url', { url: URL_OK })).json.refused, 'NOT_PAYABLE', JSON.stringify(bad));
        assert.equal(c.signed.length, 0);
        await c.close();
    }
    // Among several offers, the signer only ever sees the checked one.
    const c = await connect({ fetchFn: seller({ accepts: [option({ network: 'eip155:8453', payTo: other }), option()] }).fetchFn, pay: LIMITS });
    await c.call('pay_x402_url', { url: URL_OK });
    assert.deepEqual(c.signed[0].accepts, [option()]);
    await c.close();
});

test('URLs: https only, no private addresses, only listed hosts; nothing is sent', async () => {
    const s = seller();
    const open = await connect({ fetchFn: s.fetchFn, pay: LIMITS, resolveHost: async (h) => (h === 'inside.example' ? ['93.184.216.34', '10.0.0.5'] : ['93.184.216.34']) });
    for (const [url, code] of [
        ['http://api.seller.example/x', 'URL_NOT_ALLOWED'], ['file:///etc/passwd', 'URL_NOT_ALLOWED'], ['https://u:p@api.seller.example/', 'URL_NOT_ALLOWED'],
        ['https://127.0.0.1/', 'PRIVATE_ADDRESS'], ['https://2130706433/', 'PRIVATE_ADDRESS'], ['https://[::1]/', 'PRIVATE_ADDRESS'],
        ['https://inside.example/', 'PRIVATE_ADDRESS'], ['http://localhost:3000/', 'URL_NOT_ALLOWED'],
    ]) {
        assert.equal((await open.call('pay_x402_url', { url })).json.refused, code, url);
        assert.match((await open.call('check_x402_price', { url })).raw, new RegExp(`^${code}`), url);
    }
    const listed = await connect({ fetchFn: s.fetchFn, pay: { ...LIMITS, allowedHosts: 'api.other.example' } });
    assert.equal((await listed.call('pay_x402_url', { url: URL_OK })).json.refused, 'HOST_NOT_ALLOWED');
    assert.equal((await listed.call('pay_x402_url', { url: 'https://api.other.example.evil.example/' })).json.refused, 'HOST_NOT_ALLOWED');
    assert.equal(s.calls.length, 0);
    await open.close(); await listed.close();
});

test('localhost over http: only on testnet and only when listed', async () => {
    const s = seller();
    const pay = { ...LIMITS, allowedHosts: 'localhost:3000' };
    const dev = await connect({ fetchFn: s.fetchFn, pay });
    assert.equal((await dev.call('pay_x402_url', { url: 'http://localhost:3000/x' })).json.paid, true);
    assert.equal((await dev.call('pay_x402_url', { url: 'http://localhost:9999/x' })).json.refused, 'URL_NOT_ALLOWED');
    const main = await connect({ fetchFn: s.fetchFn, pay, isMainnet: true });
    assert.equal((await main.call('pay_x402_url', { url: 'http://localhost:3000/x' })).json.refused, 'URL_NOT_ALLOWED');
    await dev.close(); await main.close();
});

test('redirects are not followed', async () => {
    const calls: string[] = [];
    const c = await connect({
        pay: LIMITS,
        fetchFn: (async (u: any, init: any) => { calls.push(String(u)); assert.equal(init.redirect, 'manual'); return new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/' } }); }) as typeof fetch,
    });
    const res = await c.call('pay_x402_url', { url: URL_OK });
    assert.equal(res.json.paid, false);
    assert.equal(res.json.redirect, 'http://169.254.169.254/');
    assert.equal(calls.length, 1);
    await c.close();
});

test('no answer, or no settlement, after the payment was sent: "unknown", and it stays counted', async () => {
    for (const s of [seller({ onPaid: () => { throw new Error('socket hang up'); } }), seller({ settle: null }), seller({ settle: { success: false, errorReason: 'x' } })]) {
        const c = await connect({ fetchFn: s.fetchFn, pay: LIMITS });
        const res = await c.call('pay_x402_url', { url: URL_OK });
        assert.equal(res.json.paid, 'unknown');
        assert.equal(res.json.spentToday, '0.01 USDC');
        await c.close();
    }
});

test('a payment that could not be signed gives the budget back', async () => {
    const c = await connect({ fetchFn: seller().fetchFn, pay: LIMITS, paySigner: { createPaymentPayload: async () => { throw new Error('insufficient balance'); } } });
    const res = await c.call('pay_x402_url', { url: URL_OK });
    assert.equal(res.isError, true);
    assert.match(res.raw, /nothing was paid: insufficient balance/);
    assert.equal((await c.call('get_wallet_info', {})).json.payAnySeller.spentToday, '0.00 USDC');
    await c.close();
});

test('receipts: signed, for payments and for refused prices; no query string, no refused URLs', async () => {
    const s = seller();
    const c = await connect({ fetchFn: s.fetchFn, pay: { maxPerPayment: '0.05', maxPerDay: '0.01', receipts: true, allowedHosts: 'api.seller.example' } });
    const paid = await c.call('pay_x402_url', { url: `${URL_OK}?email=a@b.c`, purpose: 'monthly report' });
    assert.equal(paid.json.receipt.cid, 'QmTest');
    const refused = await c.call('pay_x402_url', { url: URL_OK });
    assert.equal(refused.json.refused, 'OVER_DAILY_LIMIT');
    assert.equal(refused.json.receipt.cid, 'QmTest');
    await c.call('pay_x402_url', { url: 'https://intranet.company.example/' });

    assert.equal(s.anchored.length, 2);
    assert.deepEqual(s.anchored.map((a) => a.record.decision.outcome), ['PAID', 'REFUSED']);
    assert.equal(s.anchored[0].record.resource, URL_OK);
    assert.equal(s.anchored[0].record.purpose, 'monthly report');
    assert.equal(JSON.stringify(s.anchored).includes('a@b.c'), false);
    assert.ok(s.anchored.every((a) => a.agent.signature));
    await c.close();
});

test('a receipt that fails does not hide the payment', async () => {
    const s = seller();
    const c = await connect({ pay: { ...LIMITS, receipts: true }, fetchFn: (async (u: any, i: any) => (String(u).includes('/api/audit/log') ? new Response('down', { status: 503 }) : s.fetchFn(u, i))) as typeof fetch });
    const res = await c.call('pay_x402_url', { url: URL_OK });
    assert.equal(res.json.paid, true);
    assert.match(res.json.receipt.error, /503/);
    await c.close();
});

test('spend file: survives a restart, resets the next UTC day, ignores a clock set back, refuses when damaged', () => {
    const file = tempFile();
    let now = Date.parse('2026-12-22T23:59:00Z');
    const clock = () => now;
    new DailySpend(file, clock).reserve(6n, 10n);
    const spend = new DailySpend(file, clock);
    assert.equal(spend.spent(), 6n);
    assert.throws(() => spend.reserve(5n, 10n), /over the daily limit/);
    now = Date.parse('2026-12-23T00:01:00Z');
    assert.equal(spend.spent(), 0n);
    spend.reserve(9n, 10n);
    now = Date.parse('2026-12-20T00:00:00Z');
    assert.throws(() => spend.reserve(5n, 10n), /over the daily limit/);
    spend.release(9n, '2026-12-22');
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).spent, '9');

    writeFileSync(file, '{"day":"2026-12-23","spent":"-50"}');
    assert.throws(() => spend.reserve(1n, 10n), /damaged/);
    writeFileSync(file, 'x');
    assert.throws(() => spend.spent(), /damaged/);
});
