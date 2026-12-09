// The same receipt as receipt.ts, made in a browser without the Nirium SDK:
// sha-256 of JSON.stringify(record) with WebCrypto, an Ed25519 signature with
// stellar-sdk's Keypair and an ML-DSA-65 signature with noble, both over
// `nirium-audit-v1:<sha>`, POSTed to the node's /api/audit/log (it answers CORS).
// Only public keys and signatures leave the page.
import { Keypair } from '@stellar/stellar-sdk';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { fromHex, toHex } from './ml-dsa-auth.js';
import { NETWORKS, type NetworkName } from './networks.js';

export async function sha256Hex(data: Uint8Array | string): Promise<string> {
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
    return toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource)));
}

function base64(bytes: Uint8Array): string {
    let s = '';
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s);
}

export interface BrowserAnchor {
    cid: string;
    contentSha256: string;
    pqAttested: boolean;
}

export async function anchorReceiptInBrowser(
    record: Record<string, unknown>,
    signer: { agentSecret: string; receiptSeedHex: string },
    net: NetworkName,
    opts: { txHash?: string; tag?: string } = {},
): Promise<BrowserAnchor> {
    const sha = await sha256Hex(JSON.stringify(record));
    const statement = new TextEncoder().encode(`nirium-audit-v1:${sha}`);
    const kp = Keypair.fromSecret(signer.agentSecret);
    const pq = ml_dsa65.keygen(fromHex(signer.receiptSeedHex));
    const body = {
        record,
        ...(opts.txHash ? { txHash: opts.txHash } : {}),
        network: NETWORKS[net].x402,
        tag: opts.tag ?? 'ml-dsa-account-x402-example',
        agent: { key: kp.publicKey(), signature: base64(new Uint8Array(kp.sign(statement))) },
        pq: { alg: 'ml-dsa-65', key: base64(pq.publicKey), signature: base64(ml_dsa65.sign(statement, pq.secretKey)) },
    };
    const res = await fetch(`${NETWORKS[net].niriumNode}/api/audit/log`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => null)) as { cid?: string; content_sha256?: string; pqAttested?: boolean } | null;
    if (!res.ok || !data?.cid || data.pqAttested !== true) {
        throw new Error(`the node did not anchor it: HTTP ${res.status} ${JSON.stringify(data)}`);
    }
    if (data.content_sha256 !== sha) throw new Error(`the node anchored ${data.content_sha256}, not ${sha}`);
    return { cid: data.cid, contentSha256: sha, pqAttested: true };
}
