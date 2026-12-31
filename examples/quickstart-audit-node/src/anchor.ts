import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Keypair } from "@stellar/stellar-sdk";
import { Agent, type AuditAnchor } from "nirium";

/** Free testnet Audit Trail node, no API key needed. */
export const DEFAULT_NODE = "https://nirium-agent.fly.dev";
/** Node metadata; the testnet node expects the wave11- prefix. */
export const TAG = "wave11-quickstart-audit";

/** sha-256 hex of the file's bytes: the only thing that is anchored. */
export function hashFile(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

export interface Anchorer {
  anchor(sha256: string, signer: Keypair, tag: string): Promise<AuditAnchor>;
}

/**
 * Anchors through the published SDK. With `signer` the SDK signs
 * `nirium-audit-v1:<hash>`, sends only the public key and the signature, and
 * throws if the node does not confirm the key.
 */
export function niriumAnchorer(baseUrl = DEFAULT_NODE, apiKey = ""): Anchorer {
  const client = new Agent({ apiKey, baseUrl });
  return {
    anchor: (hash, signer, tag) =>
      client.anchorAuditRecord({ hash, tag, signer, signerId: "quickstart-audit-node" }),
  };
}

export interface Receipt {
  hash: string;
  cid: string;
  anchoredAt: string;
  attestedBy?: string;
}

/** Hash a file, anchor the hash and check the node anchored exactly that hash. */
export async function anchorFile(
  path: string,
  signer: Keypair,
  anchorer: Anchorer,
  tag = TAG,
): Promise<Receipt> {
  const hash = hashFile(path);
  const res = await anchorer.anchor(hash, signer, tag);
  const anchored = String(res.contentSha256 ?? res.content_sha256 ?? "").toLowerCase();
  if (anchored !== hash) {
    throw new Error(`node anchored ${anchored || "nothing"}, expected ${hash}`);
  }
  return { hash, cid: res.cid, anchoredAt: res.anchoredAt, attestedBy: res.attestedBy };
}
