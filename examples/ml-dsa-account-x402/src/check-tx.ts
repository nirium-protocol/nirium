// Check, without any key, that a transaction's payment was authorized by an
// ML-DSA account: read the envelope, take each contract-account authorization,
// read that contract's owner key from its own storage, and verify the 3309-byte
// signature over the signature_payload with ML-DSA-65.
//
//   npm run check-tx -- <tx hash> [testnet|mainnet]
import { rpc, xdr, scValToNative, Address, FeeBumpTransaction, TransactionBuilder } from '@stellar/stellar-sdk';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { contractAccountAuths, keyId, ML_DSA_65_PUBLIC_KEY_BYTES } from './ml-dsa-auth.js';
import { NETWORKS, isNetwork, type NetworkName } from './networks.js';

export { NETWORKS, type NetworkName } from './networks.js';

/** Envelope XDR from RPC; falls back to Horizon once the tx is past RPC's retention window. */
export async function fetchEnvelope(txHash: string, net: NetworkName): Promise<{ envelope: string; ledger: number; source: string }> {
    const cfg = NETWORKS[net];
    const server = new rpc.Server(cfg.rpcUrl);
    const got = await server.getTransaction(txHash);
    if (got.status === rpc.Api.GetTransactionStatus.SUCCESS) {
        return { envelope: got.envelopeXdr.toXDR('base64'), ledger: got.ledger, source: 'rpc' };
    }
    if (got.status === rpc.Api.GetTransactionStatus.FAILED) throw new Error(`transaction ${txHash} failed on chain`);
    const res = await fetch(`${cfg.horizonUrl}/transactions/${txHash}`);
    if (!res.ok) throw new Error(`transaction ${txHash} not found on ${net} (RPC and Horizon)`);
    const body = (await res.json()) as { successful: boolean; envelope_xdr: string; ledger: number };
    if (!body.successful) throw new Error(`transaction ${txHash} failed on chain`);
    return { envelope: body.envelope_xdr, ledger: body.ledger, source: 'horizon' };
}

/** The owner key the ml_dsa_account contract stored at deployment (instance storage, DataKey::Owner). */
export async function ownerKey(contractId: string, net: NetworkName): Promise<Uint8Array> {
    const server = new rpc.Server(NETWORKS[net].rpcUrl);
    const entry = await server.getContractData(
        contractId,
        xdr.ScVal.scvLedgerKeyContractInstance(),
        rpc.Durability.Persistent,
    );
    // stellar-sdk 17 exposes XDR union arms as properties.
    const data = entry.val as unknown as { contractData?: { val?: { instance?: { storage?: Array<{ key: xdr.ScVal; val: xdr.ScVal }> } } } };
    const storage = data.contractData?.val?.instance?.storage ?? [];
    const item = storage.find((it) => JSON.stringify(scValToNative(it.key)) === '["Owner"]');
    const owner = item ? (scValToNative(item.val) as unknown) : undefined;
    if (!(owner instanceof Uint8Array) || owner.length !== ML_DSA_65_PUBLIC_KEY_BYTES) {
        throw new Error(`${contractId} has no ${ML_DSA_65_PUBLIC_KEY_BYTES}-byte Owner key in its instance storage`);
    }
    return Uint8Array.from(owner);
}

export interface Transfer {
    /** The SEP-41 token contract that was called. */
    asset: string;
    from: string;
    to: string;
    /** Smallest units, as a string. */
    amount: string;
}

/** Every SEP-41 `transfer(from, to, amount)` call in the envelope. */
export function transfersIn(envelopeXdrBase64: string, networkPassphrase: string): Transfer[] {
    const parsed = TransactionBuilder.fromXDR(envelopeXdrBase64, networkPassphrase);
    const inner = parsed instanceof FeeBumpTransaction ? parsed.innerTransaction : parsed;
    const out: Transfer[] = [];
    for (const op of inner.operations) {
        // stellar-sdk 17 exposes XDR union arms as properties.
        const call = (op as unknown as { func?: { invokeContract?: { contractAddress: xdr.ScAddress; functionName: unknown; args: xdr.ScVal[] } } }).func?.invokeContract;
        if (!call || String(call.functionName) !== 'transfer' || call.args.length !== 3) continue;
        const [from, to, amount] = call.args.map((v) => scValToNative(v) as unknown);
        out.push({
            asset: Address.fromScAddress(call.contractAddress).toString(),
            from: String(from),
            to: String(to),
            amount: String(amount),
        });
    }
    return out;
}

export interface CheckResult {
    tx: string;
    network: NetworkName;
    ledger: number;
    envelopeFrom: string;
    transfers: Transfer[];
    authorizations: Array<{
        account: string;
        credentialsType: string;
        signatureBytes: number;
        ownerKeyId: string;
        verifies: boolean;
    }>;
}

export async function checkTransaction(txHash: string, net: NetworkName): Promise<CheckResult> {
    const { envelope, ledger, source } = await fetchEnvelope(txHash, net);
    const owners: Record<string, Uint8Array> = {};
    for (const a of contractAccountAuths(envelope, NETWORKS[net].passphrase)) {
        owners[a.account] ??= await ownerKey(a.account, net);
    }
    return {
        tx: txHash,
        network: net,
        ledger,
        envelopeFrom: source,
        ...checkEnvelope(envelope, NETWORKS[net].passphrase, owners),
    };
}

/** The offline part of checkTransaction: given the envelope and each account's owner key. */
export function checkEnvelope(envelope: string, passphrase: string, owners: Record<string, Uint8Array>): Pick<CheckResult, 'transfers' | 'authorizations'> {
    const authorizations = contractAccountAuths(envelope, passphrase).map((a) => {
        const pk = owners[a.account];
        if (!pk) throw new Error(`no owner key given for ${a.account}`);
        return {
            account: a.account,
            credentialsType: a.credentialsType,
            signatureBytes: a.signature.length,
            ownerKeyId: keyId(pk),
            verifies: ml_dsa65.verify(a.signature, a.payload, pk),
        };
    });
    return { transfers: transfersIn(envelope, passphrase), authorizations };
}

if (typeof process !== 'undefined' && import.meta.url === `file://${process.argv[1]}`) {
    const [txHash, netArg = 'testnet'] = process.argv.slice(2);
    if (!txHash || !isNetwork(netArg)) {
        console.error('usage: npm run check-tx -- <tx hash> [testnet|mainnet]');
        process.exit(2);
    }
    const result = await checkTransaction(txHash, netArg);
    console.log(JSON.stringify(result, null, 2));
    const ok = result.authorizations.length > 0 && result.authorizations.every((a) => a.verifies);
    if (!ok) {
        console.error('no contract-account authorization verified with ML-DSA-65');
        process.exit(1);
    }
}
