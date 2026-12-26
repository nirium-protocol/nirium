import "dotenv/config";
import { fileURLToPath } from "node:url";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createx402MCPClient } from "@x402/mcp";
import { createEd25519Signer } from "@x402/stellar";
import { ExactStellarScheme } from "@x402/stellar/exact/client";
import { capToStroops, isWithinSpendCap, NETWORK } from "./shared.js";

const secret = process.env.BUYER_SECRET;
if (!secret) throw new Error("Set BUYER_SECRET to your own Stellar testnet secret.");
const capUsd = process.env.SPEND_CAP_USD ?? "0.05";
capToStroops(capUsd);
const signer = createEd25519Signer(secret, NETWORK);

const client = createx402MCPClient({
  name: "nirium-paid-tools-buyer",
  version: "1.0.0",
  schemes: [{ network: NETWORK, client: new ExactStellarScheme(signer) }],
  autoPayment: true,
  onPaymentRequested: async ({ toolName, paymentRequired }) => {
    const stellar = paymentRequired.accepts.filter((item) => item.network === NETWORK);
    const allowed = stellar.length > 0 && stellar.every((item) =>
      isWithinSpendCap(item.amount, capUsd),
    );
    if (!allowed) {
      console.error(JSON.stringify({
        event: "payment_refused_before_signing",
        toolName,
        spendCap: capUsd,
        offered: stellar.map((item) => item.amount),
      }));
    }
    return allowed;
  },
});

const serverPath = fileURLToPath(new URL("./server.ts", import.meta.url));
const inheritedEnv = Object.fromEntries(
  Object.entries(process.env).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
);
const transport = new StdioClientTransport({
  command: process.execPath,
  args: ["--import", "tsx", serverPath],
  env: inheritedEnv,
});

try {
  await client.connect(transport);
  console.log("ping:", (await client.callTool("ping", {})).content);
  console.log("lookup_status:", (await client.callTool("lookup_status", { jobId: "demo-001" })).content);
  console.log("create_summary:", (await client.callTool("create_summary", { topic: "Stellar testnet" })).content);

  try {
    await client.callTool("export_archive", { archiveId: "demo-archive" });
    throw new Error("export_archive unexpectedly passed the configured spend cap");
  } catch (error) {
    console.log("export_archive refused before signing:", error instanceof Error ? error.message : String(error));
  }

  try {
    await client.callTool("run_failing_job", {});
    throw new Error("run_failing_job unexpectedly succeeded");
  } catch (error) {
    console.log("run_failing_job failed; server wrapper cancels settlement:", error instanceof Error ? error.message : String(error));
  }
} finally {
  await client.close();
}
