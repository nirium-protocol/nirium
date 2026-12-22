import { createHash } from 'node:crypto';
import { BASE_FEE, Horizon, type Keypair, Networks, TransactionBuilder, xdr } from '@stellar/stellar-sdk';
import { type Agent, type PqKeyCheck, type PqKeyPair, checkPqKeyRegistration, pqKeyId, pqKeyRegistrationOperation } from 'nirium';
import { HORIZON_TESTNET, type VerifyCli, createAuditAgent } from './audit.js';

export const DEFAULT_TAG = 'wave12-long-lived-records';

export interface ReceiptMeta {
    cid: string;
    sha256: string;
    signer: string;
    pqPublicKey: string;
    pqKeyId: string;
    registrationTxHash: string;
    tag: string;
    anchoredAt: string;
    network: 'stellar:testnet';
}

export interface CheckOutcome {
    ok: boolean;
    errors: string[];
    registration: PqKeyCheck;
}

export const sha256 = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex');

export async function ensurePqKeyRegistered(
    signer: Keypair,
    pqPublicKey: Uint8Array,
    opts: { horizonUrl?: string; fetchImpl?: typeof fetch } = {},
): Promise<{ status: 'already-first' | 'registered'; txHash: string }> {
    const horizonUrl = opts.horizonUrl ?? HORIZON_TESTNET;
    const regOpts = opts.fetchImpl ? { horizonUrl, fetchImpl: opts.fetchImpl } : { horizonUrl };
    const existing = await checkPqKeyRegistration(signer.publicKey(), pqPublicKey, regOpts);
    if (existing.status === 'first' && existing.first) return { status: 'already-first', txHash: existing.first.txHash };
    if (existing.status === 'not-first' && existing.first) {
        throw new Error(`Account ${signer.publicKey()} already registered a different first post-quantum key (${existing.first.keyId}).`);
    }
    const server = new Horizon.Server(horizonUrl);
    const account = await server.loadAccount(signer.publicKey());
    // Re-decode the CJS operation from nirium into this package's ESM stellar-sdk XDR instance.
    const op = xdr.Operation.fromXDR(pqKeyRegistrationOperation(pqPublicKey).toXDR());
    const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: Networks.TESTNET }).addOperation(op).setTimeout(60).build();
    tx.sign(signer);
    const submitted = await server.submitTransaction(tx);
    return { status: 'registered', txHash: submitted.hash };
}

export async function signAndAnchorDocument(
    docBytes: Buffer,
    signer: Keypair,
    pqSigner: PqKeyPair,
    opts: { tag?: string; horizonUrl?: string; fetchImpl?: typeof fetch; agent?: Pick<Agent, 'anchorAuditRecord'> } = {},
): Promise<ReceiptMeta> {
    const tag = opts.tag ?? DEFAULT_TAG;
    if (!tag.startsWith('wave12-')) throw new Error(`Receipt tag must start with "wave12-" (got "${tag}").`);
    const reg = await ensurePqKeyRegistered(signer, pqSigner.publicKey, {
        ...(opts.horizonUrl ? { horizonUrl: opts.horizonUrl } : {}),
        ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}),
    });
    const hash = sha256(docBytes);
    const anchored = await (opts.agent ?? createAuditAgent()).anchorAuditRecord({
        hash, tag, network: 'stellar:testnet', signer, signerId: 'long-lived-records-example', pqSigner,
    });
    return {
        cid: anchored.cid, sha256: hash, signer: signer.publicKey(),
        pqPublicKey: Buffer.from(pqSigner.publicKey).toString('base64'), pqKeyId: pqKeyId(pqSigner.publicKey),
        registrationTxHash: reg.txHash, tag, anchoredAt: anchored.anchoredAt, network: 'stellar:testnet',
    };
}

export async function checkDocument(
    docBytes: Buffer,
    receipt: ReceiptMeta,
    verifyCli: VerifyCli,
    opts: { horizonUrl?: string; fetchImpl?: typeof fetch } = {},
): Promise<CheckOutcome> {
    const errors: string[] = [];
    const hash = sha256(docBytes);
    if (hash !== receipt.sha256) errors.push('Document hash does not match the anchored receipt.');
    const horizonUrl = opts.horizonUrl ?? HORIZON_TESTNET;
    const cli = verifyCli(receipt.cid, hash, horizonUrl);
    if (!cli.hashMatch) errors.push('nirium-cli verify reported a hash mismatch.');
    if (cli.signatureStatus !== 'valid') errors.push('nirium-cli verify did not find a valid ed25519 signature.');
    else if (cli.signerKey && cli.signerKey !== receipt.signer) errors.push(`Receipt signer ${cli.signerKey} does not match expected ${receipt.signer}.`);
    if (cli.pqStatus !== 'valid') errors.push('nirium-cli verify did not find a valid post-quantum (ML-DSA-65) signature.');
    const regOpts = opts.fetchImpl ? { horizonUrl, fetchImpl: opts.fetchImpl } : { horizonUrl };
    const registration = await checkPqKeyRegistration(receipt.signer, receipt.pqPublicKey, regOpts);
    if (registration.status === 'not-first') {
        errors.push(`Post-quantum key was registered after the account's first key (first: ${registration.first?.keyId ?? 'unknown'}).`);
    } else if (registration.status === 'not-registered') {
        errors.push(`Post-quantum key is not registered on account ${receipt.signer}.`);
    }
    if (errors.length === 0 && !cli.ok) errors.push(cli.error ?? 'nirium-cli verify did not pass.');
    return { ok: errors.length === 0, errors, registration };
}
