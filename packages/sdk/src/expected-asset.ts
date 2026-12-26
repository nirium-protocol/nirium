// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nirium Protocol Contributors

// Expected asset and network before signing (#527). The seller's 402 names the asset contract and the
// network. Anyone can issue a token whose symbol is USDC, so only the contract address on a given
// network says which token it is.

import { StrKey } from '@stellar/stellar-sdk';
import type { X402PolicyDecision, X402PolicyHook } from './x402-policy';

/** One asset contract on one network. */
export interface ExpectedAsset {
    /** CAIP-2 id, as in the 402: 'stellar:testnet' or 'stellar:pubnet'. */
    network: string;
    /** Contract address, C... */
    asset: string;
}

export type UnexpectedAssetReason = 'asset.unexpected' | 'network.unexpected';

// Contracts: https://developers.stellar.org/docs/build/agentic-payments/x402 ("Supported Assets").
// Issuers: https://www.circle.com/multi-chain-usdc/stellar (GBBD47IF...LLFLA5 on testnet,
// GA5ZSEJY...K4KZVN on mainnet). test/expected-asset.test.ts derives each contract from its issuer.
/** Circle's USDC on Stellar testnet. */
export const USDC_TESTNET: Readonly<ExpectedAsset> = Object.freeze({
    network: 'stellar:testnet', asset: 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA',
});
/** Circle's USDC on Stellar mainnet. */
export const USDC_PUBNET: Readonly<ExpectedAsset> = Object.freeze({
    network: 'stellar:pubnet', asset: 'CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75',
});

const DEFAULT_EXPECTED: readonly ExpectedAsset[] = [USDC_TESTNET, USDC_PUBNET];
const NETWORKS = [USDC_TESTNET.network, USDC_PUBNET.network];

function readExpected(expected: Iterable<ExpectedAsset>): ExpectedAsset[] {
    const list: ExpectedAsset[] = [];
    // An alias ('testnet') or a symbol ('USDC') would never match, and every payment would be refused.
    for (const e of expected) {
        if (!NETWORKS.includes(e?.network)) {
            throw new Error(`expected asset check: network must be one of ${NETWORKS.join(', ')}, got ${JSON.stringify(e?.network)}.`);
        }
        if (typeof e.asset !== 'string' || !StrKey.isValidContract(e.asset)) {
            throw new Error(`expected asset check: ${JSON.stringify(e.asset)} is not a contract address (C...).`);
        }
        list.push({ network: e.network, asset: e.asset });
    }
    if (list.length === 0) throw new Error('expected asset check: the list is empty, so every payment would be refused.');
    return list;
}

const reasonFor = (network: string, asset: string, expected: readonly ExpectedAsset[]): UnexpectedAssetReason | undefined => {
    const onNetwork = expected.filter((e) => e.network === network);
    if (onNetwork.length === 0) return 'network.unexpected';
    return onNetwork.some((e) => e.asset === asset) ? undefined : 'asset.unexpected';
};

/**
 * Says why a payment's asset is not on the list: `network.unexpected` when the list has nothing on that
 * network, `asset.unexpected` when it does but not this contract. Returns undefined when the pair is
 * listed. Default list: USDC on testnet and on mainnet.
 */
export function findUnexpectedAsset(
    payment: ExpectedAsset, expected: Iterable<ExpectedAsset> = DEFAULT_EXPECTED,
): UnexpectedAssetReason | undefined {
    return reasonFor(payment.network, payment.asset, readExpected(expected));
}

/**
 * Wraps a policy so that a payment in an asset or network you did not list is refused before signing:
 * DENY with a reason that starts with `asset.unexpected` or `network.unexpected`. A listed pair goes to
 * your policy unchanged.
 *
 * The default list accepts USDC on both networks. To keep an agent on one, pass only that pair:
 * `withExpectedAssetCheck(policy, [USDC_TESTNET])`.
 *
 * It runs before your policy, so an engine that reserves budget when it answers does not reserve any
 * for a payment refused here. The list is read once, when the policy is wrapped.
 */
export function withExpectedAssetCheck(
    policy: X402PolicyHook, expected: Iterable<ExpectedAsset> = DEFAULT_EXPECTED,
): X402PolicyHook {
    if (!policy || typeof policy.evaluate !== 'function') {
        throw new Error('withExpectedAssetCheck: `policy.evaluate` must be a function.');
    }
    const list = readExpected(expected);
    const wrapped: X402PolicyHook = {
        timeoutMs: policy.timeoutMs,
        requireExpiry: policy.requireExpiry,
        async evaluate(ctx, opts): Promise<X402PolicyDecision> {
            // contractId is decoded from the bytes to sign; the gate already checked that they are for
            // requirements.network.
            const { network } = ctx.requirements;
            const asset = ctx.authorization.contractId;
            const why = reasonFor(network, asset, list);
            if (why === undefined) return policy.evaluate(ctx, opts);
            return why === 'network.unexpected'
                ? { decision: 'DENY', code: 'OTHER', reason: `${why}: ${network} is not an expected network` }
                : { decision: 'DENY', code: 'ASSET_NOT_ALLOWED', reason: `${why}: ${asset} is not an expected asset on ${network}` };
        },
    };
    if (policy.currentVersion) wrapped.currentVersion = (ctx, opts) => policy.currentVersion!(ctx, opts);
    if (policy.onDecision) wrapped.onDecision = (record) => policy.onDecision!(record);
    if (policy.now) wrapped.now = () => policy.now!();
    return wrapped;
}
