// ═══════════════════════════════════════════════════════════════
// Post-quantum signature for audit receipts (ML-DSA-65, NIST FIPS 204)
// ═══════════════════════════════════════════════════════════════
//
// A receipt is kept for years. Its ed25519 signature (`agent`) is what a
// large quantum computer could forge one day: someone could then produce a
// "receipt" for an old payment that says it was for something else.
//
// This module adds a second, optional signature over the SAME statement
// (`nirium-audit-v1:<content_sha256>`) with ML-DSA-65. It only protects the
// receipt. The payment itself is still signed with the account's ed25519
// key, which is up to the network (see Stellar's Quantum Preparedness Plan).
//
// A second signature alone is not enough: once ed25519 breaks, an attacker
// can also forge "this ML-DSA key is mine". So the payer registers the hash
// of their ML-DSA public key on their own Stellar account (manage_data
// `nirium-pq-v1`) while ed25519 is still safe, and the ledger dates it.
// findPqKeyRegistration() reads that date back from Horizon. A verifier
// should accept the post-quantum signature only if the key is the FIRST one
// the account ever registered, and it was registered before the receipt was
// anchored. Why the first: anyone holding the account's ed25519 key can add
// a `nirium-pq-v1` entry. Once ed25519 breaks, an attacker could register an
// ML-DSA key of their own and anchor a forged receipt after it. The first
// entry was written while ed25519 still held, so it is the one to trust.
// Removing or overwriting the entry later does not change which key was first.
//
// Nirium never sees the ML-DSA secret: keys are made and used in the payer's
// own process, the same as the ed25519 signer.
//
// @noble/post-quantum is ESM-only. It is loaded on first use (require(esm),
// Node >= 22.12, this package's engine), so importing the SDK does not load
// it and tools that cannot load ESM keep working.

import { createHash, randomBytes } from 'node:crypto';
import { Operation, StrKey, type xdr } from '@stellar/stellar-sdk';

export const PQ_ALG = 'ml-dsa-65' as const;
/** manage_data entry name that holds sha-256 of the ML-DSA-65 public key. */
export const PQ_REGISTRATION_KEY = 'nirium-pq-v1';

const PUBLIC_KEY_BYTES = 1952;
const SIGNATURE_BYTES = 3309;
const SEED_BYTES = 32;

type MlDsa = {
    keygen(seed?: Uint8Array): { publicKey: Uint8Array; secretKey: Uint8Array };
    sign(msg: Uint8Array, secretKey: Uint8Array): Uint8Array;
    verify(sig: Uint8Array, msg: Uint8Array, publicKey: Uint8Array): boolean;
};

let mlDsa65: MlDsa | undefined;
function loadMlDsa65(): MlDsa {
    if (!mlDsa65) {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        mlDsa65 = (require('@noble/post-quantum/ml-dsa.js') as { ml_dsa65: MlDsa }).ml_dsa65;
    }
    return mlDsa65;
}

/** The `pq` block that travels next to `agent` in a receipt. */
export interface PqAttestation {
    alg: typeof PQ_ALG;
    /** ML-DSA-65 public key, base64 (1,952 bytes). */
    key: string;
    /** ML-DSA-65 signature over `nirium-audit-v1:<content_sha256>`, base64 (3,309 bytes). */
    signature: string;
}

export interface PqKeyPair {
    /** 32-byte seed. Keep only this: it rebuilds the whole key pair. Never send it anywhere. */
    seed: Uint8Array;
    publicKey: Uint8Array;
    secretKey: Uint8Array;
}

/** New ML-DSA-65 key pair. Pass a 32-byte seed to rebuild one you already have. */
export function pqKeygen(seed?: Uint8Array): PqKeyPair {
    const s = seed ?? new Uint8Array(randomBytes(SEED_BYTES));
    if (s.length !== SEED_BYTES) throw new Error(`pqKeygen: seed must be ${SEED_BYTES} bytes`);
    const { publicKey, secretKey } = loadMlDsa65().keygen(s);
    return { seed: s, publicKey, secretKey };
}

/** sha-256 hex of the raw ML-DSA-65 public key. This is what gets registered on the account. */
export function pqKeyId(publicKey: Uint8Array | string): string {
    return createHash('sha256').update(toBytes(publicKey, 'publicKey')).digest('hex');
}

function statementFor(contentSha256: string): string {
    if (typeof contentSha256 !== 'string' || !/^[0-9a-fA-F]{64}$/.test(contentSha256)) {
        throw new Error('content_sha256 must be 64 hex chars');
    }
    return `nirium-audit-v1:${contentSha256.toLowerCase()}`;
}

/**
 * Sign `nirium-audit-v1:<content_sha256>` with ML-DSA-65: the same statement
 * the ed25519 `agent` signature covers. Get the hash from auditContentSha256().
 */
export function attestPq(contentSha256: string, keys: Pick<PqKeyPair, 'publicKey' | 'secretKey'>): PqAttestation {
    const msg = Buffer.from(statementFor(contentSha256), 'utf8');
    const signature = loadMlDsa65().sign(msg, keys.secretKey);
    return {
        alg: PQ_ALG,
        key: Buffer.from(keys.publicKey).toString('base64'),
        signature: Buffer.from(signature).toString('base64'),
    };
}

export type PqCheck = { ok: true } | { ok: false; error: string };

/**
 * Checks the ML-DSA-65 signature of a `pq` block against `content_sha256`.
 * It does not say whose key it is: use findPqKeyRegistration() for that.
 */
export function verifyPq(pq: unknown, contentSha256: string): PqCheck {
    if (typeof pq !== 'object' || pq === null || Array.isArray(pq)) {
        return { ok: false, error: '`pq` must be an object { alg, key, signature }' };
    }
    const { alg, key, signature } = pq as Record<string, unknown>;
    if (alg !== PQ_ALG) return { ok: false, error: `\`pq.alg\` must be "${PQ_ALG}"` };
    let pk: Buffer;
    let sig: Buffer;
    let statement: string;
    try {
        pk = toBytes(key, 'pq.key');
        sig = toBytes(signature, 'pq.signature');
        statement = statementFor(contentSha256);
    } catch (e) {
        return { ok: false, error: (e as Error).message };
    }
    if (pk.length !== PUBLIC_KEY_BYTES) return { ok: false, error: `\`pq.key\` must be ${PUBLIC_KEY_BYTES} bytes, got ${pk.length}` };
    if (sig.length !== SIGNATURE_BYTES) return { ok: false, error: `\`pq.signature\` must be ${SIGNATURE_BYTES} bytes, got ${sig.length}` };
    let good = false;
    try {
        good = loadMlDsa65().verify(sig, Buffer.from(statement, 'utf8'), pk);
    } catch {
        good = false;
    }
    return good ? { ok: true } : { ok: false, error: `\`pq.signature\` does not verify over "${statement}"` };
}

/**
 * The manage_data operation that registers the ML-DSA-65 key on the payer's
 * own account. Add it to a transaction the payer signs and pays for. The
 * entry locks one base reserve of the account's own XLM until it is removed.
 * Do it once: only the first key an account registers counts, so a later
 * registration of another key (even after losing the first) is not accepted.
 */
export function pqKeyRegistrationOperation(publicKey: Uint8Array | string): xdr.Operation {
    return Operation.manageData({ name: PQ_REGISTRATION_KEY, value: Buffer.from(pqKeyId(publicKey), 'hex') });
}

export interface PqKeyRegistration {
    account: string;
    /** sha-256 (hex) of the registered ML-DSA-65 public key. */
    keyId: string;
    /** Transaction that set `nirium-pq-v1` to this key id. */
    txHash: string;
    /** Ledger close time of that transaction (ISO 8601). Accept only receipts anchored after it. */
    registeredAt: string;
}

export interface PqKeyCheck {
    /**
     * `first`: this key is the first one the account registered.
     * `not-first`: the account registered a different key first; this one does not count.
     * `not-registered`: the account never registered a post-quantum key (or does not exist).
     */
    status: 'first' | 'not-first' | 'not-registered';
    /** The account's first registration, whatever key it holds. Null when `not-registered`. */
    first: PqKeyRegistration | null;
}

type HorizonOpts = { horizonUrl?: string; maxPages?: number; fetchImpl?: typeof fetch };

/**
 * The account's first post-quantum key registration: oldest successful
 * manage_data that set `nirium-pq-v1` to a value, done by the account itself
 * (failed transactions, other accounts' operations and deletions are skipped).
 * Null if the account never registered one. Throws if Horizon fails or the
 * history is longer than `maxPages` pages of 200 operations, because then it
 * cannot tell.
 */
export async function findFirstPqKeyRegistration(account: string, opts: HorizonOpts = {}): Promise<PqKeyRegistration | null> {
    if (!StrKey.isValidEd25519PublicKey(account)) throw new Error('findFirstPqKeyRegistration: account must be a G... address');
    const base = (opts.horizonUrl ?? 'https://horizon.stellar.org').replace(/\/+$/, '');
    const doFetch = opts.fetchImpl ?? fetch;
    const maxPages = opts.maxPages ?? 25;
    let url: string | undefined = `${base}/accounts/${account}/operations?order=asc&limit=200`;
    for (let page = 0; url && page < maxPages; page++) {
        const res = await doFetch(url);
        if (res.status === 404) return null;
        if (!res.ok) throw new Error(`Horizon ${res.status} for ${url}`);
        const body = (await res.json()) as { _embedded?: { records?: any[] }; _links?: { next?: { href?: string } } };
        const records = body?._embedded?.records;
        // Without the list nothing was read, which is not the same as "not registered".
        if (!Array.isArray(records)) throw new Error(`Horizon answered without a list of operations for ${url}`);
        for (const op of records) {
            if (op.type === 'manage_data' && op.name === PQ_REGISTRATION_KEY && typeof op.value === 'string' && op.value !== ''
                && op.transaction_successful !== false && op.source_account === account) {
                return {
                    account,
                    keyId: Buffer.from(op.value, 'base64').toString('hex'),
                    txHash: op.transaction_hash,
                    registeredAt: op.created_at,
                };
            }
        }
        if (records.length < 200) return null;
        url = body._links?.next?.href;
    }
    throw new Error(`findFirstPqKeyRegistration: history of ${account} is longer than ${maxPages} pages; cannot tell which key was first`);
}

/** Whether `publicKey` is the first post-quantum key `account` registered. */
export async function checkPqKeyRegistration(account: string, publicKey: Uint8Array | string, opts: HorizonOpts = {}): Promise<PqKeyCheck> {
    const keyId = pqKeyId(publicKey);
    const first = await findFirstPqKeyRegistration(account, opts);
    if (!first) return { status: 'not-registered', first: null };
    return { status: first.keyId === keyId ? 'first' : 'not-first', first };
}

/**
 * The registration of `publicKey` if it is the first post-quantum key the
 * account registered; null if the account registered another key first, or
 * none. Use checkPqKeyRegistration() to tell those two apart.
 */
export async function findPqKeyRegistration(
    account: string,
    publicKey: Uint8Array | string,
    opts: HorizonOpts = {},
): Promise<PqKeyRegistration | null> {
    if (!StrKey.isValidEd25519PublicKey(account)) throw new Error('findPqKeyRegistration: account must be a G... address');
    const r = await checkPqKeyRegistration(account, publicKey, opts);
    return r.status === 'first' ? r.first : null;
}

function toBytes(v: unknown, field: string): Buffer {
    if (v instanceof Uint8Array) return Buffer.from(v);
    if (typeof v !== 'string' || !v) throw new Error(`\`${field}\` must be base64 or bytes`);
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(v)) throw new Error(`\`${field}\` must be base64`);
    return Buffer.from(v, 'base64');
}
