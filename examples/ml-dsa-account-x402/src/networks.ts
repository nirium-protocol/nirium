import { Asset, Networks } from '@stellar/stellar-sdk';

export const NETWORKS = {
    testnet: {
        passphrase: Networks.TESTNET,
        rpcUrl: 'https://soroban-testnet.stellar.org',
        horizonUrl: 'https://horizon-testnet.stellar.org',
        x402: 'stellar:testnet',
        usdcIssuer: 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5',
        /** Nirium node: Audit Trail receipts, and a paid x402 test endpoint. */
        niriumNode: 'https://nirium-agent.fly.dev',
        /** Stateless Soroban contract that checks a receipt's ML-DSA-65 signature (nirium contracts/pq-receipt-check). */
        pqReceiptCheck: 'CBQKCPCCGJ2OTGLUZ5XTKIRFJ3UHITDKMOUGOUKKKUT4O3X5CDFXAGC2',
        explorer: 'https://stellar.expert/explorer/testnet',
    },
    mainnet: {
        passphrase: Networks.PUBLIC,
        rpcUrl: 'https://mainnet.sorobanrpc.com',
        horizonUrl: 'https://horizon.stellar.org',
        x402: 'stellar:pubnet',
        usdcIssuer: 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN',
        niriumNode: 'https://nirium-agent-mainnet.fly.dev',
        pqReceiptCheck: 'CCQQ2G3Q4SAJ5QSC3Z754HGGGQ72F6T5T27IILN3VES3WTATN2HRTFVX',
        explorer: 'https://stellar.expert/explorer/public',
    },
} as const;
export type NetworkName = keyof typeof NETWORKS;

export function isNetwork(name: string): name is NetworkName {
    return name in NETWORKS;
}

/** The USDC SEP-41 contract (its Stellar Asset Contract) on that network. */
export function usdcContract(net: NetworkName): string {
    return new Asset('USDC', NETWORKS[net].usdcIssuer).contractId(NETWORKS[net].passphrase);
}

export const USDC_DECIMALS = 7;

/** Smallest units (7 decimals) to a decimal string: 500000 -> "0.05". */
export function formatUsdc(amount: string | bigint): string {
    const v = BigInt(amount);
    const whole = v / 10_000_000n;
    const frac = (v % 10_000_000n).toString().padStart(7, '0').replace(/0+$/, '');
    return frac ? `${whole}.${frac}` : `${whole}`;
}
