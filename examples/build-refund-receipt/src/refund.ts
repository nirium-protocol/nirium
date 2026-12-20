/** A refund is tied to one payment receipt, and what moved comes from the ledger, never from what a record says. */

export type Network = 'stellar:testnet' | 'stellar:pubnet';

/** What a refund needs from the receipt of the original payment. */
export interface Payment {
    schema: string;
    network: Network;
    txHash: string;
    amount: string;
    asset: 'XLM';
    from: string;
    to: string;
}

export interface Refund {
    schema: 'example.refund.v1';
    /** The exact payment receipt this money goes back for, by CID and hash. */
    refunds: { cid: string; sha256: string };
    /** Why it goes back, in the words of whoever returns it. */
    reason: string;
    network: Network;
    txHash: string;
    amount: string;
    asset: 'XLM';
    from: string;
    to: string;
}

/** An anchored record and what `nirium verify` said about it. */
export interface Anchored<T> { cid: string; sha256: string; record: T; ok: boolean; signer: string | null }

/** A successful XLM payment into an account, read from Horizon, oldest first. */
export interface Transfer { txHash: string; from: string; to: string; amount: string; memoHash: string | null }

export interface Result {
    paid: string;
    /** Everything the ledger shows going back with this receipt's hash as memo, with or without a record. */
    refunded: string;
    kept: string;
    errors: string[];
}

const UNIT = 10_000_000n;

export function toStroops(amount: string): bigint {
    const m = /^(\d+)(?:\.(\d{1,7}))?$/.exec(amount);
    if (!m) throw new Error(`Not an amount: ${amount}`);
    return BigInt(m[1]!) * UNIT + BigInt((m[2] ?? '').padEnd(7, '0'));
}

export function fromStroops(v: bigint): string {
    const cents = (v % UNIT).toString().padStart(7, '0').replace(/0+$/, '').padEnd(2, '0');
    return `${v / UNIT}.${cents}`;
}

/**
 * @param received XLM into the account that was paid (to find the original payment)
 * @param returned XLM into the account that paid (to find what went back)
 */
export function checkRefund(original: Anchored<Payment>, refund: Anchored<Refund>, received: Transfer[], returned: Transfer[]): Result {
    const errors: string[] = [];
    const p = original.record;
    const r = refund.record;

    // The payer usually signs the payment receipt, but the seller can too: either side of that payment.
    if (!original.ok || (original.signer !== p.from && original.signer !== p.to)) errors.push('The payment receipt does not verify with a key of that payment.');
    if (!refund.ok || refund.signer !== p.to) errors.push('The refund does not verify with the key of whoever was paid.');
    if (r.refunds.cid !== original.cid || r.refunds.sha256 !== original.sha256) errors.push('The refund is for another receipt.');
    if (r.network !== p.network) errors.push('The refund is from another network.');
    if (r.from !== p.to || r.to !== p.from || r.asset !== p.asset) errors.push('The refund does not go back the way the payment came.');
    if (!r.reason?.trim()) errors.push('The refund gives no reason.');

    const paid = received.find((t) => t.txHash === p.txHash && t.from === p.from && t.to === p.to);
    if (!paid || toStroops(paid.amount) !== toStroops(p.amount)) errors.push('The ledger does not show the payment the receipt describes.');

    const back = returned.filter((t) => t.from === p.to && t.to === p.from && t.memoHash === original.sha256);
    const mine = back.find((t) => t.txHash === r.txHash);
    if (!mine) errors.push('The ledger does not show this refund for that receipt.');
    else if (toStroops(mine.amount) !== toStroops(r.amount)) errors.push('The refund states another amount than the ledger.');

    const total = paid ? toStroops(paid.amount) : 0n;
    const refunded = back.reduce((sum, t) => sum + toStroops(t.amount), 0n);
    if (refunded > total) errors.push('More went back than was paid.');

    return { paid: fromStroops(total), refunded: fromStroops(refunded), kept: fromStroops(total > refunded ? total - refunded : 0n), errors };
}
