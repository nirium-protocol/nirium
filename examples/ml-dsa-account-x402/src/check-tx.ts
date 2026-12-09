// Check, without any key, that a transaction's payment was authorized by an
// ML-DSA account: read the envelope, take each contract-account authorization,
// read that contract's owner key from its own storage, and verify the 3309-byte
// signature over the signature_payload with ML-DSA-65.
//
//   npm run check-tx -- <tx hash> [testnet|mainnet]
import { rpc, xdr, scValToNative, Networks } from '@stellar/stellar-sdk';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { contractAccountAuths, keyId, ML_DSA_65_PUBLIC_KEY_BYTES } from './ml-dsa-auth.js';

export const NETWORKS = {
    testnet: {
        passphrase: Networks.TESTNET,
        rpcUrl: 'https://soroban-testnet.stellar.org',
        horizonUrl: 'https://horizon-testnet.stellar.org',
        x402: 'stellar:testnet',
    },
    mainnet: {
        passphrase: Networks.PUBLIC,
        rpcUrl: 'https://mainnet.sorobanrpc.com',
        horizonUrl: 'https://horizon.stellar.org',
        x402: 'stellar:pubnet',
    },
} as const;
export type NetworkName = keyof typeof NETWORKS;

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

export interface CheckResult {
    tx: string;
    network: NetworkName;
    ledger: number;
    envelopeFrom: string;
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
    const auths = contractAccountAuths(envelope, NETWORKS[net].passphrase);
    const authorizations = [];
    for (const a of auths) {
        const pk = await ownerKey(a.account, net);
        authorizations.push({
            account: a.account,
            credentialsType: a.credentialsType,
            signatureBytes: a.signature.length,
            ownerKeyId: keyId(pk),
            verifies: ml_dsa65.verify(a.signature, a.payload, pk),
        });
    }
    return { tx: txHash, network: net, ledger, envelopeFrom: source, authorizations };
}

if (import.meta.url === `file://${process.argv[1]}`) {
    const [txHash, netArg = 'testnet'] = process.argv.slice(2);
    if (!txHash || !(netArg in NETWORKS)) {
        console.error('usage: npm run check-tx -- <tx hash> [testnet|mainnet]');
        process.exit(2);
    }
    const result = await checkTransaction(txHash, netArg as NetworkName);
    console.log(JSON.stringify(result, null, 2));
    const ok = result.authorizations.length > 0 && result.authorizations.every((a) => a.verifies);
    if (!ok) {
        console.error('no contract-account authorization verified with ML-DSA-65');
        process.exit(1);
    }
}
