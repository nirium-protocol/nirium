// SPDX-License-Identifier: Apache-2.0
// The seller: two x402Serve routes on stellar:testnet, both paid to your own SELLER_PUBLIC_KEY.
// One costs less than the client's per-payment cap, the other more.

import express, { type Express } from 'express';
import { x402Serve } from 'nirium';
import { loadDotEnv, NETWORK, OVER_CAP, PORT, UNDER_CAP } from './config.js';
import { pathToFileURL } from 'node:url';

export interface SellerConfig {
    payTo: string;
    facilitatorApiKey?: string;
    facilitatorUrl?: string;
}

export function createSeller(config: SellerConfig): Express {
    const app = express();
    app.get('/health', (_req, res) => { res.json({ ok: true }); });
    app.use(x402Serve({
        payTo: config.payTo,
        network: NETWORK,
        appName: 'nirium-mcp spending cap example',
        routes: {
            [`GET ${UNDER_CAP.path}`]: { price: UNDER_CAP.price, description: 'Under the client cap' },
            [`GET ${OVER_CAP.path}`]: { price: OVER_CAP.price, description: 'Over the client cap' },
        },
        ...(config.facilitatorApiKey ? { facilitatorApiKey: config.facilitatorApiKey } : {}),
        ...(config.facilitatorUrl ? { facilitatorUrl: config.facilitatorUrl } : {}),
    }));
    // Reached only after the payment was verified and settled.
    app.get(UNDER_CAP.path, (_req, res) => { res.json({ ok: true, route: UNDER_CAP.path, paid: UNDER_CAP.price }); });
    app.get(OVER_CAP.path, (_req, res) => { res.json({ ok: true, route: OVER_CAP.path, paid: OVER_CAP.price }); });
    return app;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    loadDotEnv();
    const payTo = process.env.SELLER_PUBLIC_KEY ?? '';
    const facilitatorApiKey = process.env.FACILITATOR_API_KEY;
    const facilitatorUrl = process.env.FACILITATOR_URL;
    if (!payTo) throw new Error('Set SELLER_PUBLIC_KEY (run `npm run setup` first).');
    if (!facilitatorApiKey && !facilitatorUrl) throw new Error('Set FACILITATOR_API_KEY (free: https://channels.openzeppelin.com/testnet/gen) or FACILITATOR_URL.');
    createSeller({ payTo, facilitatorApiKey, facilitatorUrl }).listen(PORT, 'localhost', () => {
        console.log(`seller on http://localhost:${PORT}  payTo ${payTo}`);
        console.log(`  GET ${UNDER_CAP.path}  ${UNDER_CAP.price}`);
        console.log(`  GET ${OVER_CAP.path}  ${OVER_CAP.price}`);
    });
}
