import { anchorFile, listFiles, readReceipts, writeReceipts } from './hub.ts';

const folder = process.argv[2] ?? 'sample-docs';

try {
  const receipts = readReceipts(folder);
  for (const path of listFiles(folder)) {
    // Never replace a receipt: a new one for a changed file would hide the change.
    if (receipts[path]) {
      console.log(`KEPT      ${path}  ${receipts[path].cid}`);
      continue;
    }
    receipts[path] = await anchorFile(folder, path);
    writeReceipts(folder, receipts); // after each file, so a failed run can continue where it stopped
    console.log(`ANCHORED  ${path}  ${receipts[path].cid}`);
  }
} catch (error) {
  console.error(`Stopped: ${(error as Error).message}\nRun the same command again to continue.`);
  process.exitCode = 1;
}
