/** One invoice paid in several parts: what arrived comes from the ledger, never from what a receipt says. */

export type Network = 'stellar:testnet' | 'stellar:pubnet';

export interface Invoice {
    schema: 'example.invoice.v1';
    invoice: string;
    total: string;
    asset: 'XLM';
    seller: string;
    buyer: string;
    /** Missing means testnet. */
    network?: Network;
}

export interface PartPayment {
    schema: 'example.invoice-payment.v1';
    invoice: string;
    /** The exact invoice this payment is for, by CID and hash. */
    pays: { cid: string; sha256: string };
    part: number;
    network: Network;
    txHash: string;
    amount: string;
    asset: 'XLM';
    from: string;
    to: string;
    /** What the payer says is still pending after this part. Checked against the ledger. */
    remainingAfter: string;
}

/** An anchored record and what `nirium verify` said about it. */
export interface Anchored<T> { cid: string; sha256: string; record: T; ok: boolean; signer: string | null }

/** A successful XLM payment into the seller's account, read from Horizon, oldest first. */
export interface Transfer { txHash: string; from: string; to: string; amount: string; memoHash: string | null }

export interface Settlement {
    total: string;
    paid: string;
    pending: string;
    overpaid: string;
    parts: { txHash: string; amount: string; receipt: string | null }[];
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

export function settle(invoice: Anchored<Invoice>, receipts: Anchored<PartPayment>[], transfers: Transfer[]): Settlement {
    const errors: string[] = [];
    const inv = invoice.record;
    if (!invoice.ok || invoice.signer !== inv.seller) errors.push('The invoice does not verify with the key of the seller.');

    // A payment counts when it goes from the buyer to the seller and its memo is the hash of this invoice.
    const mine = transfers.filter((t) => t.to === inv.seller && t.from === inv.buyer && t.memoHash === invoice.sha256);

    const byTx = new Map<string, Anchored<PartPayment>>();
    for (const r of receipts) {
        const p = r.record;
        const name = `Receipt ${r.cid}`;
        if (!r.ok || r.signer !== inv.buyer) errors.push(`${name} does not verify with the key of the payer.`);
        else if (p.network !== (inv.network ?? 'stellar:testnet')) errors.push(`${name} is from another network.`);
        else if (p.pays.cid !== invoice.cid || p.pays.sha256 !== invoice.sha256) errors.push(`${name} is for another invoice.`);
        else if (byTx.has(p.txHash)) errors.push(`${name} repeats a payment that already has a receipt.`);
        else if (!mine.some((t) => t.txHash === p.txHash)) errors.push(`${name} names a payment the ledger does not show for this invoice.`);
        else byTx.set(p.txHash, r);
    }

    const total = toStroops(inv.total);
    let paid = 0n;
    const parts = mine.map((t) => {
        paid += toStroops(t.amount);
        const r = byTx.get(t.txHash);
        if (r) {
            const p = r.record;
            if (toStroops(p.amount) !== toStroops(t.amount)) errors.push(`Receipt ${r.cid} states another amount than the ledger.`);
            const left = total > paid ? total - paid : 0n;
            if (toStroops(p.remainingAfter) !== left) errors.push(`Receipt ${r.cid} states ${p.remainingAfter} pending; the ledger gives ${fromStroops(left)}.`);
        }
        return { txHash: t.txHash, amount: fromStroops(toStroops(t.amount)), receipt: r?.cid ?? null };
    });

    return {
        total: fromStroops(total),
        paid: fromStroops(paid),
        pending: fromStroops(total > paid ? total - paid : 0n),
        overpaid: fromStroops(paid > total ? paid - total : 0n),
        parts,
        errors,
    };
}
