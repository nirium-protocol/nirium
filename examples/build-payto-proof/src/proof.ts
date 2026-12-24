export type PayToNetwork = 'stellar:testnet';

export interface PayToDocument {
    version: 1;
    domain: string;
    payTo: Array<{ address: string; network: PayToNetwork }>;
}

/** The body of `/.well-known/x402-payto.json` (x402 Payout Proofs draft): one Stellar testnet address for `host`. */
export function payToDocument(host: string, address: string): PayToDocument {
    return { version: 1, domain: host.toLowerCase(), payTo: [{ address, network: 'stellar:testnet' }] };
}
