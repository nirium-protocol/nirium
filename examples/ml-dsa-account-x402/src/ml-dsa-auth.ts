// Soroban authorization signed with ML-DSA-65 (FIPS 204) for the ML-DSA account
// contract in stellar/soroban-examples (`ml_dsa_account`): pure ML-DSA-65, empty
// context, over the 32-byte signature_payload, set as an ScVal of type Bytes.
// Protocol 30 (CAP-87) verifies it on chain; nothing here is Nirium-specific.
// No Node-only APIs: the web page bundles this same file.
import {
    authorizeEntry,
    buildAuthorizationEntryPreimage,
    hash,
    xdr,
    Address,
    FeeBumpTransaction,
    TransactionBuilder,
} from '@stellar/stellar-sdk';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';

export const ML_DSA_65_PUBLIC_KEY_BYTES = 1952;
export const ML_DSA_65_SIGNATURE_BYTES = 3309;

/** The signature_payload the host verifies: sha256 of the entry's HashIdPreimage. */
export function authPayload(
    entry: xdr.SorobanAuthorizationEntry,
    validUntilLedgerSeq: number,
    networkPassphrase: string,
): Uint8Array {
    const preimage = buildAuthorizationEntryPreimage(entry, validUntilLedgerSeq, networkPassphrase);
    return Uint8Array.from(hash(preimage.toXDR()));
}

/**
 * A drop-in for `authorizeEntry` (the shape `AssembledTransaction.signAuthEntries`
 * accepts) that signs for `accountContractId` with an ML-DSA-65 secret key.
 * The SDK builds the preimage (including CAP-71 address-bound credentials);
 * only the signature changes.
 */
export function mlDsaAuthorizer(accountContractId: string, secretKey: Uint8Array): typeof authorizeEntry {
    return (entry, _signer, validUntilLedgerSeq, networkPassphrase) =>
        authorizeEntry(
            entry,
            async (_preimage, payload) => ({
                signatureScVal: xdr.ScVal.scvBytes(ml_dsa65.sign(Uint8Array.from(payload), secretKey)),
            }),
            validUntilLedgerSeq,
            networkPassphrase,
            accountContractId,
        );
}

export interface ContractAccountAuth {
    /** The C... address whose authorization this entry carries. */
    account: string;
    credentialsType: string;
    validUntilLedgerSeq: number;
    payload: Uint8Array;
    signature: Uint8Array;
}

function bytesOf(value: unknown): Uint8Array | null {
    if (value == null || typeof value !== 'object') return null;
    // stellar-sdk 17 wraps Bytes in ScBytes ({ value }); older builds give a Buffer.
    const inner = (value as { value?: unknown }).value;
    const raw = inner instanceof Uint8Array ? inner : value;
    return raw instanceof Uint8Array ? Uint8Array.from(raw) : null;
}

interface AddressCreds {
    address: xdr.ScAddress;
    signatureExpirationLedger: number;
    signature: { type?: string; bytes?: unknown };
}

/**
 * Every authorization entry in a transaction envelope that was signed by a
 * contract (C...) address with a Bytes signature, ready to check with
 * `ml_dsa65.verify(signature, payload, publicKey)`.
 */
export function contractAccountAuths(envelopeXdrBase64: string, networkPassphrase: string): ContractAccountAuth[] {
    const parsed = TransactionBuilder.fromXDR(envelopeXdrBase64, networkPassphrase);
    const inner = parsed instanceof FeeBumpTransaction ? parsed.innerTransaction : parsed;
    const out: ContractAccountAuth[] = [];
    for (const op of inner.operations) {
        const auth = (op as { auth?: xdr.SorobanAuthorizationEntry[] }).auth ?? [];
        for (const entry of auth) {
            // stellar-sdk 17 exposes XDR union arms as properties.
            const c = entry.credentials as unknown as { type: string; address?: AddressCreds; addressV2?: AddressCreds };
            const creds = c.addressV2 ?? c.address;
            if (!creds) continue;
            const account = Address.fromScAddress(creds.address).toString();
            if (!account.startsWith('C')) continue;
            if (creds.signature.type !== 'scvBytes') continue;
            const signature = bytesOf(creds.signature.bytes);
            if (!signature) continue;
            const validUntilLedgerSeq = Number(creds.signatureExpirationLedger);
            out.push({
                account,
                credentialsType: c.type,
                validUntilLedgerSeq,
                payload: authPayload(entry, validUntilLedgerSeq, networkPassphrase),
                signature,
            });
        }
    }
    return out;
}

export function toHex(bytes: Uint8Array): string {
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function fromHex(hex: string): Uint8Array {
    if (!/^([0-9a-f]{2})*$/i.test(hex)) throw new Error('not a hex string');
    return Uint8Array.from(hex.match(/../g) ?? [], (b) => parseInt(b, 16));
}

/** sha-256 of the 1952-byte public key, the id used in receipts and logs. */
export function keyId(publicKey: Uint8Array): string {
    return toHex(Uint8Array.from(hash(publicKey)));
}
