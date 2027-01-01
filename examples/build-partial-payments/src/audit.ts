import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { Keypair } from '@stellar/stellar-sdk';
import { Agent, auditContentSha256 } from 'nirium';
import type { Anchored, Network } from './settle.js';

const NODES = { 'stellar:testnet': 'https://nirium-agent.fly.dev', 'stellar:pubnet': 'https://nirium-agent-mainnet.fly.dev' } as const;
const GATEWAYS = ['https://gateway.pinata.cloud/ipfs/', 'https://ipfs.io/ipfs/'];

/**
 * Anchors the record itself, signed with the caller's key. It becomes public on IPFS so the
 * verifier can show it: this example only holds made-up data. For a real invoice, anchor only a hash.
 */
export async function anchorRecord(record: object, key: Keypair, network: Network): Promise<{ cid: string; sha256: string }> {
    const agent = new Agent({ apiKey: '', baseUrl: process.env.NIRIUM_AUDIT_URL ?? NODES[network] });
    const res = await agent.anchorAuditRecord({
        record: record as Record<string, unknown>,
        tag: 'selftest-partial-payments',
        network,
        signer: key,
        signerId: 'partial-payments-example',
    });
    if (!res.contentSha256) throw new Error('The node did not return the content hash.');
    return { cid: res.cid, sha256: res.contentSha256 };
}

async function fetchDocument(cid: string): Promise<{ record: unknown; content_sha256: string }> {
    for (const gateway of GATEWAYS) {
        try {
            const res = await fetch(gateway + cid, { signal: AbortSignal.timeout(20_000) });
            if (res.ok) return (await res.json()) as { record: unknown; content_sha256: string };
        } catch { /* try the next gateway */ }
    }
    throw new Error(`Could not download ${cid} from any gateway.`);
}

/** Downloads a receipt and checks it with the published `nirium-cli verify`; no verifier of our own. */
export async function load<T>(cid: string): Promise<Anchored<T>> {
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
    return { cid, sha256, record: doc.record as T, ok, signer };
}
