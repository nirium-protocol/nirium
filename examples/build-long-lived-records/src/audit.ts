import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { Agent } from 'nirium';

export const TESTNET_NODE = 'https://nirium-agent.fly.dev';
export const HORIZON_TESTNET = 'https://horizon-testnet.stellar.org';

export interface CliVerifyResult {
    ok: boolean;
    hashMatch: boolean;
    signatureStatus: string;
    signerKey: string | null;
    pqStatus: string;
    pqRegistrationStatus: string | null;
    error: string | null;
}

export type VerifyCli = (cid: string, hash: string, horizonUrl?: string) => CliVerifyResult;

export function createAuditAgent(baseUrl = process.env.NIRIUM_AUDIT_URL ?? TESTNET_NODE): Agent {
    return new Agent({ apiKey: '', baseUrl });
}

/** Delegates receipt and signature verification to the published `nirium-cli verify`. */
export const cliVerify: VerifyCli = (cid, hash, horizonUrl = HORIZON_TESTNET) => {
    const bin = join(dirname(createRequire(import.meta.url).resolve('nirium-cli/package.json')), 'bin', 'nirium.js');
    const res = spawnSync(
        process.execPath,
        [bin, 'verify', cid, '--hash', hash, '--require-signature', '--require-pq', '--horizon', horizonUrl, '--json'],
        { encoding: 'utf8', timeout: 60_000 },
    );
    try {
        const out = JSON.parse(res.stdout) as {
            ok?: boolean; hashMatch?: boolean; signatureStatus?: string; signerKey?: string;
            pqStatus?: string; pqRegistration?: { status?: string }; error?: string;
        };
        return {
            ok: res.status === 0 && out.ok === true,
            hashMatch: out.hashMatch === true,
            signatureStatus: out.signatureStatus ?? 'absent',
            signerKey: out.signerKey ?? null,
            pqStatus: out.pqStatus ?? 'absent',
            pqRegistrationStatus: out.pqRegistration?.status ?? null,
            error: out.error ?? null,
        };
    } catch {
        return {
            ok: false, hashMatch: false, signatureStatus: 'absent', signerKey: null,
            pqStatus: 'absent', pqRegistrationStatus: null,
            error: res.stderr?.trim() || 'nirium-cli verify failed to return JSON',
        };
    }
};
