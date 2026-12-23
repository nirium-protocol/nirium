import { createHash, randomBytes } from "node:crypto";

import { Keypair, StrKey } from "@stellar/stellar-sdk";

export type StellarNetwork = "stellar:testnet" | "stellar:pubnet";

export interface LicenseAsset {
  id: string;
  title: string;
  kind: string;
}

export interface LicenseToken {
  version: 1;
  licenseId: string;
  asset: LicenseAsset;
  /** Creator public key that signs the token; the same key receives the payment. */
  issuer: string;
  /** Payer public key read from the payment that unlocked this call. */
  licensee: string;
  terms: string;
  network: StellarNetwork;
  price: string;
  issuedAt: string;
  signature: string;
}

export const LICENSE_TERMS =
  "One paid call licenses this asset to the licensee for retrieval and AI training use. "
  + "Non-exclusive, non-transferable, no resale.";

/**
 * Deterministic JSON: keys sorted at every level, so the bytes a creator signs
 * are the bytes anyone can rebuild from the token.
 */
export function canonicalize(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalize(v)}`).join(",")}}`;
}

/** The exact bytes covered by the creator's signature: every field but the signature. */
export function licensePayload(token: LicenseToken): string {
  const { signature: _signature, ...signed } = token;
  return canonicalize(signed);
}

/** SHA-256 of the signed payload, for citing a license without pasting it. */
export function licenseDigest(token: LicenseToken): string {
  return createHash("sha256").update(licensePayload(token)).digest("hex");
}

export interface IssueLicenseOptions {
  asset: LicenseAsset;
  issuer: Keypair;
  licensee: string;
  price: string;
  network: StellarNetwork;
  terms?: string;
  issuedAt?: Date;
  licenseId?: string;
}

export function issueLicense(options: IssueLicenseOptions): LicenseToken {
  if (!StrKey.isValidEd25519PublicKey(options.licensee)) {
    throw new Error(`licensee is not a Stellar public key: ${options.licensee}`);
  }
  const unsigned: Omit<LicenseToken, "signature"> = {
    version: 1,
    licenseId: options.licenseId ?? randomBytes(16).toString("hex"),
    asset: options.asset,
    issuer: options.issuer.publicKey(),
    licensee: options.licensee,
    terms: options.terms ?? LICENSE_TERMS,
    network: options.network,
    price: options.price,
    issuedAt: (options.issuedAt ?? new Date()).toISOString(),
  };
  const signature = Buffer.from(
    options.issuer.sign(Buffer.from(canonicalize(unsigned), "utf8")),
  ).toString("base64");
  return { ...unsigned, signature };
}

export interface LicenseExpectations {
  /** Public key of the creator that should have issued (and been paid) the token. */
  issuerPublicKey: string;
  assetId?: string;
  licensee?: string;
}

export interface LicenseCheck {
  ok: boolean;
  reasons: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseLicenseToken(value: unknown): LicenseToken {
  const token = isRecord(value) ? value : {};
  const asset = isRecord(token.asset) ? token.asset : {};
  const shapeOk =
    token.version === 1
    && typeof token.licenseId === "string"
    && typeof asset.id === "string"
    && typeof asset.title === "string"
    && typeof asset.kind === "string"
    && typeof token.issuer === "string"
    && typeof token.licensee === "string"
    && typeof token.terms === "string"
    && (token.network === "stellar:testnet" || token.network === "stellar:pubnet")
    && typeof token.price === "string"
    && typeof token.issuedAt === "string"
    && typeof token.signature === "string";
  if (!shapeOk) throw new Error("unexpected license token shape");
  return token as unknown as LicenseToken;
}

/** Verifies the creator's signature first, then the facts the buyer expects. */
export function verifyLicense(token: LicenseToken, expected: LicenseExpectations): LicenseCheck {
  const reasons: string[] = [];
  if (!StrKey.isValidEd25519PublicKey(token.issuer)) {
    return { ok: false, reasons: [`issuer is not a Stellar public key: ${token.issuer}`] };
  }
  let signatureValid = false;
  try {
    signatureValid = Keypair.fromPublicKey(token.issuer).verify(
      Buffer.from(licensePayload(token), "utf8"),
      Buffer.from(token.signature, "base64"),
    );
  } catch {
    signatureValid = false;
  }
  if (!signatureValid) reasons.push("signature does not verify against the issuer key");
  if (token.issuer !== expected.issuerPublicKey) {
    reasons.push(`issued by ${token.issuer}, expected ${expected.issuerPublicKey}`);
  }
  if (expected.assetId !== undefined && token.asset.id !== expected.assetId) {
    reasons.push(`token is for asset ${token.asset.id}, expected ${expected.assetId}`);
  }
  if (expected.licensee !== undefined && token.licensee !== expected.licensee) {
    reasons.push(`licensed to ${token.licensee}, expected ${expected.licensee}`);
  }
  return { ok: reasons.length === 0, reasons };
}
