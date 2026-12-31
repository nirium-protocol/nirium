import { execFileSync } from "node:child_process";
import { sha256Json } from "./shared.js";

const [argsJson, resultJson, cid] = process.argv.slice(2);
if (!argsJson || !resultJson || !cid) {
  console.error("Usage: npm run check-call -- '<args-json>' '<result-json>' <receipt-cid>");
  process.exit(2);
}
if (!/^[bafy][a-zA-Z0-9]+$/.test(cid)) {
  throw new Error("Invalid IPFS CID");
}

// Delegate signature/integrity verification to the official Nirium CLI.
execFileSync("npx", ["--yes", "nirium-cli", "verify", cid], { stdio: "inherit" });

const response = await fetch(`https://ipfs.io/ipfs/${encodeURIComponent(cid)}`);
if (!response.ok) throw new Error(`Could not retrieve receipt document: HTTP ${response.status}`);
const document: unknown = await response.json();
const record = (document && typeof document === "object" && "record" in document)
  ? (document as { record: unknown }).record
  : document;
if (!record || typeof record !== "object") throw new Error("CID does not contain a receipt record");

const receipt = record as Record<string, unknown>;
const args = JSON.parse(argsJson) as unknown;
const result = JSON.parse(resultJson) as unknown;
const argsMatch = receipt.argumentsSha256 === sha256Json(args);
const resultMatch = receipt.resultSha256 === sha256Json(result);
console.log(JSON.stringify({ valid: argsMatch && resultMatch, argsMatch, resultMatch, cid }, null, 2));
if (!argsMatch || !resultMatch) process.exitCode = 1;
