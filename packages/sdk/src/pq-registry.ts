// Shared lookup for post-quantum key registrations on a Stellar account.
// Not exported from the package index: pq.ts (ML-DSA-65, `nirium-pq-v1`) and
// pq-slh.ts (SLH-DSA, `nirium-slh-v1`) wrap it with their own public API.

import { StrKey } from '@stellar/stellar-sdk';

export type HorizonOpts = { horizonUrl?: string; maxPages?: number; fetchImpl?: typeof fetch };

export interface DataEntryRegistration {
    account: string;
    /** The manage_data value, hex. */
    valueHex: string;
    txHash: string;
    registeredAt: string;
}

/**
 * Oldest successful manage_data that set `name` to a non-empty value, done by
 * the account itself (failed transactions, other accounts' operations and
 * deletions are skipped). Null if none. Throws if Horizon fails or the history
 * is longer than `maxPages` pages of 200 operations, because then it cannot tell.
 */
export async function findFirstDataEntry(account: string, name: string, opts: HorizonOpts, label: string): Promise<DataEntryRegistration | null> {
    if (!StrKey.isValidEd25519PublicKey(account)) throw new Error(`${label}: account must be a G... address`);
    const base = (opts.horizonUrl ?? 'https://horizon.stellar.org').replace(/\/+$/, '');
    const doFetch = opts.fetchImpl ?? fetch;
    const maxPages = opts.maxPages ?? 25;
    let url: string | undefined = `${base}/accounts/${account}/operations?order=asc&limit=200`;
    for (let page = 0; url && page < maxPages; page++) {
        const res = await doFetch(url);
        if (res.status === 404) return null;
        if (!res.ok) throw new Error(`Horizon ${res.status} for ${url}`);
        const body = (await res.json()) as { _embedded?: { records?: any[] }; _links?: { next?: { href?: string } } };
        const records = body._embedded?.records ?? [];
        for (const op of records) {
            if (op.type === 'manage_data' && op.name === name && typeof op.value === 'string' && op.value !== ''
                && op.transaction_successful !== false && op.source_account === account) {
                return {
                    account,
                    valueHex: Buffer.from(op.value, 'base64').toString('hex'),
                    txHash: op.transaction_hash,
                    registeredAt: op.created_at,
                };
            }
        }
        if (records.length < 200) return null;
        url = body._links?.next?.href;
    }
    throw new Error(`${label}: history of ${account} is longer than ${maxPages} pages; cannot tell which key was first`);
}
