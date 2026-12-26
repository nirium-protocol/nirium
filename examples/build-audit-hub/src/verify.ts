import { parseArgs } from 'node:util';
import { checkFile, listFiles, readReceipts } from './hub.ts';

try {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { signer: { type: 'string' } } });
  const folder = positionals[0] ?? 'sample-docs';
  const receipts = readReceipts(folder);
  // Both lists: a deleted file still has a receipt, and an added file has none.
  const paths = [...new Set([...listFiles(folder), ...Object.keys(receipts)])].sort();
  if (paths.length === 0) throw new Error(`${folder} has no files and no receipts`);

  const signers = new Set<string>();
  let failed = 0;
  // Four at a time: each check starts nirium-cli once.
  for (let i = 0; i < paths.length; i += 4) {
    const checks = await Promise.all(paths.slice(i, i + 4).map((path) => checkFile(folder, path, receipts[path], values.signer)));
    for (const check of checks) {
      console.log(`${check.pass ? 'PASS' : 'FAIL'}  ${check.path}  ${check.reason}`);
      if (check.signer) signers.add(check.signer);
      if (!check.pass) failed += 1;
    }
  }
  console.log(`\n${paths.length - failed} passed, ${failed} failed`);
  for (const signer of signers) console.log(`Signed by ${signer}`);
  if (failed) process.exitCode = 1;
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
