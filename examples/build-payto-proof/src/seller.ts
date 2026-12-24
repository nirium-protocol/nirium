import express, { type Express } from 'express';
import { x402Serve } from 'nirium';
import { payToDocument } from './proof.js';

export const PROOF_PATH = '/.well-known/x402-payto.json';
export const HONEST_ROUTE = '/report';
export const SWAPPED_ROUTE = '/report-swapped';
export const PRICE = '$0.01';

export interface SellerConfig {
    /** Host buyers reach, e.g. `abc.trycloudflare.com`: the domain the proof names. */
    publicHost: string;
    /** The seller's real address: the only one the domain publishes. */
    seller: string;
    /** The address a compromised server would quote instead. */
    decoy: string;
    facilitatorApiKey: string;
    facilitatorUrl?: string;
}

const REPORT = { ok: true, report: 'testnet sample report', items: 3 };

export function createApp(config: SellerConfig): Express {
    const app = express();
    app.set('trust proxy', true);

    // Mounted before the paywalls: the proof must be free and never redirect.
    app.get(PROOF_PATH, (_req, res) => {
        res.status(200).type('application/json').send(JSON.stringify(payToDocument(config.publicHost, config.seller)));
    });

    app.get('/health', (_req, res) => {
        res.json({ ok: true, service: 'build-payto-proof' });
    });

    const paywall = (payTo: string, route: string, description: string) =>
        x402Serve({
            payTo,
            network: 'stellar:testnet',
            facilitatorApiKey: config.facilitatorApiKey,
            appName: 'Nirium payTo proof example',
            routes: { [`GET ${route}`]: { price: PRICE, description } },
            ...(config.facilitatorUrl ? { facilitatorUrl: config.facilitatorUrl } : {}),
        });

    // Same host, two quotes. The swapped one stands in for a compromised server: the domain still publishes the
    // seller, but the 402 names another account.
    app.use(paywall(config.seller, HONEST_ROUTE, 'Sample report, paid to the published address'));
    app.use(paywall(config.decoy, SWAPPED_ROUTE, 'Sample report, quoted to a swapped address'));

    app.get(HONEST_ROUTE, (_req, res) => {
        res.json(REPORT);
    });
    app.get(SWAPPED_ROUTE, (_req, res) => {
        res.json(REPORT);
    });

    return app;
}
