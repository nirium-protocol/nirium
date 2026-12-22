// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nirium Protocol Contributors

import { createHash, createHmac, randomBytes } from 'node:crypto';

/**
 * Private records: anchor a record without publishing it, and without making it guessable.
 *
 * `anchorAuditRecord({ record })` pins the record itself to IPFS, where anyone can read it.
 * For anything private (a loan, a customer, an approval) keep the record yourself and
 * anchor only its hash: `anchorAuditRecord({ hash: sealed.sha256, signer })`.
 *
 * A bare hash is not enough when the record has few possible values: the hash of
 * `{ "loan": "L-1", "amount": 5000 }` can be found by trying amounts. `sealRecord()`
 * adds a random 256-bit nonce, so the hash says nothing until you share the record.
 * It can also chain records (`seq` + `prev`), so an edit to an earlier record shows up
 * in every record after it, and `hmacRef()` keeps payment references and other ids
 * out of the record in a form only the key holder can match.
 *
 * The chained, nonce-salted, HMAC'd shape follows the pattern Shamba Records'
 * Microvault shipped in its own record pinning (microvault#262). Written here from scratch.
 */

export const PRIVATE_RECORD_VERSION = 'nirium-private-record-v1';

export interface PrivateRecord {
    v: typeof PRIVATE_RECORD_VERSION;
    /** Position in the chain, starting at 0. null for a record that is not chained. */
    seq: number | null;
    /** sha256 of the previous record in the chain. null for seq 0 and for unchained records. */
    prev: string | null;
    /** 64 hex chars (32 random bytes). Makes the hash impossible to guess from the body. */
    nonce: string;
    body: Record<string, unknown>;
}

export interface SealedRecord {
    /** Keep this. Anyone who checks the anchor needs these exact bytes, or this object. */
    record: PrivateRecord;
    /** sha256 hex of the canonical record. Anchor this with `anchorAuditRecord({ hash })`. */
    sha256: string;
}

export interface SealOptions {
    /** The record this one follows. Starts or continues a chain. */
    after?: SealedRecord;
    /** Start a chain at seq 0 (ignored when `after` is given). */
    chain?: boolean;
    /** Fixed nonce, 64 hex chars. Only for tests and fixtures: real records need a random one. */
    nonce?: string;
}

const HEX64 = /^[0-9a-f]{64}$/;
const LONE_SURROGATE = /\p{Cs}/u;

/**
 * Deterministic JSON: object keys sorted, no whitespace. Refuses values JSON cannot
 * carry exactly (undefined, functions, bigint, NaN, Infinity, lone surrogates, objects
 * that are not plain, like a Date), so the same record always gives the same bytes.
 * The output is RFC 8785 (JCS), tested against its published vectors (vectors/jcs).
 */
export function canonicalJson(value: unknown): string {
    if (value === null) return 'null';
    switch (typeof value) {
        case 'string':
            if (LONE_SURROGATE.test(value)) throw new Error('canonicalJson: string has a lone surrogate');
            return JSON.stringify(value);
        case 'boolean':
            return JSON.stringify(value);
        case 'number':
            if (!Number.isFinite(value)) throw new Error('canonicalJson: numbers must be finite');
            return JSON.stringify(value);
        case 'object': {
            // Array.from, not map: map skips holes and would write `[,1]`.
            if (Array.isArray(value)) return `[${Array.from(value, (v) => canonicalJson(v)).join(',')}]`;
            const proto = Object.getPrototypeOf(value);
            if (proto !== null && Object.getPrototypeOf(proto) !== null) throw new Error('canonicalJson: only plain objects and arrays');
            const obj = value as Record<string, unknown>;
            const keys = Object.keys(obj).sort();
            return `{${keys.map((k) => {
                if (obj[k] === undefined) throw new Error(`canonicalJson: "${k}" is undefined`);
                return `${canonicalJson(k)}:${canonicalJson(obj[k])}`;
            }).join(',')}}`;
        }
        default:
            throw new Error(`canonicalJson: ${typeof value} is not JSON`);
    }
}

/** sha256 hex of the canonical record. */
export function privateRecordSha256(record: PrivateRecord): string {
    return createHash('sha256').update(canonicalJson(record), 'utf8').digest('hex');
}

/**
 * Wrap `body` in a private record with a fresh random nonce, and return it with its hash.
 * Pass `after` to chain it to the previous record, or `chain: true` to start a chain.
 */
export function sealRecord(body: Record<string, unknown>, options: SealOptions = {}): SealedRecord {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('sealRecord: body must be an object');
    const nonce = options.nonce ?? randomBytes(32).toString('hex');
    if (!HEX64.test(nonce)) throw new Error('sealRecord: nonce must be 64 lowercase hex chars');
    let seq: number | null = null;
    let prev: string | null = null;
    if (options.after) {
        const before = options.after;
        if (before.record.seq === null) throw new Error('sealRecord: `after` is not part of a chain');
        if (privateRecordSha256(before.record) !== before.sha256) throw new Error('sealRecord: `after` does not match its own sha256');
        seq = before.record.seq + 1;
        prev = before.sha256;
    } else if (options.chain) {
        seq = 0;
    }
    const record: PrivateRecord = { v: PRIVATE_RECORD_VERSION, seq, prev, nonce, body };
    return { record, sha256: privateRecordSha256(record) };
}

export interface ChainProblem {
    /** Index in the array you passed. */
    index: number;
    reason: string;
}

export interface ChainCheck {
    ok: boolean;
    /** Every link that does not hold. An edit to one record also breaks the link after it. */
    problems: ChainProblem[];
}

/**
 * Check a chain of private records, in order: versions, seq 0, 1, 2..., the first
 * `prev` is null and every other `prev` is the sha256 of the record before it.
 * Pass `expected` (the anchored hashes, in the same order) to also check that each
 * record is the one that was anchored.
 */
export function verifyRecordChain(records: PrivateRecord[], expected?: string[]): ChainCheck {
    const problems: ChainProblem[] = [];
    if (records.length === 0) problems.push({ index: 0, reason: 'empty chain' });
    if (expected && expected.length !== records.length) {
        problems.push({ index: 0, reason: `${records.length} records but ${expected.length} anchored hashes` });
    }
    let prevSha: string | null = null;
    records.forEach((r, i) => {
        if (r.v !== PRIVATE_RECORD_VERSION) problems.push({ index: i, reason: `unknown version ${String(r.v)}` });
        if (!HEX64.test(r.nonce)) problems.push({ index: i, reason: 'nonce is not 64 hex chars' });
        if (r.seq !== i) problems.push({ index: i, reason: `seq is ${r.seq}, expected ${i}` });
        if (r.prev !== prevSha) {
            problems.push({ index: i, reason: i === 0 ? 'first record must have prev null' : 'prev does not match the record before it' });
        }
        const sha = privateRecordSha256(r);
        if (expected && expected[i] !== undefined && expected[i].toLowerCase() !== sha) {
            problems.push({ index: i, reason: 'record does not match its anchored hash' });
        }
        prevSha = sha;
    });
    return { ok: problems.length === 0, problems };
}

/**
 * HMAC-SHA256 of a reference (a payment id, a phone number, an account) under a
 * scope (a loan id, a customer id). Put the result in the record instead of the raw
 * value: only the key holder can match it, and the same reference gives different
 * values in different scopes, so records cannot be linked across scopes.
 * The key must be at least 32 bytes and stay with you.
 */
export function hmacRef(key: Uint8Array | string, scope: string, ref: string): string {
    const k = typeof key === 'string' ? Buffer.from(key, 'utf8') : Buffer.from(key);
    if (k.length < 32) throw new Error('hmacRef: key must be at least 32 bytes');
    if (!scope) throw new Error('hmacRef: scope is required');
    return createHmac('sha256', k).update(`${scope}\u0000${ref}`, 'utf8').digest('hex');
}
