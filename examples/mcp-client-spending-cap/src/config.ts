// SPDX-License-Identifier: Apache-2.0
// Shared by the seller, the check script and the tests, so the numbers in the README,
// in .mcp.json and in the code cannot drift apart.

/** The nirium-mcp release this guide was run with. package.json pins the same one. */
export const NIRIUM_MCP_VERSION = '0.11.1';

export const PORT = 4021;
export const HOST = `localhost:${PORT}`;
export const BASE_URL = `http://${HOST}`;

/** The per-payment cap set in .mcp.json, in USDC. */
export const MAX_PER_PAYMENT = '0.10';
/** The daily cap set in .mcp.json, in USDC. nirium-mcp needs both before it pays anyone. */
export const MAX_PER_DAY = '0.50';

/** Under the cap: the client pays it. */
export const UNDER_CAP = { path: '/under-cap', price: '$0.01' } as const;
/** Over the cap: the client refuses it before anything is signed. */
export const OVER_CAP = { path: '/over-cap', price: '$0.50' } as const;

export const NETWORK = 'stellar:testnet' as const;
/** Circle's testnet USDC, the only asset nirium-mcp pays in. */
export const USDC_ISSUER = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';

/** The environment nirium-mcp gets, the same one .mcp.json gives it. The key comes from the caller's environment. */
export function mcpEnv(secretKey: string, extra: Record<string, string> = {}): Record<string, string> {
    return {
        STELLAR_SECRET_KEY: secretKey,
        STELLAR_NETWORK: 'testnet',
        NIRIUM_PAY_MAX_PER_PAYMENT: MAX_PER_PAYMENT,
        NIRIUM_PAY_MAX_PER_DAY: MAX_PER_DAY,
        NIRIUM_PAY_ALLOWED_HOSTS: HOST,
        ...extra,
    };
}

/** Loads .env next to package.json if there is one. Nothing in it is ever printed. */
export function loadDotEnv(): void {
    try {
        process.loadEnvFile(new URL('../.env', import.meta.url));
    } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
}
