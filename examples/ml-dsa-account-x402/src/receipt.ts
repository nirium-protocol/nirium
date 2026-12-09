// Anchor a receipt with the Nirium SDK: an Ed25519 signature by your G account
// and a second, post-quantum one (ML-DSA-65) over the same statement,
// `nirium-audit-v1:<sha256 of the record>`. The node checks both before it
// pins the document to IPFS. Only public keys and signatures leave this process.
import { Keypair } from '@stellar/stellar-sdk';
import { Agent, checkPqKeyRegistration, pqKeygen, pqKeyId, type AuditAnchor } from 'nirium';
import { NETWORKS, type NetworkName } from './networks.js';

export interface ReceiptSigner {
    /** Secret of the G account that signs receipts (Ed25519). */
    agentSecret: string;
    /** 32-byte seed (hex) of the ML-DSA-65 receipt key registered on that account. */
    receiptSeedHex: string;
}

export function receiptSignerFromEnv(): ReceiptSigner | null {
    const agentSecret = process.env.AGENT_SECRET ?? '';
    const receiptSeedHex = process.env.RECEIPT_PQ_SEED ?? '';
    if (!agentSecret || !/^[0-9a-f]{64}$/i.test(receiptSeedHex)) return null;
    return { agentSecret, receiptSeedHex };
}

/**
 * Verifiers only count the first ML-DSA key a G account registered, and only for
 * receipts anchored after that registration. Warn before anchoring a receipt
 * that verifiers would flag.
 */
export async function receiptKeyStatus(signer: ReceiptSigner, net: NetworkName) {
    const kp = Keypair.fromSecret(signer.agentSecret);
    const pq = pqKeygen(Buffer.from(signer.receiptSeedHex, 'hex'));
    const check = await checkPqKeyRegistration(kp.publicKey(), pq.publicKey, { horizonUrl: NETWORKS[net].horizonUrl });
    return { account: kp.publicKey(), keyId: pqKeyId(pq.publicKey), status: check.status, first: check.first };
}

export async function anchorReceipt(
    record: Record<string, unknown>,
    signer: ReceiptSigner,
    net: NetworkName,
    opts: { txHash?: string; tag?: string } = {},
): Promise<AuditAnchor> {
    const key = await receiptKeyStatus(signer, net);
    if (key.status !== 'first') {
        throw new Error(
            `receipt key ${key.keyId} is ${key.status} on ${key.account}: run \`npm run register-key\` first, ` +
            'or verifiers will not count the post-quantum signature',
        );
    }
    const agent = new Agent({ apiKey: 'ml-dsa-account-x402-example', baseUrl: NETWORKS[net].niriumNode });
    return agent.anchorAuditRecord({
        record,
        txHash: opts.txHash,
        network: NETWORKS[net].x402,
        tag: opts.tag ?? 'ml-dsa-account-x402-example',
        signer: Keypair.fromSecret(signer.agentSecret),
        pqSigner: pqKeygen(Buffer.from(signer.receiptSeedHex, 'hex')),
    });
}
