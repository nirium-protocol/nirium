import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { Keypair } from '@stellar/stellar-sdk';
import { Agent, auditContentSha256 } from 'nirium';
import type { Anchored, InvoiceReceipt } from './receipt.js';

const NODE = 'https://nirium-agent.fly.dev';
const GATEWAYS = ['https://gateway.pinata.cloud/ipfs/', 'https://ipfs.io/ipfs/'];

export const receiptSha256 = (receipt: InvoiceReceipt): string => auditContentSha256({ record: { ...receipt } });

/**
 * Anchors the receipt itself, signed with the issuer key. It becomes public on IPFS so `nirium-cli verify` can show
 * the number and the date: the PDF and the amounts are never sent, only the PDF's hash.
 */
export async function anchorReceipt(receipt: InvoiceReceipt, key: Keypair): Promise<{ cid: string; sha256: string }> {
    const agent = new Agent({ apiKey: '', baseUrl: process.env.NIRIUM_AUDIT_URL ?? NODE });
    const res = await agent.anchorAuditRecord({
        record: { ...receipt },
        tag: 'wave12-invoice-receipts',
        network: 'stellar:testnet',
        signer: key,
        signerId: 'invoice-receipts-example',
    });
    if (!res.contentSha256) throw new Error('The node did not return the content hash.');
    return { cid: res.cid, sha256: res.contentSha256 };
}

async function fetchDocument(cid: string): Promise<{ record: unknown }> {
    for (const gateway of GATEWAYS) {
        try {
            const res = await fetch(gateway + cid, { signal: AbortSignal.timeout(20_000) });
            if (res.ok) return (await res.json()) as { record: unknown };
        } catch { /* try the next gateway */ }
    }
    throw new Error(`Could not download ${cid} from any gateway.`);
}

/** Downloads a receipt and checks it with the published `nirium-cli verify`; no verifier of our own. */
export async function load(cid: string): Promise<Anchored> {
    const doc = await fetchDocument(cid);
    const sha256 = auditContentSha256({ record: doc.record as Record<string, unknown> });
    const bin = join(dirname(createRequire(import.meta.url).resolve('nirium-cli/package.json')), 'bin', 'nirium.js');
    const res = spawnSync(process.execPath, [bin, 'verify', cid, '--hash', sha256, '--require-signature', '--json'], { encoding: 'utf8', timeout: 90_000 });
    let ok = false;
    let signer: string | null = null;
    try {
        const out = JSON.parse(res.stdout) as { ok?: boolean; hashMatch?: boolean; signatureStatus?: string; signerKey?: string };
        ok = res.status === 0 && out.ok === true && out.hashMatch === true && out.signatureStatus === 'valid';
        signer = out.signerKey ?? null;
    } catch { /* stays failed */ }
    return { cid, sha256, record: doc.record, ok, signer };
}
