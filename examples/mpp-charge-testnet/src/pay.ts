import { Agent } from "nirium";

export type PaidRequest = {
  status: number;
  body: unknown;
  /** The transaction the upstream server settled, taken from the Payment-Receipt header. */
  txHash?: string;
  receipt?: Record<string, unknown>;
  /** The 402 challenge the server sent first, for the record. */
  challenge?: string;
};

function readReceipt(response: Response): { hash?: string; receipt?: Record<string, unknown> } {
  const header = response.headers.get("payment-receipt");
  if (!header) return {};
  try {
    const receipt = JSON.parse(Buffer.from(header, "base64url").toString("utf8")) as Record<string, unknown>;
    const reference = typeof receipt.reference === "string" ? receipt.reference : undefined;
    return { hash: reference, receipt };
  } catch {
    return {};
  }
}

/** Asks for the challenge without paying, so the demo can show what the server wants. */
export async function probeChallenge(url: string): Promise<string | undefined> {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  await response.arrayBuffer();
  return response.status === 402 ? response.headers.get("www-authenticate") ?? undefined : undefined;
}

/**
 * One paid MPP Charge request, through Nirium's `initMpp()` / `mppFetch()`.
 * Nirium does not build the payment here: `mppx` picks the `stellar charge`
 * challenge, `@stellar/mpp` builds and signs the SEP-41 transfer, and the
 * server settles it. That is exactly the path that was broken.
 */
export async function payOnce(options: {
  url: string;
  secretKey: string;
  mode?: "pull" | "push";
}): Promise<PaidRequest> {
  const agent = new Agent({ apiKey: "unused-mpp-only" });
  agent.initMpp({ secretKey: options.secretKey, network: "stellar:testnet", mode: options.mode ?? "pull" });

  const response = await agent.mppFetch(options.url, { signal: AbortSignal.timeout(120_000) });
  const { hash, receipt } = readReceipt(response);
  const text = await response.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    // keep the raw text
  }
  return { status: response.status, body, txHash: hash, receipt };
}

export function explorerTx(hash: string): string {
  return `https://stellar.expert/explorer/testnet/tx/${hash}`;
}
