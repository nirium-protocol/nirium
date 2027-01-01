import type { RouteDockManifest } from '@routedock/routedock';
import { USDC_PUBNET_ADDRESS, USDC_TESTNET_ADDRESS } from '@x402/stellar';

export type X402Network = 'stellar:testnet' | 'stellar:pubnet';

/** The paid route the manifest describes. `server.ts` mounts x402Serve() on it. */
export const PAID_PATH = '/paid/report';

/** Where x402Serve() settles when no `facilitatorUrl` is set. */
const FACILITATOR: Record<X402Network, string> = {
    'stellar:testnet': 'https://channels.openzeppelin.com/x402/testnet',
    'stellar:pubnet': 'https://channels.openzeppelin.com/x402',
};

const USDC: Record<X402Network, string> = {
    'stellar:testnet': USDC_TESTNET_ADDRESS,
    'stellar:pubnet': USDC_PUBNET_ADDRESS,
};

export interface ManifestConfig {
    network: X402Network;
    /** G... address that receives the payments: x402Serve()'s `payTo`. */
    payee: string;
    /** Price per request in USDC. Must be the same string x402Serve() charges. */
    priceUsdc: string;
}

/**
 * The unsigned manifest. It only describes a route that x402Serve() already
 * protects; it takes no part in verifying or settling a payment.
 */
export function buildManifest({ network, payee, priceUsdc }: ManifestConfig): RouteDockManifest {
    return {
        routedock: '1.0',
        name: 'Example paid report',
        description: 'A small JSON report, paid per request in USDC on Stellar over x402.',
        modes: ['x402'],
        network: network === 'stellar:pubnet' ? 'mainnet' : 'testnet',
        asset: 'USDC',
        asset_contract: USDC[network],
        payee,
        pricing: {
            x402: { amount: priceUsdc, per: 'request', facilitator: FACILITATOR[network] },
        },
        endpoints: {
            report: { method: 'GET', path: PAID_PATH },
        },
        tags: ['x402', 'stellar', 'example'],
    };
}
