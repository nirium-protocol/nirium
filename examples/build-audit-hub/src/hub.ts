import { execFile } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';

export const RECEIPTS = 'receipts.json';

export interface Receipt {
  cid: string;
  /** The receipt the node pinned: hash, public key, signature and date. As compact JSON it gives back the same CID. */
  document: unknown;
}

/** File path inside the folder, with forward slashes, to its receipt. */
export type Receipts = Record<string, Receipt>;

export function readReceipts(folder: string): Receipts {
  const file = join(folder, RECEIPTS);
  // No prototype, so a file named "constructor" does not look like it has a receipt.
  const receipts: Receipts = Object.create(null);
  if (!existsSync(file)) return receipts;
  Object.assign(receipts, JSON.parse(readFileSync(file, 'utf8')));
  for (const [path, receipt] of Object.entries(receipts)) {
    if (typeof receipt?.cid !== 'string') throw new Error(`${file}: "${path}" has no cid, so this is not a file written by this example`);
  }
  return receipts;
}

export function writeReceipts(folder: string, receipts: Receipts): void {
  writeFileSync(join(folder, RECEIPTS), JSON.stringify(receipts, null, 2) + '\n');
}

/** Every file under the folder, sorted, except its own receipts.json. Symbolic links are not followed. */
export function listFiles(folder: string, prefix = ''): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(join(folder, prefix), { withFileTypes: true })) {
    const path = prefix + entry.name;
    if (entry.isDirectory()) files.push(...listFiles(folder, `${path}/`));
    else if (!entry.isFile()) console.warn(`SKIP  ${path} (not a regular file)`);
    else if (path !== RECEIPTS) files.push(path);
  }
  return files.sort();
}

const cliPackage = createRequire(import.meta.url).resolve('nirium-cli/package.json');
const cli = join(dirname(cliPackage), 'bin', 'nirium.js');

/** Runs the published nirium-cli with --json. It exits 1 when a check fails, and still prints its JSON. */
function nirium(args: string[]): Promise<any> {
  return new Promise((done, fail) => {
    execFile(process.execPath, [cli, ...args, '--json'], (error, stdout, stderr) => {
      try {
        done(JSON.parse(stdout));
      } catch {
        fail(new Error(stderr.trim() || error?.message || 'nirium-cli printed no JSON'));
      }
    });
  });
}

/** Sends the file's sha-256 and the signature, never the file or its name. */
export async function anchorFile(folder: string, path: string): Promise<Receipt> {
  const url = process.env.NIRIUM_API_URL;
  const result = await nirium([
    'anchor', '--file', resolve(folder, path), '--sign', '--key-env', 'AGENT_SECRET', ...(url ? ['--url', url] : []),
  ]);
  if (!result.ok) throw new Error(result.error);
  return { cid: result.cid, document: result.document };
}

export interface Check {
  path: string;
  pass: boolean;
  reason: string;
  signer?: string;
}

/** Fetches the receipt from IPFS and compares it with the file on disk. */
export async function checkFile(folder: string, path: string, receipt?: Receipt, expectedSigner?: string): Promise<Check> {
  const fail = (reason: string): Check => ({ path, pass: false, reason });
  if (!receipt) return fail('no receipt for this file');
  if (!existsSync(join(folder, path))) return fail('the file is missing');

  const gateway = process.env.NIRIUM_GATEWAY;
  const result = await nirium([
    'verify', receipt.cid, '--evidence', resolve(folder, path), ...(gateway ? ['--gateway', gateway] : []),
  ]);
  if (result.availability) return fail(`could not check: ${result.error}`);
  if (result.hashStatus === 'mismatch') return fail('the file changed: its sha-256 is not the one in the receipt');
  if (!result.ok) return fail(result.error ?? `signature ${result.signatureStatus}`);
  if (expectedSigner && result.signerKey !== expectedSigner) return fail(`signed by ${result.signerKey}, not by ${expectedSigner}`);
  return { path, pass: true, reason: receipt.cid, signer: result.signerKey };
}
