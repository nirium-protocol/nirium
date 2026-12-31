import "dotenv/config";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { Keypair } from "@stellar/stellar-sdk";
import { HTTPFacilitatorClient, x402ResourceServer } from "@x402/core/server";
import { createPaymentWrapper } from "@x402/mcp";
import { ExactStellarScheme } from "@x402/stellar/exact/server";
import { Agent } from "nirium";
import { z } from "zod";
import { buildPaidCallReceipt, NETWORK, RECEIPT_TAG } from "./shared.js";

const sellerAddress = process.env.SELLER_ADDRESS;
if (!sellerAddress) throw new Error("Set SELLER_ADDRESS to your own Stellar testnet G-address.");
if (!process.env.SELLER_SECRET) throw new Error("Set SELLER_SECRET to sign Audit Trail receipts.");
const facilitatorUrl = process.env.X402_FACILITATOR_URL;
if (!facilitatorUrl) throw new Error("Set X402_FACILITATOR_URL to a facilitator that supports Stellar testnet.");

const facilitator = new HTTPFacilitatorClient({ url: facilitatorUrl });
const resourceServer = new x402ResourceServer(facilitator);
resourceServer.register(NETWORK, new ExactStellarScheme());
await resourceServer.initialize();

const auditAgent = new Agent({
  apiKey: "",
  baseUrl: process.env.NIRIUM_AUDIT_URL ?? "https://nirium-agent.fly.dev",
});
const sellerKey = Keypair.fromSecret(process.env.SELLER_SECRET);
const mcp = new McpServer({ name: "nirium-paid-tools", version: "1.0.0" });

function paidRequirements(price: string) {
  return resourceServer.buildPaymentRequirements({
    scheme: "exact",
    network: NETWORK,
    payTo: sellerAddress!,
    price,
  });
}

async function registerPaidTools() {
  const receiptResults = new Map<string, unknown>();
  const receiptKey = (payload: unknown) => JSON.stringify(payload);

  const makePaid = async (price: string) => {
    const accepts = await paidRequirements(price);
    return createPaymentWrapper(resourceServer, {
      accepts,
      hooks: {
        onAfterExecution: async (ctx) => {
          // Failed tool results are cancelled by @x402/mcp before settlement.
          if (!ctx.result.isError) receiptResults.set(receiptKey(ctx.paymentPayload), ctx.result);
        },
        onAfterSettlement: async (ctx) => {
          const result = receiptResults.get(receiptKey(ctx.paymentPayload));
          receiptResults.delete(receiptKey(ctx.paymentPayload));
          if (!result) throw new Error("Missing tool result for successful settlement");
          const receipt = buildPaidCallReceipt({
            toolName: ctx.toolName,
            args: ctx.arguments,
            result,
            amount: ctx.paymentRequirements.amount,
            asset: ctx.paymentRequirements.asset,
            transaction: ctx.settlement.transaction ?? "",
          });
          const anchored = await auditAgent.anchorAuditRecord({
            // Spread the typed receipt into a plain record accepted by the SDK.
            record: { ...receipt },
            tag: RECEIPT_TAG,
            signer: sellerKey,
            signerId: "paid-mcp-seller",
          });
          console.error(JSON.stringify({
            event: "paid_call_receipt",
            toolName: ctx.toolName,
            transaction: ctx.settlement.transaction,
            cid: anchored.cid,
            contentSha256: anchored.contentSha256,
            attestedBy: anchored.attestedBy,
          }));
        },
      },
    });
  };

  const paidLookup = await makePaid("$0.01");
  const paidSummary = await makePaid("$0.03");
  const paidOverCap = await makePaid("$0.10");
  const paidFailure = await makePaid("$0.01");

  mcp.tool(
    "lookup_status",
    "Look up the status of a public demo job. Costs $0.01 USDC on Stellar testnet.",
    { jobId: z.string().min(1) },
    paidLookup(async ({ jobId }) => ({
      content: [{ type: "text", text: JSON.stringify({ jobId, status: "complete" }) }],
    })),
  );
  mcp.tool(
    "create_summary",
    "Create a longer summary for a public demo job. Costs $0.03 USDC on Stellar testnet.",
    { topic: z.string().min(1) },
    paidSummary(async ({ topic }) => ({
      content: [{ type: "text", text: JSON.stringify({ topic, summary: `Summary for: ${topic}` }) }],
    })),
  );
  mcp.tool(
    "export_archive",
    "Export a demo archive. Costs $0.10 USDC on Stellar testnet and is intended to exceed the default buyer cap.",
    { archiveId: z.string().min(1) },
    paidOverCap(async ({ archiveId }) => ({
      content: [{ type: "text", text: JSON.stringify({ archiveId, exported: true }) }],
    })),
  );
  mcp.tool(
    "run_failing_job",
    "Paid test tool that deliberately fails. The x402 wrapper must cancel settlement.",
    {},
    paidFailure(async () => ({
      content: [{ type: "text", text: "Deliberate demo failure" }],
      isError: true,
    })),
  );
  mcp.tool(
    "ping",
    "Free health check. Does not request payment.",
    {},
    async () => ({ content: [{ type: "text", text: "pong" }] }),
  );

  await mcp.connect(new StdioServerTransport());
}

await registerPaidTools();
