// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nirium Protocol Contributors

// Payout proofs before signing (docs/receipt-extensions-v1.md, section 5). The same reading of the
// draft as policy/payto-proof.mjs in nirium-protocol/nirium-base, -arbitrum, -avalanche and -solana.
//
// Checks that the payTo of a 402 is an address the seller publishes, following the draft x402
// Payout Proofs (version "x402payto1", https://github.com/x402-foundation/x402/issues/4320). Not a
// standard yet. A seller who publishes nothing is never blocked: only `mismatch` is a verdict.
//
// Sources, for the exact host of the paid URL:
//   DNS TXT at _x402-payto.<host>, through DNS over HTTPS (DNS decides when it has any proof);
//   https://<host>/.well-known/x402-payto.json, no redirects, at most 64 KB, at most 20 entries.
//
// Limits: the exact host only (a proof published only on a parent domain reads `absent`) and no
// history (`history` is always "none"). Signatures are reported and never change the outcome. The
// draft defines them for 0x and Solana addresses; on a Stellar address one is `unverifiable`.
// The proof itself still counts: it binds through whoever controls the domain.

/** What the seller's domain says about one payTo. */
export type PayToOutcome = 'verified' | 'mismatch' | 'forwarded' | 'absent' | 'malformed' | 'unchecked';
export interface PayToProof { address: string; namespace?: string; issued?: string; signature?: string }
export type PayToSignature = 'valid' | 'invalid' | 'unverifiable' | 'none';
export interface PayToProofResult {
    outcome: PayToOutcome;
    host: string;
    history: 'none';
    forwardedList?: 'none' | 'valid' | 'invalid' | 'unproven-signer';
    source?: 'dns' | 'site';
    level?: string;
    issued?: string;
    signature?: PayToSignature;
    detail?: string;
}
export type PayToDnsAnswer = { status: 'ok'; records: string[] } | { status: 'nxdomain' } | { status: 'error'; detail?: string };
export type PayToFileAnswer = { status: 'ok'; body: any } | { status: 'absent'; detail?: string } | { status: 'error'; detail?: string } | { status: 'malformed'; detail: string };
export interface PayToProofOptions {
    fetch?: typeof globalThis.fetch;
    /** Replaces DNS over HTTPS (Cloudflare) with your own resolver. */
    resolveTxt?: (name: string, o: { signal?: AbortSignal }) => Promise<PayToDnsAnswer>;
    now?: () => number;
    signal?: AbortSignal;
}

export const PAYTO_PROOF_VERSION = "x402payto1";
export const PAYTO_OUTCOMES = Object.freeze(["verified", "mismatch", "forwarded", "absent", "malformed", "unchecked"]);
const MAX_FILE_BYTES = 64 * 1024;
const MAX_ENTRIES = 20;
const NAMESPACE_RE = /^[-a-z0-9]{3,8}$/;
const EVM_RE = /^0x[0-9a-fA-F]{40}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

const utf8 = (t: string) => new TextEncoder().encode(t);
const isEvm = (a: string) => EVM_RE.test(a);
export const sameAddress = (a: string, b: string) => (isEvm(a) && isEvm(b) ? a.toLowerCase() === b.toLowerCase() : a === b);

/** The chain family of the quote: the CAIP-2 namespace, else eip155 for a 0x address, else null (unknown). */
export function quoteFamily(payTo: string, network?: string | null): string | null {
  if (typeof network === "string" && network.includes(":")) return network.split(":")[0];
  return isEvm(payTo) ? "eip155" : null;
}

const proofFamily = (p: PayToProof): string | null => p.namespace ?? (isEvm(p.address) ? "eip155" : null);

// One proof's namespace rules (shared by DNS `n` and file `namespace`). Returns an error string or null.
function namespaceProblem(address: string, namespace?: string): string | null {
  if (namespace === undefined) return null;
  if (!NAMESPACE_RE.test(namespace)) return `namespace ${JSON.stringify(namespace)} is not a CAIP-2 namespace`;
  if (namespace === "eip155" && !isEvm(address)) return "namespace eip155 on an address that is not 0x";
  return null;
}

/**
 * Parses one TXT record text (already joined and unquoted). Returns null when it is not an
 * x402payto1 record (ignored), { proof } or { malformed: reason }.
 */
export function parseTxtRecord(text: string): { proof?: PayToProof; malformed?: string } | null {
  const fields: Record<string, string | undefined> = {};
  for (const part of String(text).split(";")) {
    const i = part.indexOf("=");
    if (i < 0) { if (part.trim()) fields[part.trim().toLowerCase()] = ""; continue; }
    fields[part.slice(0, i).trim().toLowerCase()] = part.slice(i + 1).trim();
  }
  if (fields.v !== PAYTO_PROOF_VERSION) return null;
  if (!fields.a) return { malformed: "record has no a=" };
  const ns = fields.n;
  const problem = namespaceProblem(fields.a, ns);
  if (problem) return { malformed: problem };
  if (fields.s && !fields.d) return { malformed: "s= without d=" };
  return { proof: { address: fields.a, namespace: ns, issued: fields.d || undefined, signature: fields.s || undefined } };
}

/** DNS-over-HTTPS answers print TXT data quoted (RFC 1035) or bare: returns the joined, unquoted text. */
export function normalizeTxtData(data: unknown): string {
  const s = String(data).trim();
  if (!s.startsWith('"')) return s;
  // One pass, no backtracking: each quoted string is read once; an unterminated one is ignored.
  let out = "";
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== '"') continue;
    let j = i + 1;
    let part = "";
    for (; j < s.length && s[j] !== '"'; j++) {
      if (s[j] === "\\" && j + 1 < s.length) {
        const d = s.slice(j + 1, j + 4);
        if (/^\d{3}$/.test(d)) { part += String.fromCharCode(Number(d)); j += 3; }
        else { part += s[j + 1]; j += 1; }
      } else {
        part += s[j];
      }
    }
    if (j >= s.length) break;
    out += part;
    i = j;
  }
  return out;
}

/** Parses the well-known file body (already JSON-parsed). Returns { proofs, forwarded } or { malformed }. */
export function parsePayToFile(body: any, host: string): { malformed?: string; proofs: PayToProof[]; forwarded?: any } {
  if (body === null || typeof body !== "object" || Array.isArray(body)) return { proofs: [], malformed: "file is not a JSON object" };
  if (body.version !== 1) return { proofs: [], malformed: `file version ${JSON.stringify(body.version)} is not 1` };
  if (typeof body.domain !== "string" || body.domain.toLowerCase() !== host) return { proofs: [], malformed: `file domain ${JSON.stringify(body.domain)} is not ${host}` };
  if (!Array.isArray(body.payTo)) return { proofs: [], malformed: "file has no payTo list" };
  const proofs: PayToProof[] = [];
  for (const e of body.payTo.slice(0, MAX_ENTRIES)) {
    const entry = typeof e === "string" ? { address: e } : e;
    if (!entry || typeof entry.address !== "string" || !entry.address) return { proofs: [], malformed: "a payTo entry has no address" };
    const ns = entry.namespace ?? (typeof entry.network === "string" && entry.network.includes(":") ? entry.network.split(":")[0] : undefined);
    const problem = namespaceProblem(entry.address, ns);
    if (problem) return { proofs: [], malformed: problem };
    proofs.push({ address: entry.address, namespace: ns, issued: entry.issued, signature: entry.signature });
  }
  return { proofs, forwarded: body.forwarded };
}

const MAX_FORWARDED = 256;
const utf8Compare = (a: string, b: string) => {
  const x = utf8(a), y = utf8(b);
  for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i] - y[i];
  return x.length - y.length;
};

/** The message a forwarded list signs (spec section 4.4): 0x lower-cased, de-duplicated, sorted by UTF-8 bytes. */
export function forwardedListMessage(domain: string, issued: string, addresses: string[]): string {
  const lines = [...new Set(addresses.map((a) => (isEvm(a) ? a.toLowerCase() : a)))].sort(utf8Compare);
  return `x402 payout forwarding\n\nDomain: ${domain.toLowerCase()}\nIssued: ${issued}\nForwarded:\n${lines.join("\n")}`;
}

/**
 * Status of a host's forwarded list: "valid" | "invalid" | "unproven-signer". `own` is the host's
 * proof set at the deciding level; only a 0x signer in it can sign the list (EIP-191).
 */
export async function forwardedListStatus(fwd: any, domain: string, own: PayToProof[], now = Date.now()): Promise<'valid' | 'invalid' | 'unproven-signer'> {
  if (!fwd || typeof fwd !== "object" || !Array.isArray(fwd.addresses)) return "invalid";
  if (fwd.addresses.length > MAX_FORWARDED) return "invalid";
  if (!fwd.addresses.every((a: unknown) => typeof a === "string" && a.length > 0)) return "invalid";
  if (typeof fwd.signer !== "string" || !isEvm(fwd.signer)) return "invalid";
  if (!own.some((p) => sameAddress(p.address, fwd.signer))) return "unproven-signer";
  if (typeof fwd.signature !== "string" || !/^0x[0-9a-fA-F]{130}$/.test(fwd.signature)) return "invalid";
  if (!DATE_RE.test(String(fwd.issued ?? "")) || Number.isNaN(Date.parse(`${fwd.issued}T00:00:00Z`))) return "invalid";
  if (Date.parse(`${fwd.issued}T00:00:00Z`) > now + DAY_MS) return "invalid";
  try {
    return (await evmRecover(forwardedListMessage(domain, fwd.issued, fwd.addresses), fwd.signature)) === fwd.signer.toLowerCase() ? "valid" : "invalid";
  } catch { return "invalid"; }
}

/** The message a payout proof signs (spec section 4). */
export function payToProofMessage(domain: string, address: string, issued: string): string {
  const a = isEvm(address) ? address.toLowerCase() : address;
  return `x402 payout verification\n\nDomain: ${domain.toLowerCase()}\nPay-to: ${a}\nIssued: ${issued}`;
}

async function evmRecover(message: string, sigHex: string): Promise<string> {
  const { recoverMessageAddress } = await import("viem");
  return (await recoverMessageAddress({ message, signature: sigHex as `0x${string}` })).toLowerCase();
}

/** "valid" | "invalid" | "unverifiable" | "none", for one proof. Never changes the outcome. */
export async function proofSignatureStatus(proof: PayToProof, domain: string, now = Date.now()): Promise<PayToSignature> {
  if (!proof.signature) return "none";
  if (!DATE_RE.test(String(proof.issued ?? "")) || Number.isNaN(Date.parse(`${proof.issued}T00:00:00Z`))) return "invalid";
  if (Date.parse(`${proof.issued}T00:00:00Z`) > now + DAY_MS) return "invalid";
  if (!isEvm(proof.address)) return "unverifiable";
  if (!/^0x[0-9a-fA-F]{130}$/.test(proof.signature)) return "invalid";
  try {
    return (await evmRecover(payToProofMessage(domain, proof.address, String(proof.issued)), proof.signature)) === proof.address.toLowerCase() ? "valid" : "unverifiable";
  } catch { return "invalid"; }
}

/**
 * The verdict from proofs already collected (no network; async only for signature recovery).
 * @param {object} i
 * @param {string} i.host     lowercase host of the paid URL
 * @param {string} i.payTo
 * @param {string|null} [i.network] CAIP-2 of the quote
 * @param {{status: "ok", records: string[]} | {status: "nxdomain"} | {status: "error", detail?: string}} i.dns
 * @param {{status: "ok", body: any} | {status: "absent", detail?: string} | {status: "error", detail?: string} | {status: "malformed", detail: string}} [i.file]
 * @param {number} [i.now] epoch ms, for the signature date rule
 */
export async function evaluatePayToProofs({ host, payTo, network = null, dns, file, now = Date.now() }: {
  host: string; payTo: string; network?: string | null; dns: PayToDnsAnswer; file?: PayToFileAnswer; now?: number;
}): Promise<PayToProofResult> {
  const result = (outcome: PayToOutcome, extra: Partial<PayToProofResult> = {}): PayToProofResult => ({ outcome, host, history: "none", forwardedList: "none", ...extra });
  if (!dns || dns.status === "error") return result("unchecked", { detail: `DNS lookup inconclusive${(dns as any)?.detail ? ` (${(dns as any).detail})` : ""}` });

  let list: PayToProof[], source: 'dns' | 'site';
  const parsed = dns.status === "ok" ? dns.records.map(parseTxtRecord).filter((r) => r !== null) : [];
  const dnsProofs = parsed.flatMap((r) => (r.proof ? [r.proof] : []));
  const parsedFile = file?.status === "ok" ? parsePayToFile(file.body, host) : null;
  if (dnsProofs.length) {
    list = dnsProofs; source = "dns";
  } else if (parsed.length) {
    return result("malformed", { source: "dns", detail: parsed.find((r) => r.malformed)?.malformed });
  } else {
    if (!file) return result("unchecked", { detail: "the well-known file was not fetched" });
    if (file.status === "error") return result("unchecked", { detail: `well-known file: ${file.detail ?? "fetch failed"}` });
    if (file.status === "absent") return result("absent", { detail: file.detail ?? "no proof published" });
    if (file.status === "malformed") return result("malformed", { source: "site", detail: file.detail });
    if (!parsedFile || parsedFile.malformed) return result("malformed", { source: "site", detail: parsedFile?.malformed });
    list = parsedFile.proofs; source = "site";
  }

  // The host's forwarded list (relays) lives in the file, signed by a wallet proven at the deciding level.
  const fwd = parsedFile && !parsedFile.malformed && parsedFile.forwarded !== undefined ? parsedFile.forwarded : undefined;
  const forwardedList = fwd === undefined ? "none" : await forwardedListStatus(fwd, host, list, now);

  const qf = quoteFamily(payTo, network);
  const counting = list.filter((p) => { const pf = proofFamily(p); return pf === null || qf === null || pf === qf; });
  if (!counting.length) return result("absent", { source, forwardedList, detail: "no proof in the payTo's chain family" });
  const match = counting.find((p) => sameAddress(p.address, payTo));
  if (match) {
    const signature = await proofSignatureStatus(match, host, now);
    return result("verified", { source, level: signature === "valid" ? `${source}_signed` : source, issued: match.issued, signature, forwardedList });
  }
  if (forwardedList === "valid" && fwd.addresses.some((a: string) => sameAddress(a, payTo))) {
    return result("forwarded", { source, forwardedList, detail: "payTo is in the host's signed forwarded list (it pays it on someone's behalf)" });
  }
  return result("mismatch", { source, forwardedList, detail: `payTo is not among the ${counting.length} published address(es) in its family` });
}

/** DNS over HTTPS (JSON API). Returns the `dns` input of evaluatePayToProofs. */
export function dohResolver({ url = "https://cloudflare-dns.com/dns-query", fetch: f = globalThis.fetch }: { url?: string; fetch?: typeof globalThis.fetch } = {}) {
  return async (name: string, { signal }: { signal?: AbortSignal } = {}): Promise<PayToDnsAnswer> => {
    try {
      const res = await f(`${url}?name=${encodeURIComponent(name)}&type=TXT`, { headers: { accept: "application/dns-json" }, signal });
      if (!res.ok) return { status: "error", detail: `DoH HTTP ${res.status}` };
      const body: any = await res.json();
      const answers = Array.isArray(body.Answer) ? body.Answer : [];
      if (body.Status === 0) return { status: "ok", records: answers.filter((a: any) => a.type === 16).map((a: any) => normalizeTxtData(a.data)) };
      if (body.Status === 3) return answers.some((a: any) => a.type === 5) ? { status: "error", detail: "dangling CNAME (NXDOMAIN at its target)" } : { status: "nxdomain" };
      return { status: "error", detail: `DNS status ${body.Status}` };
    } catch (e: any) { return { status: "error", detail: e?.message ?? String(e) }; }
  };
}

async function readCapped(res: Response): Promise<string> {
  const len = Number(res.headers?.get?.("content-length"));
  if (Number.isFinite(len) && len > MAX_FILE_BYTES) throw new Error(`file larger than ${MAX_FILE_BYTES} bytes`);
  if (res.body?.getReader) {
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > MAX_FILE_BYTES) { try { await reader.cancel(); } catch {} throw new Error(`file larger than ${MAX_FILE_BYTES} bytes`); }
      chunks.push(value);
    }
    const all = new Uint8Array(total);
    let o = 0;
    for (const c of chunks) { all.set(c, o); o += c.length; }
    return new TextDecoder().decode(all);
  }
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.length > MAX_FILE_BYTES) throw new Error(`file larger than ${MAX_FILE_BYTES} bytes`);
  return new TextDecoder().decode(buf);
}

/** Fetches https://<host>/.well-known/x402-payto.json. Returns the `file` input of evaluatePayToProofs. */
export async function fetchPayToFile(origin: string, { fetch: f = globalThis.fetch, signal }: { fetch?: typeof globalThis.fetch; signal?: AbortSignal } = {}): Promise<PayToFileAnswer> {
  let res: Response;
  try {
    res = await f(`${origin}/.well-known/x402-payto.json`, { redirect: "manual", headers: { accept: "application/json" }, signal });
  } catch (e: any) { return { status: "error", detail: e?.message ?? String(e) }; }
  if (res.type === "opaqueredirect" || (res.status >= 300 && res.status < 400)) return { status: "absent", detail: "redirect not followed" };
  if (res.status >= 500) return { status: "error", detail: `HTTP ${res.status}` };
  if (res.status !== 200) return { status: "absent", detail: `HTTP ${res.status}` };
  try {
    return { status: "ok", body: JSON.parse(await readCapped(res)) };
  } catch (e: any) { return { status: "malformed", detail: e?.message ?? String(e) }; }
}

/** Checks the payTo of one 402 against the seller's payout proofs. Never throws for a network failure. */
export async function checkPayToProof(
  { url, payTo, network }: { url: string; payTo: string; network?: string },
  { fetch: f = globalThis.fetch, resolveTxt, now = Date.now, signal }: PayToProofOptions = {},
): Promise<PayToProofResult & { fetchedAt: string }> {
  let u: URL;
  try { u = new URL(url); } catch { return { outcome: "unchecked", host: "", history: "none", detail: "the paid URL is not a URL", fetchedAt: new Date(now()).toISOString() }; }
  const host = u.hostname.toLowerCase();
  const fetchedAt = new Date(now()).toISOString();
  if (u.protocol !== "https:") return { outcome: "unchecked", host, history: "none", detail: "payout proofs are only read for https URLs", fetchedAt };
  const resolve = resolveTxt ?? dohResolver({ fetch: f });
  const dns = await resolve(`_x402-payto.${host}`, { signal });
  const file = dns.status === "error" ? undefined : await fetchPayToFile(`https://${u.host}`, { fetch: f, signal });
  return { ...(await evaluatePayToProofs({ host, payTo, network, dns, file, now: now() })), fetchedAt };
}
