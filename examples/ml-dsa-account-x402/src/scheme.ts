// x402 "exact" client for Stellar, paying from an ML-DSA contract account.
// Same steps as the Ed25519 client in @x402/stellar (build the SEP-41 transfer,
// sign its authorization entry, re-simulate, hand the transaction to the
// facilitator, which pays the network fee); only the auth signature differs.
import { contract, nativeToScVal, rpc } from '@stellar/stellar-sdk';
import type { PaymentPayloadResult, PaymentRequirements, SchemeNetworkClient } from '@x402/core/types';
import { mlDsaAuthorizer } from './ml-dsa-auth.js';

export interface MlDsaAccountSchemeOptions {
    /** The C... address of the deployed ml_dsa_account contract. */
    accountContractId: string;
    /** ML-DSA-65 secret key of the account's owner (ml_dsa65.keygen(seed).secretKey). */
    secretKey: Uint8Array;
    rpcUrl: string;
    networkPassphrase: string;
    /** Refuse before signing anything above this, in the asset's smallest unit. */
    maxAmount: bigint;
    /** If set, refuse any asset (SEP-41 contract id) not in the list. */
    allowedAssets?: string[];
    /** If set, refuse any payee not in the list. */
    allowedPayTo?: string[];
    /** Called when a payment is refused before signing (to keep a record of it, for example). */
    onRefuse?: (requirements: PaymentRequirements, reason: string) => void | Promise<void>;
}

export class MlDsaAccountExactScheme implements SchemeNetworkClient {
    readonly scheme = 'exact';

    constructor(private readonly opts: MlDsaAccountSchemeOptions) {}

    async createPaymentPayload(x402Version: number, req: PaymentRequirements): Promise<PaymentPayloadResult> {
        const { accountContractId: account, networkPassphrase, rpcUrl } = this.opts;
        // Limits are checked before anything is signed: a refused payment leaves no signature behind.
        const reason = this.refusal(req);
        if (reason) {
            await this.opts.onRefuse?.(req, reason);
            throw new Error(`refused: ${reason}`);
        }

        const server = new rpc.Server(rpcUrl);
        const latest = (await server.getLatestLedger()).sequence;
        const validUntil = latest + Math.ceil(req.maxTimeoutSeconds / 5);

        const tx = await contract.AssembledTransaction.build({
            contractId: req.asset,
            method: 'transfer',
            args: [
                nativeToScVal(account, { type: 'address' }),
                nativeToScVal(req.payTo, { type: 'address' }),
                nativeToScVal(req.amount, { type: 'i128' }),
            ],
            networkPassphrase,
            rpcUrl,
            parseResultXdr: (r) => r,
        });
        const signers = tx.needsNonInvokerSigningBy();
        if (signers.length !== 1 || signers[0] !== account) {
            throw new Error(`expected one authorization, by ${account}; simulation asked for [${signers.join(', ')}]`);
        }
        await tx.signAuthEntries({
            address: account,
            expiration: validUntil,
            authorizeEntry: mlDsaAuthorizer(account, this.opts.secretKey),
        });
        // Re-simulate with the signature in place: the host runs the account's
        // __check_auth here, so a wrong key fails now instead of at the facilitator.
        await tx.simulate();
        if (tx.simulation && rpc.Api.isSimulationError(tx.simulation)) {
            throw new Error(`the account rejected the signature in simulation: ${tx.simulation.error}`);
        }
        if (!tx.built) throw new Error('no transaction was built');
        return { x402Version, payload: { transaction: tx.built.toXDR() } };
    }

    /** Why these requirements break the limits, or null if they don't. */
    refusal(req: PaymentRequirements): string | null {
        if (!(req.extra as { areFeesSponsored?: boolean } | undefined)?.areFeesSponsored) {
            return 'the facilitator does not sponsor fees, and this account holds no XLM to pay them';
        }
        if (BigInt(req.amount) > this.opts.maxAmount) return `${req.amount} is above the limit of ${this.opts.maxAmount}`;
        if (this.opts.allowedAssets && !this.opts.allowedAssets.includes(req.asset)) return `asset ${req.asset} is not allowed`;
        if (this.opts.allowedPayTo && !this.opts.allowedPayTo.includes(req.payTo)) return `payee ${req.payTo} is not allowed`;
        return null;
    }
}
