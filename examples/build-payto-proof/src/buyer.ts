import {
    Agent,
    sellerReceiptOf,
    X402PolicyError,
    x402DecisionRecord,
    x402PaymentRecord,
    type X402DecisionEvidence,
    type X402PolicyRecord,
} from 'nirium';
import type { Anchor } from './audit.js';
import { buyerPolicy } from './policy.js';

export type Purchase =
    | { kind: 'paid'; tx: string; cid: string; status: number }
    | { kind: 'denied'; code: 'PAYTO_MISMATCH'; reason: string; evidence: X402DecisionEvidence | undefined; cid: string };

const TX_KEYS = ['transaction', 'txHash', 'tx_hash', 'hash', 'transactionHash'];
const NESTED_KEYS = ['settleResponse', 'settlement', 'receipt', 'payload'];

function findTxHash(value: unknown): string | undefined {
    if (!value || typeof value !== 'object') return undefined;
    const obj = value as Record<string, unknown>;
    for (const key of TX_KEYS) {
        const v = obj[key];
        if (typeof v === 'string' && /^[0-9a-f]{64}$/i.test(v)) return v.toLowerCase();
    }
    for (const key of NESTED_KEYS) {
        const found = findTxHash(obj[key]);
        if (found) return found;
    }
    return undefined;
}

/** The settled transaction hash the facilitator returns in `PAYMENT-RESPONSE`, or undefined. */
export function settlementTx(res: Response): string | undefined {
    const header = res.headers.get('PAYMENT-RESPONSE') ?? res.headers.get('X-PAYMENT-RESPONSE');
    if (!header) return undefined;
    try {
        return findTxHash(JSON.parse(Buffer.from(header, 'base64').toString('utf8')));
    } catch {
        return undefined;
    }
}

export interface PurchaseDeps {
    pay: (url: string) => Promise<Response>;
    anchor: Anchor;
    /** Filled by the policy's `onDecision` while `pay` runs. */
    records: X402PolicyRecord[];
}

/**
 * Pays `url` once. A refusal with PAYTO_MISMATCH is a result, anchored as a decision record. Any other error is
 * rethrown and nothing is anchored.
 */
export async function purchase(url: string, { pay, anchor, records }: PurchaseDeps): Promise<Purchase> {
    let res: Response;
    try {
        res = await pay(url);
    } catch (err) {
        if (!(err instanceof X402PolicyError) || err.outcome !== 'DENY' || err.decision?.code !== 'PAYTO_MISMATCH') throw err;
        if (records.some((r) => r.outcome === 'SIGNED')) throw new Error('A payment was signed before the refusal.');
        const denial = records.find((r) => r.outcome === 'DENY');
        if (!denial) throw new Error('The policy refused, but no DENY record was reported.');
        const cid = await anchor(x402DecisionRecord(denial));
        return { kind: 'denied', code: 'PAYTO_MISMATCH', reason: err.decision.reason ?? err.message, evidence: err.decision.evidence, cid };
    }
    if (!res.ok) throw new Error(`Paid request failed: HTTP ${res.status}`);
    const signed = records.find((r) => r.outcome === 'SIGNED')?.context;
    if (!signed) throw new Error('The request succeeded, but the policy never reported a signed payment.');
    const tx = settlementTx(res);
    if (!tx) throw new Error('PAYMENT-RESPONSE carries no transaction hash: nothing to anchor.');
    const responseBody = new Uint8Array(await res.arrayBuffer());
    const sellerReceipt = sellerReceiptOf(res);
    const cid = await anchor(x402PaymentRecord({ context: signed, tx, responseBody, ...(sellerReceipt ? { sellerReceipt } : {}) }));
    return { kind: 'paid', tx, cid, status: res.status };
}

export async function buy(url: string, { secretKey, anchor }: { secretKey: string; anchor: Anchor }): Promise<Purchase> {
    const records: X402PolicyRecord[] = [];
    // Only collect here: onDecision is not awaited, so anchoring happens after x402Fetch settles.
    const policy = buyerPolicy((record) => records.push(record));
    const agent = new Agent({ apiKey: 'unused-x402-only' });
    agent.initX402({ secretKey, network: 'stellar:testnet', maxAmountPerPayment: '$0.05', policy });
    return purchase(url, { pay: (u) => agent.x402Fetch(u), anchor, records });
}
