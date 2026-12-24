import { withPayToProof, type X402PolicyHook, type X402PolicyRecord } from 'nirium';

export const USDC_TESTNET_CONTRACT = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';
/** 0.05 USDC in base units: USDC has 7 decimals. */
export const MAX_AMOUNT = 500_000n;

export const spendPolicy: X402PolicyHook = {
    evaluate: async (ctx) => {
        if (BigInt(ctx.authorization.amount) > MAX_AMOUNT) {
            return { decision: 'DENY', code: 'AMOUNT_OVER_LIMIT', reason: 'above 0.05 USDC' };
        }
        if (ctx.authorization.contractId !== USDC_TESTNET_CONTRACT) {
            return { decision: 'DENY', code: 'ASSET_NOT_ALLOWED', reason: 'only testnet USDC is accepted' };
        }
        return { decision: 'ALLOW', contextHash: ctx.contextHash };
    },
};

export type PayToProofOptions = Parameters<typeof withPayToProof>[1];

/** The spend rules first, then the payout proof. `withPayToProof` forwards the inner `onDecision`. */
export function buyerPolicy(onDecision: (record: X402PolicyRecord) => void, options?: PayToProofOptions): X402PolicyHook {
    return withPayToProof({ ...spendPolicy, onDecision }, options);
}
