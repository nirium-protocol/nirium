import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { Keypair } from '@stellar/stellar-sdk';
import { Agent } from 'nirium';

const NODE = 'https://nirium-agent.fly.dev';
export const TAG = 'wave12-payto-proof';

export type Anchor = (record: Record<string, unknown>) => Promise<string>;

/** Anchors one record on Nirium's Audit Trail, signed with the buyer key; returns its CID. */
export function anchorWith(key: Keypair): Anchor {
    const agent = new Agent({ apiKey: '', baseUrl: process.env.NIRIUM_AUDIT_URL ?? NODE });
    return async (record) => {
        const res = await agent.anchorAuditRecord({
            record,
            tag: TAG,
            network: 'stellar:testnet',
            signer: key,
            signerId: 'payto-proof-example',
        });
        return res.cid;
    };
}

/** Runs the published `nirium-cli verify`; no verifier of our own. */
export function verify(cid: string): { ok: boolean; output: string } {
    const bin = join(dirname(createRequire(import.meta.url).resolve('nirium-cli/package.json')), 'bin', 'nirium.js');
    const res = spawnSync(process.execPath, [bin, 'verify', cid, '--require-signature'], { encoding: 'utf8', timeout: 90_000 });
    return { ok: res.status === 0, output: `${res.stdout ?? ''}${res.stderr ?? ''}`.trim() };
}
