import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Prints what is installed and whether the installed `@stellar/mpp` charge
 * client can sign a charge on the installed stellar-sdk. This is the diagnosis
 * in issue #349 in one command: no keys, no network.
 */

function installed(pkg: string): string {
  try {
    const manifest = JSON.parse(readFileSync(join("node_modules", pkg, "package.json"), "utf8"));
    return String(manifest.version);
  } catch {
    return "not installed";
  }
}

function readIfPresent(path: string): string | undefined {
  try {
    return readFileSync(join("node_modules", ...path.split("/")), "utf8");
  } catch {
    return undefined;
  }
}

const versions = {
  nirium: installed("nirium"),
  "@stellar/mpp": installed("@stellar/mpp"),
  mppx: installed("mppx"),
  "@stellar/stellar-sdk": installed("@stellar/stellar-sdk"),
};

console.log("installed");
for (const [name, version] of Object.entries(versions)) {
  console.log(`  ${name.padEnd(22)} ${version}`);
}

const chargeClient = readIfPresent("@stellar/mpp/dist/charge/client/Charge.js");
if (!chargeClient) {
  console.log("\n@ stellar/mpp charge client: not found, run npm install first");
  process.exit(1);
}

const sdkMajor = Number(versions["@stellar/stellar-sdk"].split(".")[0]);
const callsV1AsFunction = /toEnvelope\(\)\s*\.v1\(\)|\.v1\(\)\.tx\(\)/.test(chargeClient);
const usesUnionVariant = /expectUnionVariant\(/.test(chargeClient);

console.log(`\n@stellar/mpp charge client builds a credential with ${
  usesUnionVariant ? "expectUnionVariant(...).v1.tx (stellar-sdk 17 shape)" : "toEnvelope().v1() (stellar-sdk 15/16 shape)"
}`);
console.log(`stellar-sdk major ${sdkMajor} returns .v1 as a property`);

if (callsV1AsFunction && sdkMajor >= 17) {
  console.log("\n=> incompatible: a paid request will fail with `toEnvelope(...).v1 is not a function`");
  console.log("   fix: npm run use-upstream-mpp (temporary, until @stellar/mpp publishes for sdk 17)");
  console.log("   upstream: https://github.com/stellar/stellar-mpp-sdk/issues/108");
  process.exitCode = 1;
} else {
  console.log("\n=> compatible: the charge client matches the installed stellar-sdk");
}
