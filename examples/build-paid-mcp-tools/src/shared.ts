import { createHash } from "node:crypto";

export const NETWORK = "stellar:testnet" as const;
export const RECEIPT_TAG = "wave12-paid-mcp-tools";

export function sha256Json(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(sortObject(value))).digest("hex");
}

function sortObject(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortObject);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => [key, sortObject(item)]),
    );
  }
  return value;
}

export function capToStroops(capUsd: string): bigint {
  if (!/^\d+(?:\.\d{1,7})?$/.test(capUsd) || Number(capUsd) <= 0) {
    throw new Error("SPEND_CAP_USD must be a positive decimal with at most 7 places");
  }
  const [whole, fraction = ""] = capUsd.split(".");
  return BigInt(whole) * 10_000_000n + BigInt(fraction.padEnd(7, "0"));
}

export function isWithinSpendCap(amount: string, capUsd: string): boolean {
  if (!/^\d+$/.test(amount)) return false;
  return BigInt(amount) <= capToStroops(capUsd);
}

export interface PaidCallReceipt {
  kind: "nirium-paid-mcp-call-v1";
  network: typeof NETWORK;
  toolName: string;
  argumentsSha256: string;
  resultSha256: string;
  price: { amount: string; asset: string };
  settlementTxHash: string;
}

export function buildPaidCallReceipt(input: {
  toolName: string;
  args: Record<string, unknown>;
  result: unknown;
  amount: string;
  asset: string;
  transaction: string;
}): PaidCallReceipt {
  if (!input.toolName || !input.asset || !input.transaction) {
    throw new Error("receipt requires tool name, asset and settlement transaction hash");
  }
  return {
    kind: "nirium-paid-mcp-call-v1",
    network: NETWORK,
    toolName: input.toolName,
    argumentsSha256: sha256Json(input.args),
    resultSha256: sha256Json(input.result),
    price: { amount: input.amount, asset: input.asset },
    settlementTxHash: input.transaction,
  };
}
