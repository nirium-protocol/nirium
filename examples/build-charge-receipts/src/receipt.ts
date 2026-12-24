// One receipt per charge for an x402 `batch-settlement` seller (shape of
// Fermah Pay's facilitator interface, docs/api/x402.md in fermah-xyz/fermah-pay-stellar).
//
// After `/settle` succeeds the seller knows things the charge never stores: the
// resource URL and the request it paid for. On-chain a charge is only owner,
// charge id, amount and outcome; in the gateway it is buyer, amount and ids.
// This record puts the resource and the request inside a record the seller
// signs with its own key, so every charge can answer "what was this for?".
import { createHash } from 'node:crypto';
import { Keypair } from '@stellar/stellar-sdk';
import { Agent } from 'nirium';

/** The parts of the x402 `/settle` request body this record uses. */
export interface SettleRequest {
  x402Version: number;
  paymentPayload: {
    resource?: { url?: string };
    payload: { payer: string; commitment: string };
  };
  paymentRequirements: {
    scheme: string;
    network: string;
    amount: string;
    asset: string;
    payTo: string;
  };
}

/** The parts of the `SettleResponse` this record uses. */
export interface SettleResponse {
  success: boolean;
  /** The commitment: maps one to one to the charge. */
  transaction?: string;
  extensions?: {
    prepaidLedger?: {
      chargeId?: string;
      contractChargeId?: string;
      state?: string;
      outcome?: string;
      replayed?: boolean;
    };
  };
}

/** What the seller served for this charge. Hash bodies, never store them. */
export interface ServedRequest {
  method: string;
  /** Path and query, no host. */
  path: string;
  /** sha-256 hex of the request body, if any. */
  bodySha256?: string;
  /** sha-256 hex of the response the buyer got, if you want delivery bound too. */
  responseSha256?: string;
}

export const RECORD_KIND = 'x402-charge-receipt-v1';

export const sha256Hex = (data: string | Uint8Array): string =>
  createHash('sha256').update(data).digest('hex');

/**
 * Decide whether this settle answer gets a receipt. Only the first successful
 * settle of a commitment does: a `replayed` answer is the same charge again.
 */
export function shouldAnchor(res: SettleResponse): boolean {
  return res.success === true && !res.extensions?.prepaidLedger?.replayed;
}

/**
 * Build the record. Everything a dispute needs is inside it: the resource, the
 * request, the commitment and the charge ids. Throws when a field is missing,
 * because a receipt without them would not answer what the charge was for.
 */
export function buildChargeRecord(
  req: SettleRequest,
  res: SettleResponse,
  served: ServedRequest,
  settledAt: string,
): Record<string, unknown> {
  const ledger = res.extensions?.prepaidLedger;
  const resource = req.paymentPayload.resource?.url;
  const commitment = req.paymentPayload.payload.commitment;
  if (!resource) throw new Error('charge receipt: the payment payload has no resource.url');
  if (!ledger?.chargeId) throw new Error('charge receipt: the settle answer has no prepaidLedger.chargeId');
  if (res.transaction !== commitment) {
    throw new Error('charge receipt: the settle answer is for another commitment');
  }
  if (!served.method || !served.path) throw new Error('charge receipt: method and path are required');
  return {
    kind: RECORD_KIND,
    network: req.paymentRequirements.network,
    scheme: req.paymentRequirements.scheme,
    payTo: req.paymentRequirements.payTo,
    asset: req.paymentRequirements.asset,
    amount: req.paymentRequirements.amount,
    payer: req.paymentPayload.payload.payer,
    commitment,
    chargeId: ledger.chargeId,
    ...(ledger.contractChargeId ? { contractChargeId: ledger.contractChargeId } : {}),
    resource,
    request: served,
    // The resource and the request come from the seller's own /settle call:
    // neither the gateway nor the chain stores them, so the record says so.
    resourceAssertedBy: 'seller',
    settledAt,
  };
}

/** The statement the Nirium node checks: `nirium-audit-v1:<sha256(JSON.stringify(record))>`. */
export function signRecord(record: Record<string, unknown>, seller: Keypair, id = 'x402-seller') {
  const contentSha256 = sha256Hex(JSON.stringify(record));
  const signature = Buffer.from(seller.sign(Buffer.from(`nirium-audit-v1:${contentSha256}`, 'utf8'))).toString('base64');
  return { contentSha256, agent: { key: seller.publicKey(), signature, id } };
}

/**
 * Anchor the signed record. Call it after `/settle` succeeded, outside the
 * request path (a queue, or after the response was sent): the charge never
 * waits on it, and a failure here does not touch the payment.
 */
export async function anchorChargeReceipt(
  record: Record<string, unknown>,
  seller: Keypair,
  opts: { baseUrl: string; tag?: string; id?: string },
) {
  const { contentSha256, agent } = signRecord(record, seller, opts.id);
  const nirium = new Agent({ apiKey: '', baseUrl: opts.baseUrl });
  const out = await nirium.anchorAuditRecord({ record, tag: opts.tag ?? 'x402-charge', agent });
  if (out.contentSha256?.toLowerCase() !== contentSha256 || out.attestedBy !== seller.publicKey()) {
    throw new Error('charge receipt: the node did not confirm the record hash and the seller key');
  }
  return { cid: out.cid, contentSha256, anchoredAt: out.anchoredAt };
}
