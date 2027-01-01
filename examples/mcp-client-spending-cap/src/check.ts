// SPDX-License-Identifier: Apache-2.0
// The check: runs nirium-mcp with the same settings as .mcp.json and the key from your environment,
// against the seller (`npm run seller`). It must pay the route under the cap and refuse the one over it.
// Exits 1 if either does not happen. Testnet only: it spends 0.01 test USDC per run.

import { BASE_URL, loadDotEnv, mcpEnv, NIRIUM_MCP_VERSION, OVER_CAP, UNDER_CAP } from './config.js';
import { startNiriumMcp } from './mcp.js';

async function main() {
    loadDotEnv();
    const secret = process.env.STELLAR_SECRET_KEY;
    if (!secret) throw new Error('Set STELLAR_SECRET_KEY to your own testnet key (or run `npm run setup`).');
    if (process.env.STELLAR_NETWORK && process.env.STELLAR_NETWORK !== 'testnet') throw new Error('This check is testnet only.');

    const mcp = await startNiriumMcp(mcpEnv(secret));
    const failures: string[] = [];
    const expect = (ok: boolean, what: string) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures.push(what); };
    try {
        console.log(`nirium-mcp ${NIRIUM_MCP_VERSION}, seller ${BASE_URL}\n`);
        const tools = await mcp.tools();
        expect(tools.includes('check_x402_price') && tools.includes('pay_x402_url'), 'nirium-mcp lists check_x402_price and pay_x402_url');

        const under = await mcp.call('check_x402_price', { url: BASE_URL + UNDER_CAP.path });
        expect(!under.isError && under.data.canPay === true, `${UNDER_CAP.path} (${UNDER_CAP.price}) is allowed by the cap`);
        const over = await mcp.call('check_x402_price', { url: BASE_URL + OVER_CAP.path });
        expect(!over.isError && over.data.canPay === false, `${OVER_CAP.path} (${OVER_CAP.price}) is blocked by the cap: ${over.data.blockedBy ?? over.data}`);

        const paid = await mcp.call('pay_x402_url', { url: BASE_URL + UNDER_CAP.path, purpose: 'nirium-mcp spending cap check' });
        expect(!paid.isError && paid.data.paid === true && /^[0-9a-f]{64}$/.test(paid.data.transaction ?? ''), `paid ${UNDER_CAP.path}: ${paid.data.explorer ?? JSON.stringify(paid.data)}`);

        const refused = await mcp.call('pay_x402_url', { url: BASE_URL + OVER_CAP.path, purpose: 'nirium-mcp spending cap check' });
        expect(refused.isError && refused.data.paid === false && refused.data.refused === 'OVER_PAYMENT_LIMIT', `refused ${OVER_CAP.path}: ${refused.data.refused ?? JSON.stringify(refused.data)}, nothing signed`);
        if (paid.data.spentToday) console.log(`\nspent today by this key, as nirium-mcp counts it: ${paid.data.spentToday}`);
    } finally {
        await mcp.close();
    }
    if (failures.length) { console.error(`\n${failures.length} check(s) failed`); process.exit(1); }
    console.log('\nall checks passed');
}

main().catch((err) => { console.error(err instanceof Error ? err.message : err); process.exit(1); });
