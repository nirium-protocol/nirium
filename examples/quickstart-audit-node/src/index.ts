import { Keypair } from "@stellar/stellar-sdk";
import { config } from "dotenv";
import { DEFAULT_NODE, anchorFile, niriumAnchorer } from "./anchor.js";

config();

async function main() {
  const secret = process.env.STELLAR_SECRET_KEY;
  if (!secret) throw new Error("STELLAR_SECRET_KEY is required (see .env.example)");

  const file = process.argv[2] ?? "sample.txt";
  const signer = Keypair.fromSecret(secret);
  const anchorer = niriumAnchorer(
    process.env.NIRIUM_API_URL ?? DEFAULT_NODE,
    process.env.NIRIUM_API_KEY ?? "",
  );

  const receipt = await anchorFile(file, signer, anchorer);

  console.log(`File:      ${file}`);
  console.log(`SHA-256:   ${receipt.hash}`);
  console.log(`Signer:    ${signer.publicKey()}`);
  console.log(`CID:       ${receipt.cid}`);
  console.log(`Anchored:  ${receipt.anchoredAt}`);
  console.log(`\nVerify it:\n  npm run verify -- ${receipt.cid} ${file}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
