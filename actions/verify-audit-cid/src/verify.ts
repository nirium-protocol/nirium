import crypto from 'node:crypto';
import { StrKey } from '@stellar/stellar-base';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { checkReceiptExtensions, type ReceiptExtensionResult } from './receipt-extensions.js';

export type SignatureStatus = 'valid' | 'invalid' | 'absent';

// Post-quantum key registration, same rule as `nirium verify` (nirium-cli) and
// nirium.xyz/verify: only the account's FIRST successful, self-sourced
// `manage_data nirium-pq-v1` entry counts (its value is sha-256 of the raw
// ML-DSA-65 key). Anyone holding the account's ed25519 key can add an entry, so
// once ed25519 breaks an attacker could register a key of their own and anchor
// after it; the first entry was written while ed25519 still held.
export type PqRegistrationStatus = 'before-anchor' | 'after-anchor' | 'not-first' | 'not-found' | 'unknown';
export interface PqRegistration {
  status: PqRegistrationStatus;
  horizon?: string;
  txHash?: string;
  registeredAt?: string;
  error?: string;
}
export const PQ_REGISTRATION_KEY = 'nirium-pq-v1';
const PQ_KEY_BYTES = 1952;
const PQ_SIGNATURE_BYTES = 3309;
const HORIZON_BY_NETWORK: Record<string, string> = {
  'stellar:pubnet': 'https://horizon.stellar.org',
  'stellar:testnet': 'https://horizon-testnet.stellar.org',
};

export interface AuditDocument {
  version?: string;
  node?: string;
  content_sha256?: string;
  record?: Record<string, unknown>;
  agent?: {
    id?: string;
    key: string;
    alg?: string;
    statement?: string;
    signature: string;
  };
  // Optional second signature (ML-DSA-65, NIST FIPS 204) over the same statement as `agent`.
  pq?: {
    alg?: string;
    key?: string;
    signature?: string;
    statement?: string;
  };
  network?: string;
  tag?: string;
  anchoredAt?: string;
}

export interface VerifyResult {
  ok: boolean;
  cid?: string;
  gateway?: string;
  url?: string;
  // Set when fetched from a gateway: true when the served bytes recompute to
  // the requested CID. Absent for offline checks of a document already in hand.
  cidMatch?: boolean;
  hashMatch: boolean;
  // true when the document has no `record` field (the self-serve
  // /api/audit/log hash-only mode: the caller's evidence never touches
  // Nirium, only its hash does). hashMatch is then trivially true - there
  // is no record here to recompute against - and the real guarantee comes
  // from the signature check below, over the declared hash.
  hashOnly: boolean;
  expectedHash: string;
  computedHash: string;
  signatureStatus: SignatureStatus;
  signerKey?: string;
  statement?: string;
  declaredStatement?: string;
  agentId?: string;
  // 'absent' when the document has no `pq` block. 'valid' needs a valid agent
  // signature next to it; a `pq` that is invalid, or has no valid agent, fails the document.
  pqStatus: SignatureStatus;
  // Receipt extensions v1. `present` is false for every record without `ext`, which is not checked.
  extensions: ReceiptExtensionResult;
  // Set by fetchAndVerifyCid when pqStatus is 'valid'.
  pqRegistration?: PqRegistration;
  error?: string;
}

export interface VerifyOptions {
  // A document only verifies with a valid agent signature unless this is false.
  // Default true since #567: an unsigned record proves only that its bytes match
  // its hash, not who declared it, and a record changed, re-hashed and stripped
  // of its signature also matches its hash. Pass false to accept unsigned
  // records on integrity alone (signatureStatus 'absent').
  requireSignature?: boolean;
}

export interface FetchAndVerifyOptions extends VerifyOptions {
  gateway?: string;
  gateways?: string[];
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  retries?: number;
  // Fail unless the document has a valid `pq` whose key is the first one the
  // signer's account registered, before the anchor.
  requirePq?: boolean;
  // Horizon used for the key registration lookup. Default: from the document's `network`.
  horizonUrl?: string;
}

// Tried in order until one answers. Filebase's dedicated gateway goes first:
// it is not shared with other npm/IPFS consumers, so it does not hit the
// rate limit that ipfs.io and dweb.link apply to their public gateways
// (confirmed live, 6 Nov 2026: 5/5 requests 200 on Filebase, while ipfs.io
// has returned 429 for this CID). ipfs.io and dweb.link stay as fallback
// in case Filebase itself has an outage.
export const DEFAULT_GATEWAYS: readonly string[] = [
  'https://nirium.myfilebase.com/ipfs/',
  'https://ipfs.io/ipfs/',
  'https://dweb.link/ipfs/',
];

export function normalizeGatewayUrl(gatewayUrl: string, cid: string): string {
  const trimmed = gatewayUrl.trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw new Error('Gateway URL must not be empty');
  }
  if (trimmed.endsWith('/ipfs')) {
    return `${trimmed}/${cid}`;
  }
  return `${trimmed}/ipfs/${cid}`;
}

export function decodeStellarPublicKey(gAddress: string): Buffer {
  if (!/^G[A-Z2-7]{55}$/.test(gAddress)) {
    throw new Error(`Invalid Stellar public key format: ${gAddress}`);
  }
  const rawBytes = StrKey.decodeEd25519PublicKey(gAddress);
  return Buffer.from(rawBytes);
}

export function verifyEd25519Signature(pubKeyGAddress: string, statement: string, base64Signature: string): boolean {
  try {
    const rawPubKey = decodeStellarPublicKey(pubKeyGAddress);
    const spkiHeader = Buffer.from('302a300506032b6570032100', 'hex');
    const keyObject = crypto.createPublicKey({
      key: Buffer.concat([spkiHeader, rawPubKey]),
      format: 'der',
      type: 'spki',
    });

    const signatureBuf = Buffer.from(base64Signature, 'base64');
    return crypto.verify(null, Buffer.from(statement), keyObject, signatureBuf);
  } catch {
    return false;
  }
}

export function computeRecordHash(record: Record<string, unknown> | undefined): string {
  const recordStr = record ? JSON.stringify(record) : '';
  return crypto.createHash('sha256').update(recordStr).digest('hex');
}

// ML-DSA-65 (FIPS 204, pure, empty context) over the statement the verifier rebuilt,
// never over the `statement` written in the document.
export function verifyMlDsa65(pq: AuditDocument['pq'], statement: string): boolean {
  try {
    if (!pq || pq.alg !== 'ml-dsa-65' || typeof pq.key !== 'string' || typeof pq.signature !== 'string') return false;
    const key = Buffer.from(pq.key, 'base64');
    const signature = Buffer.from(pq.signature, 'base64');
    if (key.length !== PQ_KEY_BYTES || signature.length !== PQ_SIGNATURE_BYTES) return false;
    return ml_dsa65.verify(signature, Buffer.from(statement, 'utf8'), key);
  } catch {
    return false;
  }
}

// Reads the signer's history on Horizon (oldest first) for its first `nirium-pq-v1`
// registration. 'unknown' (Horizon down, or a history longer than maxPages) is not
// the same as 'not-found'.
export async function checkPqRegistration(
  doc: AuditDocument,
  fetchFn: typeof fetch,
  { horizonUrl, timeoutMs = 8_000, maxPages = 25 }: { horizonUrl?: string; timeoutMs?: number; maxPages?: number } = {},
): Promise<PqRegistration> {
  const account = doc.agent?.key ?? '';
  const base = (horizonUrl || HORIZON_BY_NETWORK[doc.network ?? ''] || '').replace(/\/+$/, '');
  if (!base) return { status: 'unknown', error: `No Horizon for network "${doc.network}"; set the horizon input` };
  if (!doc.pq?.key) return { status: 'unknown', horizon: base, error: 'No pq key' };
  const want = crypto.createHash('sha256').update(Buffer.from(doc.pq.key, 'base64')).digest('base64');
  let url: string | undefined = `${base}/accounts/${account}/operations?order=asc&limit=200`;
  try {
    for (let page = 0; url && page < maxPages; page += 1) {
      const res = await fetchFn(url, { signal: AbortSignal.timeout(timeoutMs) });
      if (res.status === 404) return { status: 'not-found', horizon: base };
      if (!res.ok) return { status: 'unknown', horizon: base, error: `Horizon answered ${res.status}` };
      const body = (await res.json()) as { _embedded?: { records?: any[] }; _links?: { next?: { href?: string } } };
      const records = body?._embedded?.records ?? [];
      const first = records.find((op) => op.type === 'manage_data' && op.name === PQ_REGISTRATION_KEY
        && typeof op.value === 'string' && op.value !== ''
        && op.transaction_successful !== false && op.source_account === account);
      if (first) {
        if (first.value !== want) {
          return { status: 'not-first', horizon: base, txHash: first.transaction_hash, registeredAt: first.created_at };
        }
        const before = typeof doc.anchoredAt === 'string' && Date.parse(first.created_at) < Date.parse(doc.anchoredAt);
        return { status: before ? 'before-anchor' : 'after-anchor', horizon: base, txHash: first.transaction_hash, registeredAt: first.created_at };
      }
      if (records.length < 200) return { status: 'not-found', horizon: base };
      url = body?._links?.next?.href;
    }
    return { status: 'unknown', horizon: base, error: `account history longer than ${maxPages * 200} operations, not fully read` };
  } catch (err: unknown) {
    return { status: 'unknown', horizon: base, error: err instanceof Error ? err.message : String(err) };
  }
}

export function verifyAuditDocument(doc: AuditDocument, cid?: string, opts: VerifyOptions = {}): VerifyResult {
  if (!doc || typeof doc !== 'object') {
    return {
      ok: false,
      cid,
      hashMatch: false,
      hashOnly: false,
      expectedHash: '',
      computedHash: '',
      signatureStatus: 'absent',
      pqStatus: 'absent',
      extensions: { present: false, ok: true, checks: [] },
      error: 'Invalid audit document format',
    };
  }

  const expectedHash = doc.content_sha256 || '';
  const hashOnly = doc.record === undefined;
  // Full-record documents: recompute the hash from the embedded record and
  // compare. Hash-only documents (produced by /api/audit/log without a
  // `record` body) never send the original evidence to Nirium, so there is
  // nothing here to recompute against. That this exact JSON was not altered
  // after anchoring comes from the CID, which fetchAndVerifyCid recomputes from
  // the served bytes (this function alone does not: it only sees the parsed
  // document). The signature check below, over the declared hash, is what
  // proves the signer actually attested to it.
  const computedHash = hashOnly ? expectedHash : computeRecordHash(doc.record);
  const hashMatch = expectedHash.length > 0 && expectedHash === computedHash;

  let signatureStatus: SignatureStatus = 'absent';
  let signerKey: string | undefined;
  let statement: string | undefined;
  let declaredStatement: string | undefined;
  let agentId: string | undefined;

  if (doc.agent && doc.agent.key && doc.agent.signature) {
    signerKey = doc.agent.key;
    agentId = doc.agent.id;
    statement = `nirium-audit-v1:${computedHash}`;
    declaredStatement = doc.agent.statement;

    const isValidSig = verifyEd25519Signature(signerKey, statement, doc.agent.signature);
    signatureStatus = isValidSig ? 'valid' : 'invalid';
  }

  // A pq signature alone says nothing about the signer: it needs a valid agent next to it.
  let pqStatus: SignatureStatus = 'absent';
  if (doc.pq !== undefined) {
    pqStatus = signatureStatus === 'valid' && statement !== undefined && verifyMlDsa65(doc.pq, statement) ? 'valid' : 'invalid';
  }

  // A pass needs at least one check that actually ran and passed, same rule
  // as nirium-cli. "Nothing failed" is not enough: a hash-only document has
  // no record to recompute, so hashMatch above is trivially true, and with
  // no agent block nothing was checked at all. Before this, an unsigned
  // hash-only document with any content_sha256 came back verified: true.
  // In record mode the recomputed hash is a real check, so an unsigned
  // record still passes on integrity alone (signature_valid says absent).
  const hashChecked = !hashOnly && hashMatch;
  const extensions = checkReceiptExtensions(doc.record);
  const anyFailed = !hashMatch || signatureStatus === 'invalid' || pqStatus === 'invalid' || !extensions.ok;
  const anyPassed = hashChecked || signatureStatus === 'valid';
  const requireSignature = opts.requireSignature !== false;
  const signatureMissing = requireSignature && signatureStatus === 'absent';
  const ok = !anyFailed && anyPassed && !signatureMissing;
  const nothingVerified = !anyFailed && !anyPassed;

  return {
    ok,
    cid,
    hashMatch,
    hashOnly,
    expectedHash,
    computedHash,
    signatureStatus,
    signerKey,
    statement,
    declaredStatement,
    agentId,
    pqStatus,
    extensions,
    ...(nothingVerified
      ? { error: 'Nothing verified: hash-only document without an agent signature. Its content_sha256 cannot be checked here and no signature vouches for it.' }
      : signatureMissing
        ? { error: 'Not signed: the record matches its hash (integrity only), but no agent signature says who declared it. Set require-signature: false to accept unsigned records.' }
        : {}),
  };
}

// A gateway is not trusted to serve the bytes of the CID it was asked for: the
// CID is recomputed from the bytes it served. The node pins each document as one
// UnixFS file of one block (CIDv0: dag-pb, sha2-256), so the CID is the sha-256
// of that block. `ipfs add` splits files above 256 KiB into several blocks; a
// Nirium document is a few KB, so a bigger one is refused, not trusted.
export const MAX_SINGLE_BLOCK_BYTES = 262_144;
const CID_V0 = /^Qm[1-9A-HJ-NP-Za-km-z]{44}$/;
const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function varint(n: number): Buffer {
  const out: number[] = [];
  while (n >= 0x80) {
    out.push((n & 0x7f) | 0x80);
    n = Math.floor(n / 128);
  }
  out.push(n);
  return Buffer.from(out);
}

function pbVarintField(tag: number, value: number): Buffer {
  return Buffer.concat([varint(tag << 3), varint(value)]);
}

function pbBytesField(tag: number, bytes: Uint8Array): Buffer {
  return Buffer.concat([varint((tag << 3) | 2), varint(bytes.length), Buffer.from(bytes)]);
}

function base58(bytes: Uint8Array): string {
  let n = BigInt(`0x${Buffer.from(bytes).toString('hex')}`);
  let s = '';
  while (n > 0n) {
    s = BASE58[Number(n % 58n)] + s;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    s = `1${s}`;
  }
  return s;
}

// CIDv0 of a file stored as one UnixFS block, as `ipfs add` (CIDv0) and the
// node's pinning produce it. Checked against live anchors on 2 Dec 2026.
export function computeCidV0(bytes: Uint8Array): string {
  const unixfs = Buffer.concat([pbVarintField(1, 2), pbBytesField(2, bytes), pbVarintField(3, bytes.length)]);
  const block = pbBytesField(1, unixfs);
  const digest = crypto.createHash('sha256').update(block).digest();
  return base58(Buffer.concat([Buffer.from([0x12, 0x20]), digest]));
}

class CidMismatchError extends Error {}

async function fetchJsonWithTimeout(
  url: string,
  cid: string,
  fetchFn: typeof fetch,
  timeoutMs: number,
): Promise<AuditDocument> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, {
      signal: controller.signal,
      headers: {
        accept: 'application/json',
      },
    });
    if (!res.ok) {
      throw new Error(`IPFS gateway returned HTTP ${res.status}`);
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length > MAX_SINGLE_BLOCK_BYTES) {
      throw new CidMismatchError('Gateway served more than one IPFS block; its CID cannot be recomputed here');
    }
    const served = computeCidV0(bytes);
    if (served !== cid) {
      throw new CidMismatchError(`Gateway served bytes that do not match the CID (they hash to ${served})`);
    }
    return JSON.parse(Buffer.from(bytes).toString('utf8')) as AuditDocument;
  } finally {
    clearTimeout(timeout);
  }
}

export async function fetchAndVerifyCid(
  cid: string,
  options: FetchAndVerifyOptions = {},
): Promise<VerifyResult> {
  const gateways =
    options.gateways && options.gateways.length > 0
      ? options.gateways
      : options.gateway
        ? [options.gateway]
        : DEFAULT_GATEWAYS;

  const fetchFn = options.fetchFn || globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 15_000;
  const retries = options.retries ?? 1;

  let lastError = '';
  let lastGateway = gateways[0] ?? '';
  let lastUrl = '';

  if (!CID_V0.test(cid)) {
    return {
      ok: false,
      cid,
      cidMatch: false,
      hashMatch: false,
      hashOnly: false,
      expectedHash: '',
      computedHash: '',
      signatureStatus: 'absent',
      pqStatus: 'absent',
      extensions: { present: false, ok: true, checks: [] },
      error: 'Only CIDv0 (Qm...) CIDs, as the Nirium node returns them, can be checked against the served bytes',
    };
  }

  for (const gw of gateways) {
    let url = '';
    try {
      url = normalizeGatewayUrl(gw, cid);
    } catch (err: unknown) {
      lastError = err instanceof Error ? err.message : String(err);
      lastGateway = gw;
      continue;
    }
    lastGateway = gw;
    lastUrl = url;

    for (let attempt = 0; attempt <= retries; attempt += 1) {
      try {
        const doc = await fetchJsonWithTimeout(url, cid, fetchFn, timeoutMs);
        const result: VerifyResult = {
          ...verifyAuditDocument(doc, cid, { requireSignature: options.requireSignature }),
          cidMatch: true,
          gateway: gw,
          url,
        };
        // checkPqRegistration never throws, so a Horizon problem is never read as a gateway failure.
        if (result.pqStatus === 'valid') {
          result.pqRegistration = await checkPqRegistration(doc, fetchFn, { horizonUrl: options.horizonUrl });
        }
        if (options.requirePq && result.ok && !(result.pqStatus === 'valid' && result.pqRegistration?.status === 'before-anchor')) {
          result.ok = false;
          result.error = result.pqStatus === 'absent'
            ? 'No post-quantum signature (pq) in this document, and require-pq is set.'
            : `The post-quantum key is not the first one the signer's account registered, before this receipt (registration: ${result.pqRegistration?.status ?? 'not checked'}), and require-pq is set.`;
        }
        return result;
      } catch (err: unknown) {
        lastError = err instanceof Error ? err.message : String(err);
        // Wrong bytes will not become right on a retry: try the next gateway.
        if (err instanceof CidMismatchError) break;
      }
    }
  }

  return {
    ok: false,
    cid,
    cidMatch: false,
    gateway: lastGateway,
    url: lastUrl,
    hashMatch: false,
    hashOnly: false,
    expectedHash: '',
    computedHash: '',
    signatureStatus: 'absent',
    pqStatus: 'absent',
    extensions: { present: false, ok: true, checks: [] },
    error: `Failed to fetch CID from gateway: ${lastError}`,
  };
}
