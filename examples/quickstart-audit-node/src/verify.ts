import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const [cid, file = "sample.txt"] = process.argv.slice(2);
if (!cid) {
  console.error("usage: npm run verify -- <CID> [file]");
  process.exit(2);
}

// Runs the published `nirium verify` from nirium-cli: no verifier of our own.
const require = createRequire(import.meta.url);
const bin = join(dirname(require.resolve("nirium-cli/package.json")), "bin", "nirium.js");
const result = spawnSync(
  process.execPath,
  [bin, "verify", cid, "--evidence", file, "--require-signature"],
  { stdio: "inherit" },
);
process.exit(result.status ?? 1);
