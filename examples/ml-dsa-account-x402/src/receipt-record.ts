// What goes inside a Nirium receipt for a payment from an ML-DSA account.
// The chain already keeps who paid whom, how much and when. The record keeps
// what it doesn't: what the payment was for (the request and a hash of what
// came back), which limits applied, and refusals, which never reach the chain.
// No Node-only APIs: the web page uses this same file.
import { formatUsdc, NETWORKS, type NetworkName } from './networks.js';

/** SDF's soroban-examples ml_dsa_account, built at 53536cff with stellar-cli 30.0.1. */
export const ML_DSA_ACCOUNT_WASM_SHA256 = '88d4b293bb455f88118ff2afa7108b6475e1503607e090412db085feba1b0515';

export interface PayerAccount {
    /** C... address of the account contract. */
    address: string;
    /** sha-256 of its owner's ML-DSA-65 public key. */
    ownerKeyId: string;
}

export interface Limits {
    maxAmount: string;
    allowedAssets?: string[];
    allowedPayTo?: string[];
}

function payerBlock(payer: PayerAccount) {
    return {
        type: 'soroban contract account, ML-DSA-65 owner key (soroban-examples ml_dsa_account)',
        // Not `address`: the node checks any field called `address` as a G account.
        contract: payer.address,
        ownerKeyId: payer.ownerKeyId,
        wasmSha256: ML_DSA_ACCOUNT_WASM_SHA256,
    };
}

export interface PaymentRecordInput {
    net: NetworkName;
    mode: 'x402' | 'direct';
    /** Where it ran: 'pay.ts', 'direct.ts', 'web page'. Payment and receipt are made in the same run. */
    madeIn: string;
    purpose: string;
    tx: string;
    payer: PayerAccount;
    to: string;
    asset: string;
    /** Smallest units. */
    amount: string;
    limits: Limits;
    /** For x402: the request that was paid for, and a hash of what came back. */
    request?: { method: string; url: string; status: number; responseSha256: string };
    at?: string;
}

export function paymentRecord(i: PaymentRecordInput): Record<string, unknown> {
    return {
        type: 'payment',
        network: NETWORKS[i.net].x402,
        purpose: i.purpose,
        madeIn: `${i.madeIn}: payment and receipt signed in the same run`,
        ...(i.request ? { request: i.request } : {}),
        payment: {
            mode: i.mode,
            tx: i.tx,
            from: i.payer.address,
            to: i.to,
            asset: i.asset,
            amount: i.amount,
            amountDecimal: formatUsdc(i.amount),
        },
        payerAccount: payerBlock(i.payer),
        limits: i.limits,
        at: i.at ?? new Date().toISOString(),
    };
}

export interface RefusalRecordInput {
    net: NetworkName;
    madeIn: string;
    reason: string;
    payer: PayerAccount;
    limits: Limits;
    /** What the server asked for. */
    requested: { amount: string; asset: string; payTo: string };
    request?: { method: string; url: string };
    at?: string;
}

/** A payment the account refused to sign. Nothing moved, so the chain has no trace of it. */
export function refusalRecord(i: RefusalRecordInput): Record<string, unknown> {
    return {
        type: 'decision',
        decision: 'refused',
        network: NETWORKS[i.net].x402,
        reason: i.reason,
        madeIn: `${i.madeIn}: refused before anything was signed`,
        ...(i.request ? { request: i.request } : {}),
        requested: { ...i.requested, amountDecimal: formatUsdc(i.requested.amount) },
        payerAccount: payerBlock(i.payer),
        limits: i.limits,
        at: i.at ?? new Date().toISOString(),
    };
}
