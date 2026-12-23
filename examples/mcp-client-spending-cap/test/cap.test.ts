// SPDX-License-Identifier: Apache-2.0
// The real nirium-mcp (the pinned version), over stdio, against a local seller that only answers 402.
// No network: a refusal happens before anything is signed, so no RPC or facilitator is reached.

import assert from 'node:assert/strict';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { Keypair } from '@stellar/stellar-sdk';
import { encodePaymentRequiredHeader } from '@x402/core/http';
import { getUsdcAddress } from '@x402/stellar';
import { mcpEnv, NETWORK, OVER_CAP, UNDER_CAP } from '../src/config.js';
import { startNiriumMcp, type NiriumMcp } from '../src/mcp.js';

const payTo = Keypair.random().publicKey();
/** "$0.50" -> "5000000" (USDC has 7 decimals). */
const atomic = (price: string) => String(Math.round(Number(price.slice(1)) * 1e7));
const prices: Record<string, string> = { [UNDER_CAP.path]: atomic(UNDER_CAP.price), [OVER_CAP.path]: atomic(OVER_CAP.price) };

const seen: { path: string; headers: IncomingHttpHeaders }[] = [];
let seller: Server;
let base: string;
let host: string;
let stateDir: string;
let mcp: NiriumMcp;

before(async () => {
    seller = createServer((req, res) => {
        seen.push({ path: req.url ?? '', headers: req.headers });
        const amount = prices[req.url ?? ''];
        if (!amount) { res.writeHead(404).end(); return; }
        const required = {
            x402Version: 2,
            error: 'Payment required',
            resource: { url: `${base}${req.url}`, description: 'test', mimeType: 'application/json' },
            accepts: [{ scheme: 'exact', network: NETWORK, asset: getUsdcAddress(NETWORK), amount, payTo, maxTimeoutSeconds: 300, extra: {} }],
        };
        res.writeHead(402, { 'PAYMENT-REQUIRED': encodePaymentRequiredHeader(required as never) }).end('{}');
    });
    await new Promise<void>((r) => seller.listen(0, 'localhost', r));
    host = `localhost:${(seller.address() as AddressInfo).port}`;
    base = `http://${host}`;
    stateDir = mkdtempSync(join(tmpdir(), 'nirium-cap-'));
    mcp = await startNiriumMcp(mcpEnv(Keypair.random().secret(), {
        NIRIUM_PAY_ALLOWED_HOSTS: host,
        NIRIUM_PAY_STATE_FILE: join(stateDir, 'spend.json'),
    }));
});

after(async () => {
    await mcp?.close();
    await new Promise((r) => seller.close(r));
    rmSync(stateDir, { recursive: true, force: true });
});

test('nirium-mcp offers the two payment tools', async () => {
    const tools = await mcp.tools();
    assert.ok(tools.includes('check_x402_price'));
    assert.ok(tools.includes('pay_x402_url'));
});

test('the price check says the route under the cap can be paid', async () => {
    const res = await mcp.call('check_x402_price', { url: base + UNDER_CAP.path });
    assert.equal(res.isError, false);
    assert.equal(res.data.canPay, true);
    assert.equal(res.data.price.amount, '0.01');
    assert.equal(res.data.price.payTo, payTo);
});

test('the price check says the route over the cap is blocked', async () => {
    const res = await mcp.call('check_x402_price', { url: base + OVER_CAP.path });
    assert.equal(res.data.canPay, false);
    assert.match(res.data.blockedBy, /0\.10 USDC per payment/);
});

test('paying the route over the cap is refused and nothing is signed or sent', async () => {
    seen.length = 0;
    const res = await mcp.call('pay_x402_url', { url: base + OVER_CAP.path });
    assert.equal(res.isError, true);
    assert.equal(res.data.paid, false);
    assert.equal(res.data.refused, 'OVER_PAYMENT_LIMIT');
    // One unpaid request to read the price, and no second one carrying a payment.
    assert.equal(seen.length, 1);
    assert.equal(seen[0].headers['payment-signature'], undefined);
});

test('a host that is not listed is refused before any request', async () => {
    seen.length = 0;
    const other = base.replace('localhost', '127.0.0.1');
    const res = await mcp.call('pay_x402_url', { url: other + UNDER_CAP.path });
    assert.equal(res.isError, true);
    assert.equal(res.data.paid, false);
    assert.equal(seen.length, 0);
});

test('without the caps in the environment, nirium-mcp pays nobody', async () => {
    const env = mcpEnv(Keypair.random().secret(), { NIRIUM_PAY_ALLOWED_HOSTS: host });
    delete (env as Record<string, string>).NIRIUM_PAY_MAX_PER_PAYMENT;
    const off = await startNiriumMcp(env);
    try {
        seen.length = 0;
        const res = await off.call('pay_x402_url', { url: base + UNDER_CAP.path });
        assert.equal(res.isError, true);
        assert.match(String(res.data), /off/);
        assert.equal(seen.length, 0);
    } finally {
        await off.close();
    }
});
