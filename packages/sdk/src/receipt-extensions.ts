// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nirium Protocol Contributors

import { createHash } from 'node:crypto';
import { canonicalJson } from './private-records';
import { checkPayToProof, type PayToProofOptions } from './payto-proof';
import type {
    X402DecisionCode, X402DecisionEvidence, X402PolicyContext, X402PolicyDecision, X402PolicyHook, X402PolicyRecord,
} from './x402-policy';

/**
 * Receipt extensions v1 (docs/receipt-extensions-v1.md): records for Audit Trail that join a policy
 * decision with the payment it allowed, say why a payment was refused, and bind what the seller signed
 * and what the buyer received.
 *
 * Audit Trail records on Stellar are free-form, so a record that follows this format says so in
 * `ext`. Verifiers check these fields only when it is there; every other record is left alone.
 */
export const RECEIPT_EXTENSIONS = 'nirium-receipt-extensions-v1';

const HEX64 = /^[0-9a-f]{64}$/;
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const HOST = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/;
const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const isHex64 = (v: unknown): v is string => isStr(v) && HEX64.test(v);
const isPlain = (v: unknown): v is Record<string, any> => v !== null && typeof v === 'object' && !Array.isArray(v);
// Any JSON value as text: `${v}` throws on an object like {"toString": 1}.
const show = (v: unknown): string | undefined => (typeof v === 'string' ? v : JSON.stringify(v));
const onlyKeys = (o: object, allowed: string[]) => Object.keys(o).every((k) => allowed.includes(k));
const sha256 = (v: string | Uint8Array) => createHash('sha256').update(v).digest('hex');

export interface X402AttemptFields {
    /** Atomic units, decimal string. */
    amount: string;
    /** Token contract (C...). */
    asset: string;
    from: string;
    /** CAIP-2, e.g. stellar:pubnet. */
    network: string;
    /** Nonce of the Soroban authorization, decimal string. */
    nonce: string;
    /** The paid URL. */
    resource: string;
    to: string;
}
const ATTEMPT_FIELDS = ['amount', 'asset', 'from', 'network', 'nonce', 'resource', 'to'] as const;

/** One id for one payment attempt: the same in the decision receipt and in the payment receipt. */
export function x402AttemptId(fields: X402AttemptFields): string {
    const picked: Record<string, string> = {};
    for (const k of ATTEMPT_FIELDS) {
        if (!isStr(fields?.[k])) throw new TypeError(`attempt: ${k} must be a non-empty string`);
        picked[k] = fields[k];
    }
    return sha256(canonicalJson(picked));
}

/** Closed list of refusal codes, each with the outcomes it goes with. */
export const X402_DECISION_CODES: Readonly<Record<X402DecisionCode, readonly ('DENY' | 'WAIT')[]>> = Object.freeze({
    ASSET_NOT_ALLOWED: ['DENY'],
    PAYTO_NOT_ALLOWED: ['DENY'],
    PAYTO_MISMATCH: ['DENY'],
    FEE_PAYER_NOT_ALLOWED: ['DENY'],
    AMOUNT_OVER_LIMIT: ['DENY'],
    NEEDS_APPROVAL: ['WAIT'],
    OTHER: ['DENY', 'WAIT'],
} as const);

/** Why a code/evidence pair is malformed, or null when it is fine. */
export function x402DecisionCodeProblem(outcome: unknown, code: unknown, evidence?: unknown): string | null {
    if (code === undefined) return evidence === undefined ? null : 'decision.evidence without decision.code';
    const outcomes = isStr(code) && Object.hasOwn(X402_DECISION_CODES, code) ? X402_DECISION_CODES[code as X402DecisionCode] : undefined;
    if (!outcomes) return `unknown decision.code ${JSON.stringify(code)}`;
    if (!(outcomes as readonly unknown[]).includes(outcome)) return `decision.code ${code} does not go with outcome ${show(outcome)}`;
    if (code !== 'PAYTO_MISMATCH') return evidence === undefined ? null : `decision.evidence only goes with PAYTO_MISMATCH, not ${code}`;
    if (!isPlain(evidence)) return 'PAYTO_MISMATCH needs decision.evidence';
    if (!onlyKeys(evidence, ['check', 'fetchedAt', 'host', 'source'])) return 'decision.evidence has unknown fields';
    if (evidence.check !== 'x402payto1') return `decision.evidence.check must be x402payto1, got ${JSON.stringify(evidence.check)}`;
    if (!isStr(evidence.fetchedAt) || !ISO_UTC.test(evidence.fetchedAt) || Number.isNaN(Date.parse(evidence.fetchedAt))) return 'decision.evidence.fetchedAt must be an ISO-8601 UTC time';
    if (!isStr(evidence.host) || !HOST.test(evidence.host)) return 'decision.evidence.host must be a lowercase host name';
    if (evidence.source !== 'dns' && evidence.source !== 'site') return 'decision.evidence.source must be dns or site';
    return null;
}

// ---- The seller's own receipt (x402 Offer and Receipt extension) --------------------------------

export interface SellerReceipt {
    format: 'jws' | 'eip712';
    /** eip712 only; a jws carries its payload inside `signature`. */
    payload?: Record<string, unknown>;
    signature: string;
}

/** The seller's signed receipt in a paid response, or undefined when the seller sends none. */
export function sellerReceiptOf(response: { headers: { get(name: string): string | null } }): SellerReceipt | undefined {
    const header = response.headers.get('PAYMENT-RESPONSE') ?? response.headers.get('X-PAYMENT-RESPONSE');
    if (!header) return undefined;
    try {
        const settle = JSON.parse(Buffer.from(header, 'base64').toString('utf8'));
        const receipt = settle?.extensions?.['offer-receipt']?.info?.receipt;
        return isPlain(receipt) ? (receipt as SellerReceipt) : undefined;
    } catch {
        return undefined;
    }
}

/** Reads the signed payload, or throws. The seller's signature is NOT checked (@x402/extensions does that). */
export function sellerReceiptPayload(receipt: unknown): Record<string, any> {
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

// ---- Building the records -----------------------------------------------------------------------

function attemptFieldsOf(ctx: X402PolicyContext): X402AttemptFields {
    const a = ctx.authorization;
    return { amount: a.amount, asset: a.contractId, from: a.from, network: ctx.requirements.network, nonce: a.nonce, resource: ctx.url, to: a.to };
}

// The node hashes JSON.stringify(record), so the record is built in canonical key order: then that
// hash is also the RFC 8785 one, and any language can recompute it.
function canonicalRecord(record: Record<string, unknown>): Record<string, unknown> {
    const text = canonicalJson(record);
    const out = JSON.parse(text);
    if (JSON.stringify(out) !== text) throw new Error('record has integer-like keys, which JavaScript reorders: rename them');
    return out;
}

/**
 * Record of one policy decision, from what `policy.onDecision` receives. Pass it to
 * `anchorAuditRecord({ record, signer })`. A refused payment signs nothing and leaves nothing on the
 * ledger, so this record is what is left of it.
 */
export function x402DecisionRecord(
    entry: X402PolicyRecord,
    { purpose }: { purpose?: Record<string, unknown> } = {},
): Record<string, unknown> {
    const ctx = entry.context;
    if (!ctx) throw new Error(`x402DecisionRecord: a ${entry.outcome} with no context names no payment`);
    const fields = attemptFieldsOf(ctx);
    const d = entry.decision;
    const decision: Record<string, unknown> = { outcome: entry.outcome };
    if (d?.policyVersion) decision.policyVersion = d.policyVersion;
    const reason = d?.reason ?? entry.error;
    if (reason) decision.reason = reason;
    if (entry.outcome === 'DENY' || entry.outcome === 'WAIT') {
        const problem = x402DecisionCodeProblem(entry.outcome, d?.code, d?.evidence);
        if (problem) throw new Error(`x402DecisionRecord: ${problem}`);
        if (d?.code) decision.code = d.code;
        if (d?.evidence) decision.evidence = { ...d.evidence };
    }
    return canonicalRecord({
        ext: RECEIPT_EXTENSIONS,
        decision,
        intent: { ...fields, attempt: x402AttemptId(fields), contextHash: ctx.contextHash, method: ctx.method, payloadHash: ctx.authorization.payloadHash },
        ...(purpose ? { purpose } : {}),
    });
}

export interface X402PaymentRecordOptions {
    /** The context of the payment, from the `SIGNED` record `policy.onDecision` receives. */
    context: X402PolicyContext;
    /** Hash of the settled transaction, 64 hex chars. */
    tx: string;
    /** The seller's signed receipt (`sellerReceiptOf(response)`). Its digest goes in the record; keep the receipt. */
    sellerReceipt?: SellerReceipt;
    /** The body you received, exactly. Its sha256 goes in the record; keep the body. */
    responseBody?: string | Uint8Array | ArrayBuffer;
    /** What the payment was for. */
    purpose?: Record<string, unknown>;
}

/**
 * Record of one settled x402 payment, with the same `attempt` as its decision record. The signer
 * declares it: whether the transaction exists and moved this amount is read on the ledger.
 */
export function x402PaymentRecord({ context, tx, sellerReceipt, responseBody, purpose }: X402PaymentRecordOptions): Record<string, unknown> {
    const hash = String(tx).toLowerCase();
    if (!HEX64.test(hash)) throw new Error('x402PaymentRecord: tx must be a transaction hash, 64 hex chars');
    const fields = attemptFieldsOf(context);
    const payment = { ...fields, attempt: x402AttemptId(fields), tx: hash };
    const record: Record<string, unknown> = { ext: RECEIPT_EXTENSIONS, payment };
    if (sellerReceipt !== undefined) {
        const conflicts = sellerReceiptConflicts(sellerReceiptPayload(sellerReceipt), payment);
        if (conflicts.length) throw new Error(`x402PaymentRecord: the seller's receipt is for another payment: ${conflicts.join('; ')}`);
        record.seller = { format: sellerReceipt.format, sha256: sha256(canonicalJson(sellerReceipt)) };
    }
    if (responseBody !== undefined) record.response = { sha256: sha256(bodyBytes(responseBody)) };
    if (purpose) record.purpose = purpose;
    return canonicalRecord(record);
}

function bodyBytes(b: unknown): string | Uint8Array {
    if (typeof b === 'string' || b instanceof Uint8Array) return b;
    if (Object.prototype.toString.call(b) === '[object ArrayBuffer]') return new Uint8Array(b as ArrayBuffer);
    throw new TypeError('responseBody must be a string, a Uint8Array or an ArrayBuffer');
}

// ---- Checking them ------------------------------------------------------------------------------

export interface ReceiptExtensionCheck { name: string; ok: boolean; detail: string }
export interface ReceiptExtensionResult {
    /** false: the record does not use this format, so nothing was checked. */
    present: boolean;
    ok: boolean;
    checks: ReceiptExtensionCheck[];
}

/**
 * Checks the extensions of an anchored record. It does not check the signature or the CID: run
 * `nirium verify` for those. Give it the seller's receipt and the body to check their digests;
 * without them the result says those two were not checked.
 */
export function checkReceiptExtensions(
    record: unknown,
    { sellerReceipt, responseBody }: { sellerReceipt?: unknown; responseBody?: string | Uint8Array | ArrayBuffer } = {},
): ReceiptExtensionResult {
    const checks: ReceiptExtensionCheck[] = [];
    if (!isPlain(record) || record.ext !== RECEIPT_EXTENSIONS) return { present: false, ok: true, checks };
    const add = (name: string, ok: boolean, detail = '') => checks.push({ name, ok, detail });
    const attempt = (o: unknown): string => { try { return x402AttemptId(o as X402AttemptFields); } catch (e: any) { return `(${e.message})`; } };

    let canonical = false;
    let why = 'keys are not in canonical order';
    try { canonical = canonicalJson(record) === JSON.stringify(record); } catch (e: any) { why = e.message; }
    add('record is in canonical form (RFC 8785)', canonical, canonical ? '' : why);

    const { payment, intent, decision, seller, response } = record;
    const isPayment = isPlain(payment) && intent === undefined && decision === undefined;
    const isDecision = isPlain(intent) && isPlain(decision) && payment === undefined;
    add('record is one payment or one decision', isPayment || isDecision);
    if (isDecision) {
        add('intent.attempt == attempt(intent)', intent.attempt === attempt(intent), `record=${show(intent.attempt)} computed=${attempt(intent)}`);
        const problem = x402DecisionCodeProblem(decision.outcome, decision.code, decision.evidence);
        add('decision.code is known and matches the outcome', problem === null, problem ?? '');
    }
    if (isPayment) {
        add('payment.attempt == attempt(payment)', payment.attempt === attempt(payment), `record=${show(payment.attempt)} computed=${attempt(payment)}`);
        add('payment.tx is a transaction hash', isHex64(payment.tx));
    }
    if (seller !== undefined) {
        const shape = isPayment && isPlain(seller) && onlyKeys(seller, ['format', 'sha256'])
            && (seller.format === 'jws' || seller.format === 'eip712') && isHex64(seller.sha256);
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
        const shape = isPayment && isPlain(response) && onlyKeys(response, ['sha256']) && isHex64(response.sha256);
        add('response is { sha256: 64 hex }, on a payment', shape);
        if (shape && responseBody === undefined) add('response body hash (NOT checked: the body was not provided)', true, 'present, not checked');
        else if (shape) add('sha256(response body) == response.sha256', sha256(bodyBytes(responseBody)) === response.sha256);
    }
    return { present: true, ok: checks.every((c) => c.ok), checks };
}

// ---- Payout proofs in the policy ----------------------------------------------------------------

/**
 * Wraps a policy so that a payTo that contradicts the seller's published payout proofs is refused:
 * DENY PAYTO_MISMATCH, with what was read, where and when. Opt-in. Your policy answers first and its
 * DENY stands; every outcome other than `mismatch` (no proof published, DNS down) leaves your
 * policy's answer as it was. The lookups run inside the policy's own deadline (`timeoutMs`).
 */
export function withPayToProof(policy: X402PolicyHook, options: Omit<PayToProofOptions, 'signal'> = {}): X402PolicyHook {
    if (!policy || typeof policy.evaluate !== 'function') throw new Error('withPayToProof: `policy.evaluate` must be a function.');
    const wrapped: X402PolicyHook = {
        timeoutMs: policy.timeoutMs,
        requireExpiry: policy.requireExpiry,
        async evaluate(ctx, opts): Promise<X402PolicyDecision> {
            const answer = await policy.evaluate(ctx, opts);
            if (answer?.decision !== 'ALLOW' && answer?.decision !== 'WAIT') return answer;
            const proof = await checkPayToProof(
                { url: ctx.url, payTo: ctx.authorization.to, network: ctx.requirements.network },
                { ...options, signal: opts.signal },
            );
            if (proof.outcome !== 'mismatch' || !proof.source) return answer;
            const evidence: X402DecisionEvidence = { check: 'x402payto1', fetchedAt: proof.fetchedAt, host: proof.host, source: proof.source };
            return {
                decision: 'DENY', code: 'PAYTO_MISMATCH', evidence,
                reason: `payTo is not in the payout proofs ${proof.host} publishes (${proof.source === 'dns' ? 'DNS' : 'well-known file'})`,
                ...(answer.policyVersion ? { policyVersion: answer.policyVersion } : {}),
            };
        },
    };
    if (policy.currentVersion) wrapped.currentVersion = (ctx, opts) => policy.currentVersion!(ctx, opts);
    if (policy.onDecision) wrapped.onDecision = (record) => policy.onDecision!(record);
    if (policy.now) wrapped.now = () => policy.now!();
    return wrapped;
}
