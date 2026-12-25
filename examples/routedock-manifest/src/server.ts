import 'dotenv/config';

import { pathToFileURL } from 'node:url';

import { signManifest } from '@routedock/routedock';
import { Keypair } from '@stellar/stellar-sdk';
import express, { type Express, type RequestHandler } from 'express';
import { x402Serve } from 'nirium';

import { buildManifest, PAID_PATH, type X402Network } from './manifest.ts';

export interface AppConfig {
    /** S... key of the account that gets paid. It also signs the manifest: RouteDock requires both to be the same. */
    payeeSecret: string;
    facilitatorApiKey: string;
    /** Only for a facilitator other than the default (the tests use a local one). */
    facilitatorUrl?: string;
    network?: X402Network;
    priceUsdc?: string;
}

/**
 * RouteDock's client (0.7.0) looks for the x402 headers under these names. The
 * values are the same, so the paid route sends each one under both.
 */
const ROUTEDOCK_NAMES: Record<string, string> = {
    'payment-required': 'X-Payment-Requirements',
    'payment-response': 'X-Payment-Response',
};

const addRouteDockHeaders: RequestHandler = (_req, res, next) => {
    const setHeader = res.setHeader.bind(res);
    res.setHeader = (name, value) => {
        const alias = ROUTEDOCK_NAMES[name.toLowerCase()];
        if (alias) setHeader(alias, value);
        return setHeader(name, value);
    };
    next();
};

export function createApp({
    payeeSecret,
    facilitatorApiKey,
    facilitatorUrl,
    network = 'stellar:testnet',
    priceUsdc = '0.02',
}: AppConfig): Express {
    const payee = Keypair.fromSecret(payeeSecret).publicKey();
    const app = express();

    // 1. The charge. The manifest below never touches it.
    app.use('/paid', addRouteDockHeaders, x402Serve({
        payTo: payee,
        routes: { 'GET /report': priceUsdc },
        network,
        facilitatorApiKey,
        ...(facilitatorUrl ? { facilitatorUrl } : {}),
    }));
    app.get(PAID_PATH, (_req, res) => {
        res.json({ report: 'Example report', rows: [{ item: 'A', count: 3 }, { item: 'B', count: 5 }] });
    });

    // 2. The discovery document, signed once at startup by the account that gets paid.
    const manifest = signManifest(buildManifest({ network, payee, priceUsdc }), payeeSecret);
    app.get('/.well-known/routedock.json', (_req, res) => {
        res.set('Cache-Control', 'public, max-age=300').json(manifest);
    });

    return app;
}

export function requireEnv(name: string): string {
    const value = process.env[name];
    if (!value) throw new Error(`${name} is not set. See .env.example.`);
    return value;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const network = process.env.X402_NETWORK || 'stellar:testnet';
    if (network !== 'stellar:testnet' && network !== 'stellar:pubnet') {
        throw new Error('X402_NETWORK must be stellar:testnet or stellar:pubnet.');
    }
    const port = Number(process.env.PORT || 3403);
    createApp({
        payeeSecret: requireEnv('PAYEE_SECRET'),
        facilitatorApiKey: requireEnv('X402_FACILITATOR_API_KEY'),
        network,
        priceUsdc: process.env.X402_PRICE_USDC || '0.02',
    }).listen(port, () => {
        console.log(`Paid route: http://localhost:${port}${PAID_PATH}`);
        console.log(`Manifest:   http://localhost:${port}/.well-known/routedock.json`);
    });
}
