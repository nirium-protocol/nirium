import {
  parseLicenseToken,
  verifyLicense,
  licenseDigest,
  type LicenseCheck,
  type LicenseToken,
  type StellarNetwork,
} from "./license.js";

/** What a creator's 402 challenge asks for, before anything is signed. */
export interface Challenge {
  payTo: string;
  amount: string;
  asset: string;
  network: StellarNetwork;
}

export interface PaidFetch {
  (url: string): Promise<Response>;
}

export interface LicenseRun {
  url: string;
  challenge: Challenge;
  token: LicenseToken;
  check: LicenseCheck;
  digest: string;
  settlementTx?: string;
  explorerUrl?: string;
}

export function explorerTx(hash: string, network: StellarNetwork = "stellar:testnet"): string {
  const segment = network === "stellar:testnet" ? "testnet" : "public";
  return `https://stellar.expert/explorer/${segment}/tx/${hash}`;
}

/**
 * The x402 v2 server returns the settlement in the `PAYMENT-RESPONSE` header:
 * base64-encoded JSON whose `transaction` is the Stellar transaction hash.
 */
export function readSettlementTx(response: Response): string | undefined {
  const header = response.headers.get("PAYMENT-RESPONSE") ?? response.headers.get("X-PAYMENT-RESPONSE");
  if (!header) return undefined;
  try {
    const decoded = JSON.parse(Buffer.from(header, "base64").toString("utf8")) as unknown;
    return findTxHash(decoded);
  } catch {
    return undefined;
  }
}

function findTxHash(value: unknown): string | undefined {
  if (!value || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  for (const key of ["transaction", "txHash", "tx_hash", "hash", "transactionHash"]) {
    const candidate = record[key];
    if (typeof candidate === "string" && candidate.length > 0) return candidate;
  }
  for (const key of ["settleResponse", "settlement", "receipt", "payload"]) {
    const nested = findTxHash(record[key]);
    if (nested) return nested;
  }
  return undefined;
}

/** GETs the paid route without a payment and reads the 402 challenge. */
export async function readChallenge(
  url: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Challenge> {
  const res = await fetchImpl(url);
  if (res.status !== 402) throw new Error(`${url} answered HTTP ${res.status} without payment, expected 402`);
  const header = res.headers.get("PAYMENT-REQUIRED");
  if (!header) throw new Error(`${url} answered 402 without a PAYMENT-REQUIRED header`);
  const decoded = JSON.parse(Buffer.from(header, "base64").toString("utf8")) as {
    accepts?: Array<Record<string, unknown>>;
  };
  const accepted = decoded.accepts?.[0];
  if (!accepted) throw new Error(`${url} answered 402 with no accepted payment option`);
  const { payTo, amount, asset, network } = accepted;
  if (typeof payTo !== "string" || typeof amount !== "string" || typeof asset !== "string") {
    throw new Error(`${url} answered 402 without payTo, amount and asset`);
  }
  return {
    payTo,
    amount,
    asset,
    network: network === "stellar:pubnet" ? "stellar:pubnet" : "stellar:testnet",
  };
}

export interface LicenseOptions {
  url: string;
  assetId: string;
  /** The creator's public key: the only account this client will pay. */
  creatorPublicKey: string;
  /** The payer's public key; the license must be issued to it. */
  licensee: string;
  paidFetch: PaidFetch;
  fetchImpl?: typeof fetch;
}

/**
 * Reads the challenge, refuses to pay anyone but the creator, pays, then checks
 * that the token is signed by the account that was actually paid.
 */
export async function licenseAsset(options: LicenseOptions): Promise<LicenseRun> {
  const challenge = await readChallenge(options.url, options.fetchImpl ?? fetch);
  if (challenge.payTo !== options.creatorPublicKey) {
    throw new Error(
      `${options.url} asks to be paid at ${challenge.payTo}, not the creator ${options.creatorPublicKey}. `
      + "Refusing to pay an account that is not the creator.",
    );
  }

  const res = await options.paidFetch(options.url);
  if (!res.ok) throw new Error(`paid request to ${options.url} failed: HTTP ${res.status}`);

  const body = (await res.json()) as { ok?: boolean; token?: unknown };
  const token = parseLicenseToken(body.token);
  const check = verifyLicense(token, {
    issuerPublicKey: options.creatorPublicKey,
    assetId: options.assetId,
    licensee: options.licensee,
  });
  const settlementTx = readSettlementTx(res);

  return {
    url: options.url,
    challenge,
    token,
    check,
    digest: licenseDigest(token),
    ...(settlementTx ? { settlementTx, explorerUrl: explorerTx(settlementTx, challenge.network) } : {}),
  };
}
