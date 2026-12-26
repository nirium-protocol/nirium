// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nirium Protocol Contributors

// Look-alike payees before signing (#526). Address poisoning: an attacker sends dust from an
// address with the same first and last characters as one the wallet already paid, and waits for it
// to be copied from the history as the next destination.
//
// This is not an allowlist: an address that resembles no known payee passes.

import { StrKey } from '@stellar/stellar-sdk';
import type { X402PolicyDecision, X402PolicyHook } from './x402-policy';

export interface PayeeLookalikeOptions {
    /** How many characters must match at the start and at the end. Default 4, from 1 to 27. */
    chars?: number;
}

const DEFAULT_CHARS = 4;
// A G... or C... address has 56 characters: from 28 on, both ends cover all of
// it and only the same address could match, so the check would never fire.
const MAX_CHARS = 27;

const isStellarAddress = (a: unknown): a is string => typeof a === 'string'
    && (StrKey.isValidEd25519PublicKey(a) || StrKey.isValidContract(a) || StrKey.isValidMed25519PublicKey(a));

function readArguments(knownPayees: Iterable<string>, options: PayeeLookalikeOptions): { known: string[]; chars: number } {
    const chars = options.chars ?? DEFAULT_CHARS;
    if (!Number.isInteger(chars) || chars < 1 || chars > MAX_CHARS) {
        throw new Error(`payee look-alike check: \`chars\` must be an integer from 1 to ${MAX_CHARS}, got ${String(chars)}.`);
    }
    const known = [...knownPayees];
    // A shortened or mistyped address would never match anything, silently.
    for (const a of known) {
        if (!isStellarAddress(a)) {
            throw new Error(`payee look-alike check: ${JSON.stringify(a)} is not a full Stellar address.`);
        }
    }
    return { known, chars };
}

const lookalikeOf = (payTo: string, known: readonly string[], chars: number): string | undefined =>
    known.includes(payTo)
        ? undefined
        : known.find((k) => k.slice(0, chars) === payTo.slice(0, chars) && k.slice(-chars) === payTo.slice(-chars));

/**
 * Returns the known payee that `payTo` imitates: same first and last `chars` characters, different
 * address. Returns undefined when `payTo` is itself a known payee or resembles none of them.
 *
 * undefined does not mean the address is trusted, only that it does not look like one you know.
 */
export function findLookalikePayee(
    payTo: string, knownPayees: Iterable<string>, options: PayeeLookalikeOptions = {},
): string | undefined {
    const { known, chars } = readArguments(knownPayees, options);
    return lookalikeOf(payTo, known, chars);
}

/**
 * Wraps a policy so that a payment to a look-alike of a known payee is refused before signing: DENY
 * with a reason that starts with `payee.lookalike` and names the address it imitates. Any other
 * payment goes to your policy unchanged.
 *
 * It runs before your policy, so an engine that reserves budget when it answers does not reserve
 * any for a payment refused here. `knownPayees` is read once, when the policy is wrapped; for a list
 * that grows, call `findLookalikePayee` inside your own `evaluate`.
 */
export function withPayeeLookalikeCheck(
    policy: X402PolicyHook, knownPayees: Iterable<string>, options: PayeeLookalikeOptions = {},
): X402PolicyHook {
    if (!policy || typeof policy.evaluate !== 'function') {
        throw new Error('withPayeeLookalikeCheck: `policy.evaluate` must be a function.');
    }
    const { known, chars } = readArguments(knownPayees, options);
    if (known.length === 0) throw new Error('withPayeeLookalikeCheck: `knownPayees` is empty, so nothing would be checked.');
    const wrapped: X402PolicyHook = {
        timeoutMs: policy.timeoutMs,
        requireExpiry: policy.requireExpiry,
        async evaluate(ctx, opts): Promise<X402PolicyDecision> {
            const payTo = ctx.authorization.to;
            const imitated = lookalikeOf(payTo, known, chars);
            if (imitated === undefined) return policy.evaluate(ctx, opts);
            return { decision: 'DENY', code: 'OTHER', reason: `payee.lookalike: ${payTo} imitates known payee ${imitated}` };
        },
    };
    if (policy.currentVersion) wrapped.currentVersion = (ctx, opts) => policy.currentVersion!(ctx, opts);
    if (policy.onDecision) wrapped.onDecision = (record) => policy.onDecision!(record);
    if (policy.now) wrapped.now = () => policy.now!();
    return wrapped;
}
