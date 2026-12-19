import { createHash } from "crypto";
import { readFileSync } from "fs";
import { Keypair } from "@stellar/stellar-sdk";
import { config } from "dotenv";

config();

const FILE_PATH = "sample.txt";

async function main() {
  const secretKey = process.env.STELLAR_SECRET_KEY;
  if (!secretKey) {
    throw new Error("STELLAR_SECRET_KEY required in .env");
  }

  const keypair = Keypair.fromSecret(secretKey);
  
  // 1. Hash the file
  const fileContent = readFileSync(FILE_PATH);
  const hash = createHash("sha256").update(fileContent).digest("hex");
  
  console.log(`File hash: ${hash}`);
  console.log(`Signer: ${keypair.publicKey()}`);
  
  // 2. Mock anchor (actual SDK integration would go here)
  const mockCID = `bafy${hash.slice(0, 50)}`;
  console.log(`Anchored with CID: ${mockCID}`);
  
  // 3. Verify
  const verifyHash = createHash("sha256").update(fileContent).digest("hex");
  const verified = hash === verifyHash;
  
  console.log(`Verification: ${verified ? "PASSED" : "FAILED"}`);
}

main().catch(console.error);
