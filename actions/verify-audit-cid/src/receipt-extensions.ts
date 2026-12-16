// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nirium Protocol Contributors

// Receipt extensions v1 (docs/receipt-extensions-v1.md): the checks of checkReceiptExtensions() in
// packages/sdk/src/receipt-extensions.ts, copied so this Action depends on nothing but itself.
// test/receipt-extensions.test.js runs the same vectors as the SDK.

import { createHash } from 'node:crypto';

export const RECEIPT_EXTENSIONS = 'nirium-receipt-extensions-v1';
const HEX64 = /^[0-9a-f]{64}$/;
const LONE_SURROGATE = /\p{Cs}/u;
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const HOST = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/;
const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const isPlain = (v: unknown): v is Record<string, any> => v !== null && typeof v === 'object' && !Array.isArray(v);
const onlyKeys = (o: object, allowed: string[]) => Object.keys(o).every((k) => allowed.includes(k));
const sha256 = (v: string | Uint8Array) => createHash('sha256').update(v).digest('hex');

function canonicalJson(value: unknown): string {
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

const ATTEMPT_FIELDS = ['amount', 'asset', 'from', 'network', 'nonce', 'resource', 'to'] as const;

function x402AttemptId(fields: any): string {
    const picked: Record<string, string> = {};
    for (const k of ATTEMPT_FIELDS) {
        if (!isStr(fields?.[k])) throw new TypeError(`attempt: ${k} must be a non-empty string`);
        picked[k] = fields[k];
    }
    return sha256(canonicalJson(picked));
}

const X402_DECISION_CODES: Readonly<Record<string, readonly string[]>> = Object.freeze({
    ASSET_NOT_ALLOWED: ['DENY'],
    PAYTO_NOT_ALLOWED: ['DENY'],
    PAYTO_MISMATCH: ['DENY'],
    FEE_PAYER_NOT_ALLOWED: ['DENY'],
    AMOUNT_OVER_LIMIT: ['DENY'],
    NEEDS_APPROVAL: ['WAIT'],
    OTHER: ['DENY', 'WAIT'],
} as const);

function x402DecisionCodeProblem(outcome: unknown, code: unknown, evidence?: unknown): string | null {
    if (code === undefined) return evidence === undefined ? null : 'decision.evidence without decision.code';
    const outcomes = isStr(code) && Object.hasOwn(X402_DECISION_CODES, code) ? X402_DECISION_CODES[code] : undefined;
    if (!outcomes) return `unknown decision.code ${JSON.stringify(code)}`;
    if (!(outcomes as readonly unknown[]).includes(outcome)) return `decision.code ${code} does not go with outcome ${outcome}`;
    if (code !== 'PAYTO_MISMATCH') return evidence === undefined ? null : `decision.evidence only goes with PAYTO_MISMATCH, not ${code}`;
    if (!isPlain(evidence)) return 'PAYTO_MISMATCH needs decision.evidence';
    if (!onlyKeys(evidence, ['check', 'fetchedAt', 'host', 'source'])) return 'decision.evidence has unknown fields';
    if (evidence.check !== 'x402payto1') return `decision.evidence.check must be x402payto1, got ${JSON.stringify(evidence.check)}`;
    if (!ISO_UTC.test(String(evidence.fetchedAt)) || Number.isNaN(Date.parse(evidence.fetchedAt))) return 'decision.evidence.fetchedAt must be an ISO-8601 UTC time';
    if (!HOST.test(String(evidence.host))) return 'decision.evidence.host must be a lowercase host name';
    if (evidence.source !== 'dns' && evidence.source !== 'site') return 'decision.evidence.source must be dns or site';
    return null;
}

function sellerReceiptPayload(receipt: unknown): Record<string, any> {
    if (!isPlain(receipt)) throw new Error('seller receipt is not an object');
    if (receipt.format === 'eip712') {
        if (!isPlain(receipt.payload)) throw new Error('eip712 receipt has no payload object');
        return receipt.payload;
    }
    if (receipt.format !== 'jws') throw new Error(`seller receipt format must be jws or eip712, got ${JSON.stringify(receipt.format)}`);
    const parts = typeof receipt.signature === 'string' ? receipt.signature.split('.') : [];
    if (parts.length !== 3 || !/^[A-Za-z0-9_-]+$/.test(parts[1])) throw new Error('jws receipt signature is not a compact JWS');
    if (receipt.payload !== undefined) throw new Error('jws receipt must not carry a separate payload');
    let payload: unknown;
    try {
        payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(parts[1], 'base64url')));
    } catch (e: any) {
        throw new Error(`jws payload unreadable (${e.message})`);
    }
    if (!isPlain(payload)) throw new Error('jws payload is not an object');
    return payload;
}

function sellerReceiptConflicts(payload: Record<string, any>, p: Record<string, any>): string[] {
    const out: string[] = [];
    if (payload.version !== 1) out.push(`payload.version ${JSON.stringify(payload.version)} is not 1`);
    if (payload.network !== p.network) out.push(`payload.network ${payload.network} != payment.network ${p.network}`);
    if (payload.payer !== p.from) out.push(`payload.payer ${payload.payer} != payment.from ${p.from}`);
    if (payload.resourceUrl !== p.resource) out.push(`payload.resourceUrl ${payload.resourceUrl} != payment.resource ${p.resource}`);
    if (isStr(payload.transaction) && payload.transaction.toLowerCase() !== p.tx) out.push(`payload.transaction ${payload.transaction} != payment.tx ${p.tx}`);
    return out;
}

function bodyBytes(b: unknown): string | Uint8Array {
    if (typeof b === 'string' || b instanceof Uint8Array) return b;
    if (Object.prototype.toString.call(b) === '[object ArrayBuffer]') return new Uint8Array(b as ArrayBuffer);
    throw new TypeError('responseBody must be a string, a Uint8Array or an ArrayBuffer');
}

export interface ReceiptExtensionCheck { name: string; ok: boolean; detail: string }
export interface ReceiptExtensionResult {
    /** false: the record does not use this format, so nothing was checked. */
    present: boolean;
    ok: boolean;
    checks: ReceiptExtensionCheck[];
}

export function checkReceiptExtensions(
    record: unknown,
    { sellerReceipt, responseBody }: { sellerReceipt?: unknown; responseBody?: string | Uint8Array | ArrayBuffer } = {},
): ReceiptExtensionResult {
    const checks: ReceiptExtensionCheck[] = [];
    if (!isPlain(record) || record.ext !== RECEIPT_EXTENSIONS) return { present: false, ok: true, checks };
    const add = (name: string, ok: boolean, detail = '') => checks.push({ name, ok, detail });
    const attempt = (o: unknown): string => { try { return x402AttemptId(o); } catch (e: any) { return `(${e.message})`; } };

    let canonical = false;
    let why = 'keys are not in canonical order';
    try { canonical = canonicalJson(record) === JSON.stringify(record); } catch (e: any) { why = e.message; }
    add('record is in canonical form (RFC 8785)', canonical, canonical ? '' : why);

    const { payment, intent, decision, seller, response } = record;
    const isPayment = isPlain(payment) && intent === undefined && decision === undefined;
    const isDecision = isPlain(intent) && isPlain(decision) && payment === undefined;
    add('record is one payment or one decision', isPayment || isDecision);
    if (isDecision) {
        add('intent.attempt == attempt(intent)', intent.attempt === attempt(intent), `record=${intent.attempt} computed=${attempt(intent)}`);
        const problem = x402DecisionCodeProblem(decision.outcome, decision.code, decision.evidence);
        add('decision.code is known and matches the outcome', problem === null, problem ?? '');
    }
    if (isPayment) {
        add('payment.attempt == attempt(payment)', payment.attempt === attempt(payment), `record=${payment.attempt} computed=${attempt(payment)}`);
        add('payment.tx is a transaction hash', HEX64.test(String(payment.tx)));
    }
    if (seller !== undefined) {
        const shape = isPayment && isPlain(seller) && onlyKeys(seller, ['format', 'sha256'])
            && (seller.format === 'jws' || seller.format === 'eip712') && HEX64.test(String(seller.sha256));
        add('seller is { format: jws|eip712, sha256: 64 hex }, on a payment', shape);
        if (shape && sellerReceipt === undefined) {
            add('seller receipt digest (NOT checked: the receipt was not provided)', true, 'present, not checked');
        } else if (shape) {
            let digest: string;
            try { digest = sha256(canonicalJson(sellerReceipt)); } catch (e: any) { digest = `(${e.message})`; }
            add('sha256(canonical(seller receipt)) == seller.sha256', digest === seller.sha256, `computed=${digest}`);
            add('seller receipt format == seller.format', (sellerReceipt as any)?.format === seller.format);
            let conflicts: string[];
            try { conflicts = sellerReceiptConflicts(sellerReceiptPayload(sellerReceipt), payment); } catch (e: any) { conflicts = [e.message]; }
            add('seller receipt payload matches this payment (seller signature NOT checked)', conflicts.length === 0, conflicts.join('; '));
        }
    }
    if (response !== undefined) {
        const shape = isPayment && isPlain(response) && onlyKeys(response, ['sha256']) && HEX64.test(String(response.sha256));
        add('response is { sha256: 64 hex }, on a payment', shape);
        if (shape && responseBody === undefined) add('response body hash (NOT checked: the body was not provided)', true, 'present, not checked');
        else if (shape) add('sha256(response body) == response.sha256', sha256(bodyBytes(responseBody)) === response.sha256);
    }
    return { present: true, ok: checks.every((c) => c.ok), checks };
}
