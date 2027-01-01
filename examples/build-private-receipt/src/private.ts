import { createHash } from 'node:crypto';
import { canonicalJson, sealRecord } from 'nirium';

/**
 * The file you keep: the record plus a random nonce, written as the exact bytes that are hashed.
 * So `sha256sum file`, `nirium verify --evidence file` and "Compare with your file" on
 * nirium.xyz/verify all give the hash that was anchored.
 */
export function sealToFile(body: Record<string, unknown>, nonce?: string): { text: string; sha256: string } {
    const sealed = sealRecord(body, nonce ? { nonce } : {});
    return { text: canonicalJson(sealed.record), sha256: sealed.sha256 };
}

export const fileSha256 = (bytes: Uint8Array | string): string => createHash('sha256').update(bytes).digest('hex');
