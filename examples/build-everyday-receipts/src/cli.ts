import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { Keypair } from '@stellar/stellar-sdk';
import { anchorRecord, load } from './audit.js';
import { cases, checkCase, schemaOf } from './cases.js';

const INDEX = 'records.json';
const files = (name: string): Uint8Array => readFileSync(new URL(`../files/${name}`, import.meta.url));
interface Entry { keys: Record<string, string>; receipts: string[] }
const index: Record<string, Entry> = existsSync(INDEX) ? (JSON.parse(readFileSync(INDEX, 'utf8')) as Record<string, Entry>) : {};
const [command, only] = process.argv.slice(2);
const chosen = cases(files).filter((c) => !only || c.id === only);

if (command === 'demo') {
    for (const c of chosen) {
        // Testnet, a new key per role: nothing to fund, nothing to keep.
        const roles = Object.fromEntries([...new Set(c.steps.map((s) => s.role))].map((r) => [r, Keypair.random()]));
        // Keys that sign something inside a record but anchor nothing, like the ticket holder.
        const others: Record<string, Keypair> = {};
        const key = (r: string): Keypair => roles[r] ?? (others[r] ??= Keypair.random());
        const receipts: string[] = [];
        let refers: { cid: string; sha256: string } | undefined;
        for (const step of c.steps) {
            const live = step.live?.(key, refers?.sha256 ?? '') ?? {};
            const record = { schema: schemaOf(c, step), network: 'stellar:testnet', ...step.fields, ...live, ...(refers ? { refers } : {}) };
            const r = await anchorRecord(record, roles[step.role]!, 'stellar:testnet');
            refers = { cid: r.cid, sha256: r.sha256 };
            receipts.push(r.cid);
            console.log(`${c.id} / ${step.name}  ${r.cid}`);
        }
        index[c.id] = { keys: Object.fromEntries(Object.entries(roles).map(([r, k]) => [r, k.publicKey()])), receipts };
        writeFileSync(INDEX, `${JSON.stringify(index, null, 2)}\n`);
    }
} else if (command === 'check') {
    for (const c of chosen) {
        const entry = index[c.id];
        const receipts = [];
        for (const cid of entry?.receipts ?? []) receipts.push(await load<Record<string, unknown>>(cid));
        const errors = entry ? checkCase(c, receipts, entry.keys, files) : [`${c.id}: not anchored yet, run demo.`];
        console.log(`${errors.length === 0 ? 'OK  ' : 'FAIL'} ${c.id}`);
        for (const e of errors) console.error(`  ${e}`);
        if (errors.length > 0) process.exitCode = 1;
    }
} else {
    console.error('demo [case]\ncheck [case]');
    process.exitCode = 2;
}
