import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { Keypair } from '@stellar/stellar-sdk';
import { Agent } from 'nirium';
import { fileSha256, sealToFile } from './private.js';

const NODES = { 'stellar:testnet': 'https://nirium-agent.fly.dev', 'stellar:pubnet': 'https://nirium-agent-mainnet.fly.dev' } as const;
const argv = process.argv.slice(2);
const MAINNET = argv.includes('--mainnet');
const NETWORK = MAINNET ? 'stellar:pubnet' : 'stellar:testnet';
const FILE = MAINNET ? 'records/discount.mainnet.json' : 'records/discount.json';
const INDEX = MAINNET ? 'records/receipt.mainnet.json' : 'records/receipt.json';
const [command, cidArg, fileArg] = argv.filter((a) => a !== '--mainnet');

/** Something a business would not publish. Made-up data. */
const SAMPLE = {
    kind: 'agreed discount',
    customer: 'Sample Co (made up)',
    discount: '12%',
    reason: 'Yearly volume commitment',
    approvedBy: 'Sales lead (sample)',
};

async function demo(): Promise<void> {
    const secret = process.env.SIGNER_SECRET;
    if (MAINNET && !secret) throw new Error('Mainnet needs SIGNER_SECRET in the environment.');
    const key = secret ? Keypair.fromSecret(secret) : Keypair.random();
    const { text, sha256 } = sealToFile(SAMPLE);
    const agent = new Agent({ apiKey: '', baseUrl: process.env.NIRIUM_AUDIT_URL ?? NODES[NETWORK] });
    // Only the hash leaves this computer: no `record` is sent.
    const res = await agent.anchorAuditRecord({ hash: sha256, tag: 'selftest-private-record', network: NETWORK, signer: key, signerId: 'private-receipt-example' });
    mkdirSync('records', { recursive: true });
    writeFileSync(FILE, text);
    writeFileSync(INDEX, `${JSON.stringify({ cid: res.cid, signer: key.publicKey() }, null, 2)}\n`);
    console.log(`Anchored only the hash ${sha256}\n  ${res.cid}\n  The record stays in ${FILE}`);
}

/** Checks a file against a receipt with the published `nirium-cli verify`. */
function check(): void {
    const cid = cidArg ?? (JSON.parse(readFileSync(INDEX, 'utf8')) as { cid: string }).cid;
    const file = fileArg ?? FILE;
    const sha256 = fileSha256(readFileSync(file));
    const bin = join(dirname(createRequire(import.meta.url).resolve('nirium-cli/package.json')), 'bin', 'nirium.js');
    const res = spawnSync(process.execPath, [bin, 'verify', cid, '--hash', sha256, '--require-signature'], { stdio: 'inherit', timeout: 90_000 });
    process.exitCode = res.status ?? 1;
}

if (command === 'demo') await demo();
else if (command === 'check') check();
else {
    console.error('demo [--mainnet]\ncheck [--mainnet] [cid file]');
    process.exitCode = 2;
}
