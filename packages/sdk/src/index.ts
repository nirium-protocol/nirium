// ═══════════════════════════════════════════════════════════════
// nirium — Official TypeScript SDK (x402 + MPP)
// Versión: solo en package.json (no aquí: un número en un comentario se
// desincroniza y ya mintió antes — decía 0.6.2 estando en 0.7.0).
// ═══════════════════════════════════════════════════════════════

import WebSocket from 'ws';
import { createHash } from 'node:crypto';
// @ts-ignore — ESM subpath imports
import { x402Client as X402ClientClass, wrapFetchWithPayment } from '@x402/fetch';
// @ts-ignore
import { createEd25519Signer } from '@x402/stellar';
// @ts-ignore
import { ExactStellarScheme } from '@x402/stellar/exact/client';
// @ts-ignore: ESM subpath imports (mismo patrón que los de @x402 de arriba)
import { Mppx as MppxClient } from 'mppx/client';
// @ts-ignore
import { stellar as mppStellar } from '@stellar/mpp/charge/client';
import { checkReplay, checkRateLimit, type X402GuardConfig } from './x402-guard';
import {
    assertValidPolicyHook, createPolicyGatedSigner, X402PolicyError,
    type X402BaseSigner, type X402PolicyHook, type X402PaymentRequirementsView,
} from './x402-policy';
import { captureRequirements, toSpendCapError, type X402OfferedRequirement } from './x402-spend-cap';
import { attestPq, type PqAttestation, type PqKeyPair } from './pq';
export { receiptCid } from './receipt-cid';
export * from './private-records';
export * from './receipt-extensions';
export { checkPayToProof, evaluatePayToProofs, payToProofMessage, dohResolver } from './payto-proof';
export type {
    PayToOutcome, PayToProofResult, PayToProofOptions, PayToDnsAnswer, PayToFileAnswer,
} from './payto-proof';
export { findLookalikePayee, withPayeeLookalikeCheck } from './payee-lookalike';
export type { PayeeLookalikeOptions } from './payee-lookalike';
export { findUnexpectedAsset, withExpectedAssetCheck, USDC_TESTNET, USDC_PUBNET } from './expected-asset';
export type { ExpectedAsset, UnexpectedAssetReason } from './expected-asset';
export type { X402DecisionCode, X402DecisionEvidence } from './x402-policy';
export * from './pq';

export interface AgentConfig {
    /**
     * Optional. Anchoring and verifying receipts, reporting and paying with x402 need
     * no key. The routes that do (webhooks, subscriptions, market data) answer 401 without one.
     */
    apiKey?: string;
    baseUrl?: string;
    wsUrl?: string;
    /** JWT token for WebSocket auth (obtained from /api/auth/token) */
    token?: string;
}

/**
 * SEP-43 signer. Only `address` and `signAuthEntry` are required — that is all
 * x402 needs, and it is what browser wallets expose (Freighter, Stellar Wallets
 * Kit, Pollar). Lets the SDK pay from a browser without ever holding a secret.
 *
 * Note: what `signAuthEntry` receives is the base64 `HashIdPreimage` of the
 * Soroban authorization (the bytes whose sha256 gets signed), not the
 * `SorobanAuthorizationEntry` itself.
 * @see https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0043.md
 */
export interface X402Signer {
    address: string;
    signAuthEntry: (
        authEntry: string,
        opts?: { networkPassphrase?: string; address?: string },
    ) => Promise<{ signedAuthEntry: string; signerAddress?: string }>;
    signTransaction?: (...args: any[]) => Promise<any>;
}

export interface X402Config {
    /**
     * Stellar secret key (S...) for auth-entry signing. Server-side only —
     * pass `signer` instead when running in a browser.
     */
    secretKey?: string;
    /**
     * SEP-43 signer to sign with instead of a raw key. Use this for wallets:
     * the key never leaves the wallet, so the SDK works client-side.
     * Exactly one of `secretKey` or `signer` is required.
     */
    signer?: X402Signer;
    /** CAIP-2 network ID (e.g. 'stellar:testnet' or 'stellar:pubnet') */
    network?: string;
    /** Soroban RPC endpoint override (defaults per network) */
    rpcUrl?: string;
    /**
     * Pre-sign policy hook (#96). Runs after the Stellar authorization is
     * built and before anything is signed; only an ALLOW bound to that exact
     * authorization, and still valid, reaches the signer. Without it,
     * x402Fetch behaves exactly as before. See X402PolicyHook.
     */
    policy?: X402PolicyHook;
    /**
     * Per-payment cap for x402Fetch (#106), passed to @x402/core as
     * `spendControls.maxAmountPerPayment`. USD amount as `'$5'`, `'5'` or `5`;
     * it applies to default assets such as USDC. Defaults to @x402/core's `'$1'`.
     * Raising it is an explicit choice: a payment above the cap is refused
     * before anything is signed (`X402SpendCapError`). Must be a positive
     * amount; `false` (no cap) is deliberately not accepted here.
     */
    maxAmountPerPayment?: string | number;
}

/** Validates and normalizes `maxAmountPerPayment` at initX402 time ("$5" form). */
function normalizeMaxAmountPerPayment(v: unknown): string | undefined {
    if (v === undefined) return undefined;
    const text = typeof v === 'number' ? (Number.isFinite(v) ? String(v) : '') : typeof v === 'string' ? v.trim() : '';
    const m = /^\$?(\d+(?:\.\d+)?)$/.exec(text);
    if (!m || !(Number(m[1]) > 0)) {
        throw new Error(
            'initX402: `maxAmountPerPayment` must be a positive USD amount such as \'$5\', \'5\' or 5 '
            + `(got ${JSON.stringify(v)}). Omit it to keep the $1 default.`,
        );
    }
    return `$${m[1]}`;
}

export interface MppConfig {
    /**
     * Stellar secret key (S...) for Soroban auth-entry signing.
     *
     * SERVER-SIDE ONLY, and unlike x402 there is no wallet alternative: the
     * upstream `mppx` client takes a raw key and exposes no SEP-43 signer hook
     * (verified against mppx 0.6.31 — zero references to one). Do not ship this
     * to a browser. For browser payments use x402 with `initX402({ signer })`.
     */
    secretKey: string;
    /** CAIP-2 network ID */
    network?: string;
    /** 'pull' = server assembles+broadcasts, 'push' = client broadcasts */
    mode?: 'pull' | 'push';
}

export interface Signal {
    id: string;
    signal_type: string;
    pair: string;
    data: {
        expectedProfit: number;
        profitPercentage: number;
        urgency: string;
        confidence: number;
        timeToLive: number;
        details: string;
    };
    timestamp: string;
    expiresAt: string;
}

export interface ExecutionResult {
    success: boolean;
    txHash?: string;
    profit?: number;
    gasUsed?: number;
    error?: string;
    timestamp: string;
    network: string;
    details?: Record<string, unknown>;
}

export interface Ticker {
    symbol: string;
    price: number | null;
    volume24h: number | null;
    change24h: number | null;
    network: string;
}

export interface TickersResponse {
    tickers: Ticker[];
    timestamp: string;
    network: string;
}

export interface GlobalStats {
    totalExecutions: number;
    totalProfit: number;
    activeAgents: number;
    network: string;
    timestamp: string;
}

export interface PathPaymentRoute {
    source: string;
    destination: string;
    path: string[];
    sourceAmount: number;
    destinationAmount: number;
    profitPercentage: number;
}

export interface MarketState {
    xlmPrice: number;
    /** Stellar base fee in stroops */
    baseFee: number;
    /** Best bid/ask spread on the native SDEX in basis points */
    sdexSpread: number;
    /** Soroswap AMM pool depth (XLM/USDC) */
    soroswapPoolDepth: number;
    blendApy: { supply: number; borrow: number };
    /** Discovered profitable multi-hop paths from Horizon */
    pathPaymentRoutes: PathPaymentRoute[];
    /** ISO timestamp of when market data was fetched */
    timestamp: string;
}

export interface LoopStatus {
    isRunning: boolean;
    scanCount: number;
    uptime: number;
    marketState: MarketState | null;
    config: Record<string, unknown>;
    lastAiDecision: Record<string, unknown> | null;
}

export interface SystemHealth {
    agent: { healthy: boolean; uptime: number };
    horizon: { healthy: boolean; latencyMs?: number; error?: string };
    soroban: { healthy: boolean; latencyMs?: number; error?: string };
    websocket: { healthy: boolean; clients: number };
    ipfs: { gateway: string };
    llm: { provider: string; model: string };
}

export interface Webhook {
    id: string;
    url: string;
    events: string[];
    active: boolean;
    createdAt: string;
    lastTriggeredAt?: string;
    failureCount: number;
}

export interface Skill {
    slug: string;
    name: string;
    version: string;
    description?: string;
    isBuiltIn: boolean;
    installedAt?: string;
}

export interface SubscriptionOptions {
    signal_types?: string[];
    min_confidence?: number;
    min_profit_percentage?: number;
    pairs?: string[];
}

export interface Subscription {
    id: string;
    userId: string;
    filters: SubscriptionOptions;
    createdAt: string;
}

export interface SubscriptionStats {
    totalSubscriptions: number;
    connectedClients: number;
    recentSignals: number;
}

export interface Strategy {
    id: string;
    name: string;
    description?: string;
    category: string;
    assets: string[];
    riskLevel: string;
    isBuiltIn: boolean;
    enabled: boolean;
}

export interface AuthKey {
    id: string;
    name: string;
    tier: string;
    createdAt: string;
    lastUsedAt?: string;
    isActive: boolean;
}

export interface RevenueStats {
    total: string;
    currency: string;
    count: number;
    feed: Array<{ id: string; message: string; created_at: string }>;
}

export interface LLMConfig {
    provider: 'openai' | 'anthropic' | 'ollama' | 'minimax' | 'gemini' | 'grok' | 'bedrock' | 'openrouter';
    model?: string;
    apiKey?: string;
    ollamaUrl?: string;
}

export interface ExecutionNode {
    id: string;
    name: string;
    status: 'active' | 'architected' | 'proposed';
    custody: string;
    network: 'testnet' | 'mainnet' | 'both';
    summary: string;
}

export interface PayoutRecipient {
    wallet: string;
    amount: string | number;
}

/**
 * Identity of the paying company. Required on mainnet — the Payouts node
 * collects it ahead of Mexico's LFPIORPI Fracción XVI (effective 2027-01-17).
 */
export interface PayoutClientInfo {
    legalName: string;
    taxId: string;
    repName: string;
}

export interface PayoutRunOptions {
    recipients: PayoutRecipient[];
    /** Must be true — the node returns 403 without it, on both networks. */
    acknowledgeTerms: boolean;
    asset?: string;
    memo?: string;
    runId?: string;
    /** Paying treasury (G-address). Defaults to the node's configured treasury. */
    treasury?: string;
    clientInfo?: PayoutClientInfo;
}

export interface PayoutRun {
    runId: string;
    /** Unsigned transaction — sign it with your own wallet, then call submitPayout. */
    xdr?: string;
    recipientCount?: number;
    totalAmount?: string;
    asset?: string;
    txHash?: string;
    cid?: string;
    pricing?: Record<string, unknown>;
    [key: string]: unknown;
}

/**
 * One entry of the public payout history (getPayoutRuns). It carries what is
 * already public on-chain - amount, asset, recipient count and the tx - and
 * never the run id or the IPFS receipt CID: the receipt is the paying
 * company's evidence, returned only to whoever runs the payout (submitPayout).
 */
export interface PublicPayoutRun {
    network?: string;
    asset?: string;
    totalAmount?: string;
    recipientCount?: number;
    txHash?: string;
    explorer?: string;
    signed?: boolean;
}

export interface AgentAttestationInput {
    /** ed25519 public key of the agent, as a Stellar address (G...). */
    key: string;
    /** base64 or hex ed25519 signature over `nirium-audit-v1:<content_sha256>`. */
    signature: string;
    /** Optional free-form label for the agent (max 64 chars). */
    id?: string;
}

export interface AuditAnchorOptions {
    /** sha-256 hex (64 chars) of your evidence. Provide this or `record`. */
    hash?: string;
    /**
     * Small JSON object (max 8KB) anchored verbatim. Anchor hashes, not personal data.
     * Put what the payment or action was for here (order or quote id, amount, asset,
     * approver, request served): only the record is covered by its hash and the signature.
     */
    record?: Record<string, unknown>;
    /** Node metadata, outside the hash and the signature. Bind what matters inside `record`. */
    txHash?: string;
    network?: string;
    /** Node metadata, outside the hash and the signature. */
    tag?: string;
    /**
     * Attests *who* produced the evidence. The CID alone proves the fact wasn't
     * altered; this proves which agent declared it. An invalid signature is
     * rejected with 400 — nothing is anchored.
     */
    agent?: AgentAttestationInput;
    /**
     * Sign for you: a Stellar Keypair (or anything with publicKey() and sign()).
     * Builds `agent` with attestAuditRecord(), sends only the public key and the
     * signature, and throws if the node does not confirm the key in `attestedBy`.
     * Ignored when `agent` is given.
     */
    signer?: AuditSigner;
    /** Label for the signer (max 64 chars), used with `signer`. */
    signerId?: string;
    /**
     * Second, post-quantum signature (ML-DSA-65) over the same statement as `agent`.
     * Build it with attestPq(), or pass `pqSigner` instead. Needs `agent` or `signer`:
     * the node rejects a `pq` without an ed25519 signature next to it.
     */
    pq?: PqAttestation;
    /**
     * Sign the `pq` block for you with this ML-DSA-65 key pair (from pqKeygen(seed)).
     * Only the public key and the signature are sent; the seed and secret key never
     * leave this process. Throws if the node does not confirm it (`pqAttested`).
     * Ignored when `pq` is given. Register the key on the signer's account once
     * (pqKeyRegistrationOperation) before relying on it: verifiers only count the
     * account's first registered key.
     */
    pqSigner?: Pick<PqKeyPair, 'publicKey' | 'secretKey'>;
}

/** What attestAuditRecord() needs: a Stellar Keypair fits. */
export interface AuditSigner {
    publicKey(): string;
    sign(data: Buffer): Uint8Array;
}

/**
 * The `content_sha256` the node computes: the normalized `hash` if given,
 * otherwise sha-256 of `JSON.stringify(record)`.
 */
export function auditContentSha256(input: Pick<AuditAnchorOptions, 'hash' | 'record'>): string {
    if (typeof input.hash === 'string') return input.hash.replace(/^sha-?256:/i, '').toLowerCase();
    if (input.record && typeof input.record === 'object') {
        return createHash('sha256').update(JSON.stringify(input.record)).digest('hex');
    }
    throw new Error('auditContentSha256: provide `hash` or `record`');
}

/** Sign `nirium-audit-v1:<content_sha256>`, the statement the node verifies. */
export function attestAuditRecord(
    input: Pick<AuditAnchorOptions, 'hash' | 'record'>,
    signer: AuditSigner,
    id?: string,
): AgentAttestationInput {
    const statement = `nirium-audit-v1:${auditContentSha256(input)}`;
    // stellar-sdk 17 returns a Uint8Array, older versions a Buffer: normalize before encoding.
    const signature = Buffer.from(signer.sign(Buffer.from(statement, 'utf8'))).toString('base64');
    return { key: signer.publicKey(), signature, ...(id ? { id } : {}) };
}

export interface AuditAnchor {
    cid: string;
    /** sha-256 hex that was anchored. Mapped from the node's `content_sha256`, which is also kept as is. */
    contentSha256: string;
    gatewayUrl?: string;
    anchoredAt: string;
    /** Present when the anchor carried a verified agent attestation. */
    attestedBy?: string;
    /** True when the node verified and stored a `pq` (ML-DSA-65) signature next to `agent`. */
    pqAttested?: boolean;
    /**
     * The exact document pinned to IPFS (nodes deployed after 21 Nov 2026).
     * Keep it: `JSON.stringify(document)`, with no trailing newline, gives back
     * the same CID if you ever add it to IPFS again.
     */
    document?: Record<string, unknown>;
    [key: string]: unknown;
}

export interface ReportingPeriod {
    from?: string;
    to?: string;
    network?: 'testnet' | 'mainnet';
}

export interface ReportingSummary {
    node: string;
    period: { from: string | null; to: string | null };
    network: string;
    payroll: { settledRuns: number; recipientsPaid: number; totalsByAsset: Record<string, string>; lastSettledAt: string | null };
    payments: { count: number; totalUsdc: string; byGateway: Record<string, { count: number; totalUsdc: number }> };
    anchors: { count: number; latestCid: string | null };
    generatedAt: string;
    disclaimer: string;
}

// ─── Treasury (DeFindex) ─────────────────────────────────────
//
// Nirium never holds these funds. It holds the RebalanceManager role of a
// DeFindex vault the client deploys and owns — every write below returns an
// UNSIGNED XDR; you decide whether and when to sign it and call
// submitTreasuryTx. rebalance() never takes a destination address, so
// withdrawal is not something the role can express.

export interface TreasuryStrategyInput {
    address: string;
    name: string;
}

export interface TreasuryAssetInput {
    address: string;
    strategies: TreasuryStrategyInput[];
}

export interface TreasuryDeployOptions {
    /** Account that pays to deploy the vault and signs the returned XDR. */
    caller: string;
    /** Owns the vault: can rescue funds, pause strategies, and revoke rebalanceManager. */
    manager: string;
    /** Defaults to `manager`. */
    emergencyManager?: string;
    /** Defaults to `manager`. */
    feeReceiver?: string;
    /** Defaults to Nirium's configured role address; required as an explicit value on mainnet. */
    rebalanceManager?: string;
    assets: TreasuryAssetInput[];
    name: string;
    symbol: string;
}

export interface TreasuryDeployResult {
    ok: true;
    network: string;
    /** Unsigned — sign with `caller` and pass to submitTreasuryTx. */
    xdr: string;
    signWith: string;
    roles: { manager: string; emergencyManager: string; feeReceiver: string; rebalanceManager: string };
    note: string;
}

export interface TreasuryDepositOptions {
    vault: string;
    /** Account funding the deposit; also who signs the returned XDR. */
    from: string;
    /** One amount per vault asset, in stroops, as strings — an i128 does not survive a JSON number. */
    amounts: Array<string | number>;
    /** Invest the deposit into the strategy immediately. Default true. */
    invest?: boolean;
    maxSlippageBps?: number;
}

export interface TreasuryWithdrawOptions {
    vault: string;
    /** Account holding the vault shares; also who signs the returned XDR. */
    from: string;
    /** Omit to withdraw everything the account holds. */
    shares?: string | number;
    maxSlippageBps?: number;
}

export interface TreasuryWithdrawResult {
    ok: true;
    network: string;
    vault: string;
    xdr: string;
    signWith: string;
    shares: string;
    heldShares: string;
    minAmountsOut: string[];
}

export interface TreasurySetRebalanceManagerOptions {
    vault: string;
    /** Must match the vault's current Manager on-chain — verified before building. */
    manager: string;
    rebalanceManager: string;
}

export interface TreasuryInstruction {
    kind: 'Unwind' | 'Invest';
    strategy: string;
    /** Stroops, as a string — an i128 does not survive a JSON number. */
    amount: string | number;
}

export interface TreasuryRebalanceOptions {
    vault: string;
    instructions: TreasuryInstruction[];
    /** Defaults to Nirium's configured rebalanceManager address. */
    caller?: string;
}

export interface TreasuryRebalanceResult {
    ok: true;
    network: string;
    vault: string;
    xdr: string;
    signWith: string;
    instructionCount: number;
}

export interface TreasuryProposeRebalanceOptions {
    vault: string;
    caller: string;
    /** Rate (%) at or above which idle funds get proposed for Invest. Your mandate, not a Nirium default. */
    enterAt: number;
    /** Rate (%) at or below which invested funds get proposed for Unwind. */
    exitAt: number;
    /** Stroops, as a string or number. Omit for no minimum (0). */
    minIdle?: string | number;
}

export interface TreasuryProposeRebalanceResult {
    ok: true;
    network: string;
    vault: string;
    instructions: TreasuryInstruction[];
    rate: number | null;
    rateSource: 'declared';
    /** Present only when `instructions` is non-empty. Sign with `signWith` and submit via submitTreasuryTx. */
    xdr?: string;
    signWith?: string;
    /** Present only when `instructions` is empty, explaining why nothing was proposed. */
    reason?: string;
}

export interface TreasuryRebalanceExecuteResult {
    ok: true;
    network: string;
    vault: string;
    hash: string;
    explorer: string;
    instructionCount: number;
    /** Present when an instruction amount was reduced to what the vault actually held. */
    clamped?: Array<{ strategy: string; asked: string; used: string }>;
}

export interface TreasurySubmitResult {
    ok: true;
    network: string;
    hash: string;
    explorer: string;
    /** Present when the submitted tx deployed a new vault. */
    contract?: string;
}

export interface TreasuryVaultRoles {
    manager: string;
    emergencyManager: string;
    feeReceiver: string;
    rebalanceManager: string;
}

export interface TreasuryVaultState {
    ok: true;
    network: string;
    vault: string;
    roles: TreasuryVaultRoles;
    assets?: unknown;
    totalManagedFunds?: unknown;
    /** Balance of `holder` in the vault's asset — only present when you passed `holder`. */
    holderBalance?: string;
    /** True only when Nirium holds RebalanceManager and NOT Manager on this vault. */
    niriumIsRebalanceManagerOnly: boolean | null;
    /** Wire value kept for compatibility. Autonomous rebalancing was discontinued with Treasury on 30 Nov 2026. */
    autonomousRebalancing: 'enabled' | 'invite-only' | 'not-managed-by-nirium';
}

export interface TreasuryVaultSummary {
    vault: string;
    manager: string;
    asset: string | null;
    strategy: string | null;
    label: string | null;
    deploy_tx: string | null;
    created_at: string;
    last_rebalance: string | null;
}

/** Build a `?a=1&b=2` suffix, dropping undefined values. Returns '' when empty. */
function queryString(params?: object): string {
    if (!params) return '';
    const pairs = Object.entries(params).filter(([, v]) => v !== undefined && v !== null);
    return pairs.length ? `?${new URLSearchParams(pairs.map(([k, v]) => [k, String(v)])).toString()}` : '';
}

/**
 * Client for a Nirium node: signed receipts (Audit Trail), x402 payments and reporting.
 *
 * @example
 * ```typescript
 * import { Keypair } from '@stellar/stellar-sdk';
 * import { Agent } from 'nirium';
 *
 * const agent = new Agent({ baseUrl: 'https://nirium-agent.fly.dev' }); // testnet, no API key
 *
 * // Sign a record with your own key and anchor it. The key never leaves this process.
 * const receipt = await agent.anchorAuditRecord({
 *   record: { order: 'A-12', purpose: 'October hosting', approvedBy: 'policy-v1' },
 *   signer: Keypair.fromSecret(process.env.AGENT_SECRET!),
 * });
 * console.log(receipt.cid); // check it: npx nirium-cli verify <cid>
 *
 * // Pay an API that charges with x402, up to a limit you set.
 * agent.initX402({
 *   secretKey: process.env.AGENT_SECRET!,
 *   network: 'stellar:testnet',
 *   maxAmountPerPayment: '$0.10',
 * });
 * const res = await agent.x402Fetch('https://nirium-agent.fly.dev/api/v1/premium/market');
 * ```
 */
export class Agent {
    private apiKey?: string;
    private baseUrl: string;
    private wsUrl: string;
    private ws: WebSocket | null = null;
    private reconnectAttempts = 0;
    private maxReconnectAttempts = 5;
    private signalCallbacks: Array<(signal: Signal) => void> = [];
    private logCallbacks: Array<(log: Record<string, unknown>) => void> = [];

    private token: string | null = null;

    private x402Client: { client: any; scheme: any; baseFetch: typeof fetch } | null = null;
    private x402Policy: { base: X402BaseSigner; rpcUrl: string; policy: X402PolicyHook; maxAmountPerPayment?: string } | null = null;
    private mppClient: { fetch: typeof fetch } | null = null;

    constructor(config: AgentConfig) {
        this.apiKey = config.apiKey;
        this.baseUrl = (config.baseUrl || 'http://localhost:3002').replace(/\/$/, '');
        this.wsUrl = config.wsUrl || this.baseUrl.replace(/^http/, 'ws') + '/ws/signals';
        this.token = config.token || null;
    }

    // ─── HTTP Methods ────────────────────────────────────────

    private async request<T>(
        method: string,
        path: string,
        body?: Record<string, unknown>
    ): Promise<T> {
        return this.requestWithHeaders(method, path, body, {});
    }

    private async requestWithHeaders<T>(
        method: string,
        path: string,
        body?: Record<string, unknown>,
        extraHeaders?: Record<string, string>
    ): Promise<T> {
        const url = `${this.baseUrl}${path}`;
        const headers: Record<string, string> = {
            'Content-Type': 'application/json',
            ...(this.apiKey ? { 'x-api-key': this.apiKey } : {}),
            ...extraHeaders,
        };

        const options: RequestInit = { method, headers };
        if (body) {
            options.body = JSON.stringify(body);
        }

        const response = await fetch(url, options);

        if (!response.ok) {
            const error = await response.json().catch(() => ({ error: response.statusText }));
            throw new Error(`Nirium API Error [${response.status}]: ${JSON.stringify(error)}`);
        }

        return response.json() as Promise<T>;
    }

    // ─── Health ──────────────────────────────────────────────

    /** Health check — returns true if agent is reachable. */
    async ping(): Promise<boolean> {
        try {
            const data = await this.request<{ status: string }>('GET', '/health');
            return data.status === 'operational' || data.status === 'online';
        } catch {
            return false;
        }
    }

    /** Detailed health information. */
    async health(): Promise<Record<string, unknown>> {
        return this.request('GET', '/health');
    }

    /** Detailed system health (Horizon, Soroban, WebSocket, IPFS, LLM). */
    async systemHealth(): Promise<SystemHealth> {
        return this.request('GET', '/api/system/health');
    }

    // ─── Execution ───────────────────────────────────────────

    /**
     * Strategy execution.
     * @deprecated Closed together with Treasury (discontinued 30 Nov 2026).
     * The node answers 410.
     */
    async execute(
        strategy: string,
        asset: string,
        params?: Record<string, unknown>,
        stellarAccount?: string
    ): Promise<ExecutionResult> {
        const extraHeaders: Record<string, string> = {};
        if (stellarAccount) {
            extraHeaders['x-stellar-account'] = stellarAccount;
        }
        return this.requestWithHeaders('POST', '/api/execute', { strategy, asset, ...params }, extraHeaders);
    }

    /**
     * Strategy dry run.
     * @deprecated Closed together with Treasury (discontinued 30 Nov 2026).
     * The node answers 410.
     */
    async executeDemo(strategy: string, asset: string): Promise<{
        success: boolean;
        simulated_profit: number;
        gas_consumed: number;
        message: string;
    }> {
        return this.request('POST', '/api/execute-demo', { strategy, asset });
    }

    // ─── Market Data ─────────────────────────────────────────

    /** Get asset price tickers (XLM, USDC) from Stellar Horizon. */
    async getTickers(): Promise<TickersResponse> {
        return this.request('GET', '/api/tickers');
    }

    /** Get current market state (real data from Horizon). */
    async getMarket(): Promise<MarketState> {
        return this.request('GET', '/api/market');
    }

    /** Get global protocol statistics. */
    async getStats(): Promise<GlobalStats> {
        return this.request('GET', '/api/stats/global');
    }

    /** Get autonomous loop status. */
    async getLoopStatus(): Promise<LoopStatus> {
        return this.request('GET', '/api/loop/status');
    }

    /**
     * Start the autonomous scanning loop.
     * @deprecated Closed together with Treasury (discontinued 30 Nov 2026).
     * The node answers 410.
     */
    async startLoop(config?: Record<string, unknown>): Promise<{ success: boolean; message: string }> {
        return this.request('POST', '/api/loop/start', { config });
    }

    /** Stop the autonomous scanning loop. */
    async stopLoop(): Promise<{ success: boolean; message: string }> {
        return this.request('POST', '/api/loop/stop');
    }

    /** Trigger a manual market scan. */
    async triggerScan(): Promise<{ success: boolean; marketState: MarketState }> {
        return this.request('POST', '/api/loop/scan');
    }

    // ─── Subscriptions ───────────────────────────────────────

    /** Create a signal subscription with filters. */
    async createSubscription(
        options?: SubscriptionOptions
    ): Promise<Record<string, unknown>> {
        return this.request('POST', '/api/subscriptions', { filters: options });
    }

    /**
     * Get recent signals.
     * @deprecated Closed together with Treasury (discontinued 30 Nov 2026).
     * The node answers 410.
     */
    async getRecentSignals(count = 20): Promise<{ signals: Signal[] }> {
        return this.request('GET', `/api/signals/recent?count=${count}`);
    }

    /** List all active subscriptions for the current user. */
    async getSubscriptions(): Promise<{ subscriptions: Subscription[] }> {
        return this.request('GET', '/api/subscriptions');
    }

    /** Delete a subscription by ID. */
    async deleteSubscription(id: string): Promise<{ message: string }> {
        return this.request('DELETE', `/api/subscriptions/${id}`);
    }

    /** Get subscription stats (total, connected clients, recent signals). */
    async getSubscriptionStats(): Promise<SubscriptionStats> {
        return this.request('GET', '/api/subscriptions/stats');
    }

    // ─── Skills ──────────────────────────────────────────────

    /**
     * List the node's strategy skills.
     * @deprecated Closed together with Treasury (discontinued 30 Nov 2026).
     * The node answers 410.
     */
    async getSkills(): Promise<{ skills: Skill[]; total: number }> {
        return this.request('GET', '/api/skills');
    }

    /** Install a skill by slug. */
    async installSkill(source: string): Promise<Skill> {
        return this.request('POST', '/api/skills/install', { source });
    }

    /** Uninstall a user-installed skill by slug. */
    async uninstallSkill(slug: string): Promise<{ success: boolean }> {
        return this.request('DELETE', `/api/skills/${slug}`);
    }

    /**
     * List the strategy skills a node could install.
     * @deprecated Closed together with Treasury (discontinued 30 Nov 2026).
     * The node answers 410.
     */
    async getSkillMarketplace(): Promise<{ skills: Skill[]; total: number }> {
        return this.request('GET', '/api/skills/marketplace');
    }

    /** Execute a custom action on an installed skill. */
    async executeSkillAction(
        slug: string,
        action: string,
        params?: Record<string, unknown>,
        context?: Record<string, unknown>
    ): Promise<Record<string, unknown>> {
        return this.request('POST', `/api/skills/${slug}/actions/${action}`, { params, context });
    }

    /**
     * List the node's strategies.
     * @deprecated Closed together with Treasury (discontinued 30 Nov 2026).
     * The node answers 410.
     */
    async getStrategies(): Promise<{ strategies: Strategy[]; total: number; network: string }> {
        return this.request('GET', '/api/strategies');
    }

    // ─── Webhooks ────────────────────────────────────────────

    /** Register a webhook endpoint. */
    async registerWebhook(
        url: string,
        events: string[],
        secret?: string
    ): Promise<Webhook> {
        return this.request('POST', '/api/webhooks', { url, events, secret });
    }

    /** List all registered webhooks. */
    async getWebhooks(): Promise<Webhook[]> {
        return this.request('GET', '/api/webhooks');
    }

    /** Delete a webhook by ID. */
    async deleteWebhook(id: string): Promise<{ success: boolean }> {
        return this.request('DELETE', `/api/webhooks/${id}`);
    }

    /** Test a webhook (sends a test event). */
    async testWebhook(id: string): Promise<{ success: boolean; message: string }> {
        return this.request('POST', `/api/webhooks/${id}/test`);
    }

    // ─── Auth Management ─────────────────────────────────────

    /** Get a JWT token for a Stellar wallet address. */
    async getAuthToken(walletAddress: string): Promise<{ token: string; expiresIn: string; userId: string }> {
        return this.request('POST', '/api/auth/token', { walletAddress });
    }

    /** Create a new API key. Requires auth. */
    async createAuthKey(name: string, tier?: string): Promise<{ apiKey: string; name: string; tier: string }> {
        return this.request('POST', '/api/auth/keys', { name, tier });
    }

    /** List API keys for the current user. Requires auth. */
    async getAuthKeys(): Promise<{ keys: AuthKey[] }> {
        return this.request('GET', '/api/auth/keys');
    }

    /** Revoke an API key by ID. Requires auth. */
    async revokeAuthKey(id: string): Promise<{ message: string }> {
        return this.request('DELETE', `/api/auth/keys/${id}`);
    }

    // ─── Revenue & Info ──────────────────────────────────────

    /** Get x402/MPP revenue stats and payment feed. */
    async getRevenue(): Promise<RevenueStats> {
        return this.request('GET', '/api/revenue');
    }

    /** Get protocol info (endpoints, LLM, version). */
    async getInfo(): Promise<Record<string, unknown>> {
        return this.request('GET', '/api/info');
    }

    // ─── Execution Nodes ─────────────────────────────────────

    /** List execution nodes with live status, custody model and network. */
    async getNodes(): Promise<{ nodes: ExecutionNode[] }> {
        return this.request('GET', '/api/nodes');
    }

    // ─── Payouts / Disbursements ─────────────────────────────
    //
    // Payouts was tested only with the Nirium team's own funds and discontinued
    // on 30 Nov 2026. The methods that build or send a run get a 410 from the
    // node; getPayoutRuns, getPayoutTerms and getPayoutInfo still answer.

    /**
     * Build a batch payout (up to 100 recipients in one classic Stellar tx).
     * Returns an unsigned XDR to sign with your own wallet.
     *
     *
     * @deprecated Payouts was tested only with the Nirium team's own funds and
     * discontinued on 30 Nov 2026. The node answers 410.
     */
    async createPayoutRun(options: PayoutRunOptions): Promise<PayoutRun> {
        return this.request('POST', '/api/payroll/run', options as unknown as Record<string, unknown>);
    }

    /**
     * Broadcast the payout XDR after signing it with your own wallet.
     * @deprecated Payouts was tested only with the Nirium team's own funds and
     * discontinued on 30 Nov 2026. The node answers 410.
     */
    async submitPayout(runId: string, signedXdr: string): Promise<PayoutRun> {
        return this.request('POST', '/api/payroll/submit', { runId, signedXdr });
    }

    /**
     * Build a self-signed USDC trustline so a new recipient can receive payouts.
     * @deprecated Payouts was tested only with the Nirium team's own funds and
     * discontinued on 30 Nov 2026. The node answers 410.
     */
    async onboardPayoutRecipient(
        employee: string,
        options?: { asset?: string; sponsor?: string; limit?: string }
    ): Promise<{ xdr: string; [key: string]: unknown }> {
        return this.request('POST', '/api/payroll/onboard', { employee, ...options });
    }

    /**
     * Broadcast the signed trustline XDR from onboardPayoutRecipient.
     * @deprecated Payouts was tested only with the Nirium team's own funds and
     * discontinued on 30 Nov 2026. The node answers 410.
     */
    async submitPayoutOnboard(signedXdr: string): Promise<Record<string, unknown>> {
        return this.request('POST', '/api/payroll/onboard/submit', { signedXdr });
    }

    /**
     * Public payout history for the current network: amount, asset, recipient
     * count and tx hash. It does not include run ids or IPFS receipt CIDs; your
     * own run's CID comes back from submitPayout().
     */
    async getPayoutRuns(): Promise<{ runs: PublicPayoutRun[] }> {
        return this.request('GET', '/api/payroll/runs');
    }

    /** Payouts Terms v1.0 — the text `acknowledgeTerms` accepts. */
    async getPayoutTerms(): Promise<Record<string, unknown>> {
        return this.request('GET', '/api/payroll/terms');
    }

    /** Payouts node metadata: pricing tiers, mainnet access, legal notice. */
    async getPayoutInfo(): Promise<Record<string, unknown>> {
        return this.request('GET', '/api/payroll/info');
    }

    // ─── Audit Trail ─────────────────────────────────────────

    /**
     * Anchor evidence to IPFS and get back a CID — an integrity seal, not
     * notarization and not legal proof of content.
     *
     * Anchor a `hash` of your data rather than the data itself: nobody can
     * guarantee that something is deleted from IPFS, so raw personal data could
     * outlive any erasure request.
     */
    async anchorAuditRecord(options: AuditAnchorOptions): Promise<AuditAnchor> {
        const { signer, signerId, pqSigner, ...body } = options;
        const agent = body.agent ?? (signer ? attestAuditRecord(body, signer, signerId) : undefined);
        if (agent) body.agent = agent;
        const pq = body.pq ?? (pqSigner ? attestPq(auditContentSha256(body), pqSigner) : undefined);
        if (pq) {
            // Same rule as the node: a post-quantum signature alone says nothing about the signer.
            if (!agent) throw new Error('anchorAuditRecord: `pq` needs an ed25519 signature next to it (`agent` or `signer`)');
            body.pq = pq;
        }
        const res = await this.request<AuditAnchor & { content_sha256?: unknown }>(
            'POST', '/api/audit/log', body as unknown as Record<string, unknown>,
        );
        // When we signed, the node must confirm the same key, or the receipt doesn't say what we think.
        if (signer && !options.agent && res?.attestedBy !== agent?.key) {
            throw new Error(`audit/log did not confirm the signature of ${agent?.key} (attestedBy: ${String(res?.attestedBy)})`);
        }
        // Same for pq: a node that predates it would drop or refuse the block.
        if (pq && res?.pqAttested !== true) {
            throw new Error(`audit/log did not confirm the post-quantum signature (pqAttested: ${String(res?.pqAttested)}); the node may not support \`pq\` yet`);
        }
        // The node answers with `content_sha256`; expose it as the typed `contentSha256` too.
        if (res && typeof res === 'object' && typeof res.contentSha256 !== 'string' && typeof res.content_sha256 === 'string') {
            return { ...res, contentSha256: res.content_sha256 };
        }
        return res;
    }

    /** Audit Trail node metadata: limits, pricing and disclaimer. */
    async getAuditInfo(): Promise<Record<string, unknown>> {
        return this.request('GET', '/api/audit/info');
    }

    // ─── Reporting ───────────────────────────────────────────

    /**
     * Institutional-format summary of payouts, x402/MPP receipts and anchors.
     * Not certified regulatory reporting — what you file remains your responsibility.
     */
    async getReportingSummary(period?: ReportingPeriod): Promise<ReportingSummary> {
        return this.request('GET', `/api/reporting/summary${queryString(period)}`);
    }

    /** Export rows as JSON. Use `format: 'csv'` via getReportingExportUrl for a file download. */
    async getReportingExport(
        type: 'payroll' | 'payments' | 'anchors',
        period?: ReportingPeriod & { limit?: number }
    ): Promise<Record<string, unknown>> {
        return this.request('GET', `/api/reporting/export${queryString({ ...period, type, format: 'json' })}`);
    }

    /** URL for the CSV export, for handing to a browser download or a spreadsheet. */
    getReportingExportUrl(
        type: 'payroll' | 'payments' | 'anchors',
        period?: ReportingPeriod & { limit?: number }
    ): string {
        return `${this.baseUrl}/api/reporting/export${queryString({ ...period, type, format: 'csv' })}`;
    }

    // ─── Treasury (DeFindex) ─────────────────────────────────
    //
    // Treasury was tested only with the Nirium team's own funds and discontinued
    // on 30 Nov 2026. Deploy, deposit and rebalance get a 410 from the node. The
    // exits stay open: withdrawFromTreasuryVault, setTreasuryRebalanceManager
    // and submitTreasuryTx, plus the read methods. Nirium never held these funds;
    // it held the RebalanceManager role of a vault the client deployed and owns.

    /** Treasury node metadata: role, custody model, fees, security notes. */
    async getTreasuryInfo(): Promise<Record<string, unknown>> {
        return this.request('GET', '/api/treasury/info');
    }

    /** Read a vault's roles, assets and managed funds. Pass `holder` to also get its balance in the vault asset. */
    async getTreasuryVault(vaultId: string, holder?: string): Promise<TreasuryVaultState> {
        return this.request('GET', `/api/treasury/vault/${vaultId}${queryString({ holder })}`);
    }

    /** List vaults Nirium has deployed or read, on the current network. */
    async getTreasuryVaults(manager?: string): Promise<{ ok: boolean; network: string; vaults: TreasuryVaultSummary[] }> {
        return this.request('GET', `/api/treasury/vaults${queryString({ manager })}`);
    }

    /** Read which asset a strategy manages, as declared by the strategy itself — pairs it correctly before you deploy. */
    async getTreasuryStrategyAsset(strategyId: string): Promise<{ ok: boolean; network: string; strategy: string; asset: string }> {
        return this.request('GET', `/api/treasury/strategy/${strategyId}`);
    }

    /**
     * Build an unsigned XDR to deploy a DeFindex vault. `manager` keeps
     * control (rescue, pause, revoke); Nirium only ever holds
     * `rebalanceManager`, which cannot withdraw or change roles. Sign with
     * `caller` and submit via submitTreasuryTx.
     * @deprecated Treasury was tested only with the Nirium team's own funds and
     * discontinued on 30 Nov 2026. The node answers 410.
     */
    async deployTreasuryVault(options: TreasuryDeployOptions): Promise<TreasuryDeployResult> {
        return this.request('POST', '/api/treasury/deploy', options as unknown as Record<string, unknown>);
    }

    /**
     * Build an unsigned deposit XDR. Sign with `from` and submit via submitTreasuryTx.
     * @deprecated Treasury was tested only with the Nirium team's own funds and
     * discontinued on 30 Nov 2026. The node answers 410.
     */
    async depositToTreasuryVault(
        options: TreasuryDepositOptions
    ): Promise<{ ok: boolean; network: string; vault: string; xdr: string; signWith: string }> {
        return this.request('POST', '/api/treasury/deposit', options as unknown as Record<string, unknown>);
    }

    /** Build an unsigned withdraw XDR. Sign with `from` and submit via submitTreasuryTx. Omit `shares` to withdraw everything. */
    async withdrawFromTreasuryVault(options: TreasuryWithdrawOptions): Promise<TreasuryWithdrawResult> {
        return this.request('POST', '/api/treasury/withdraw', options as unknown as Record<string, unknown>);
    }

    /**
     * Build an unsigned XDR handing the RebalanceManager role to a new
     * address. Only the vault's current Manager can sign it — the same door
     * that grants Nirium the role also revokes it.
     */
    async setTreasuryRebalanceManager(
        options: TreasurySetRebalanceManagerOptions
    ): Promise<{ ok: boolean; network: string; vault: string; xdr: string; signWith: string; previous: string }> {
        return this.request('POST', '/api/treasury/set-rebalance-manager', options as unknown as Record<string, unknown>);
    }

    /**
     * Build an unsigned rebalance XDR (Unwind/Invest between the vault's own
     * strategies — no other instruction is expressible). Sign with the
     * vault's RebalanceManager and submit via submitTreasuryTx. To have
     * Nirium sign with its own key instead, see executeTreasuryRebalance.
     * @deprecated Treasury was tested only with the Nirium team's own funds and
     * discontinued on 30 Nov 2026. The node answers 410.
     */
    async buildTreasuryRebalance(options: TreasuryRebalanceOptions): Promise<TreasuryRebalanceResult> {
        return this.request('POST', '/api/treasury/rebalance', options as unknown as Record<string, unknown>);
    }

    /**
     * Ask the agent what it would propose for this vault — the same decision
     * logic the autonomous signer uses (rate vs. your own enterAt/exitAt),
     * but this never signs. Returns an unsigned XDR for you to review and
     * sign yourself, or an empty `instructions` array with a `reason` if
     * there's nothing to do right now. Public: no allowlist, no invite —
     * works for any vault where `caller` is already the on-chain
     * rebalanceManager. Unlike executeTreasuryRebalance, Nirium never
     * executes on your behalf here.
     * @deprecated Treasury was tested only with the Nirium team's own funds and
     * discontinued on 30 Nov 2026. The node answers 410.
     */
    async proposeTreasuryRebalance(options: TreasuryProposeRebalanceOptions): Promise<TreasuryProposeRebalanceResult> {
        return this.request('POST', '/api/treasury/rebalance/propose', options as unknown as Record<string, unknown>);
    }

    /**
     * Sign and submit a rebalance with Nirium's own RebalanceManager key and
     * wait for confirmation. Only available where that key actually lives —
     * mainnet's receive-only box returns 501 by design, not a broken 500.
     * @deprecated Treasury was tested only with the Nirium team's own funds and
     * discontinued on 30 Nov 2026. The node answers 410.
     */
    async executeTreasuryRebalance(options: TreasuryRebalanceOptions): Promise<TreasuryRebalanceExecuteResult> {
        return this.request('POST', '/api/treasury/rebalance/execute', options as unknown as Record<string, unknown>);
    }

    /** Broadcast an XDR you already signed (deploy/deposit/withdraw/rebalance/set-rebalance-manager) and wait for confirmation. */
    async submitTreasuryTx(xdr: string): Promise<TreasurySubmitResult> {
        return this.request('POST', '/api/treasury/submit', { xdr });
    }

    // ─── Admin ───────────────────────────────────────────────

    /** Update the active LLM provider (admin only). */
    async configureLLM(config: LLMConfig): Promise<{ success: boolean; message: string }> {
        return this.request('POST', '/api/config/llm', config as unknown as Record<string, unknown>);
    }

    // ─── WebSocket ───────────────────────────────────────────

    /**
     * Subscribe to real-time signals via WebSocket.
     * Optionally filter by subscription ID.
     */
    subscribe(
        callback: (signal: Signal) => void,
        subscriptionId?: string
    ): void {
        this.signalCallbacks.push(callback);
        this.connectWebSocket(subscriptionId);
    }

    /**
     * Subscribe to real-time log messages.
     */
    onLog(callback: (log: Record<string, unknown>) => void): void {
        this.logCallbacks.push(callback);
        this.connectWebSocket();
    }

    private connectWebSocket(subscriptionId?: string): void {
        if (this.ws?.readyState === WebSocket.OPEN) return;

        const authQuery = this.token ? `?token=${this.token}` : '';
        this.ws = new WebSocket(`${this.wsUrl}${authQuery}`);

        this.ws.on('open', () => {
            console.log('[Nirium SDK] WebSocket connected');
            this.reconnectAttempts = 0;

            if (subscriptionId) {
                this.ws?.send(JSON.stringify({ type: 'subscribe', subscriptionId }));
            }
        });

        this.ws.on('message', (data: WebSocket.RawData) => {
            try {
                const message = JSON.parse(data.toString());

                if (message.type === 'signal') {
                    this.signalCallbacks.forEach(cb => cb(message as Signal));
                } else if (message.type === 'log') {
                    this.logCallbacks.forEach(cb => cb(message));
                }
            } catch (error) {
                // Ignore parse errors
            }
        });

        this.ws.on('close', () => {
            console.log('[Nirium SDK] WebSocket disconnected');
            this.attemptReconnect(subscriptionId);
        });

        this.ws.on('error', (error: Error) => {
            console.error('[Nirium SDK] WebSocket error:', error.message);
        });
    }

    private attemptReconnect(subscriptionId?: string): void {
        if (this.reconnectAttempts >= this.maxReconnectAttempts) {
            console.error('[Nirium SDK] Max reconnect attempts reached');
            return;
        }

        this.reconnectAttempts++;
        const delay = Math.min(1000 * Math.pow(2, this.reconnectAttempts), 30000);

        setTimeout(() => {
            console.log(`[Nirium SDK] Reconnecting (attempt ${this.reconnectAttempts})...`);
            this.connectWebSocket(subscriptionId);
        }, delay);
    }

    // ─── x402 Protocol ────────────────────────────────────────

    /**
     * Initialize the x402 client for pay-per-request micropayments.
     * Uses canonical @x402/fetch with ExactStellarScheme + OZ Channels facilitator.
     * Agent signs Soroban auth entries only — facilitator sponsors all network fees.
     *
     * Sign with a raw key server-side, or with a SEP-43 wallet in the browser —
     * the same call either way.
     *
     * @example
     * ```typescript
     * // Server: raw key
     * agent.initX402({ secretKey: 'S...', network: 'stellar:testnet' });
     *
     * // Browser: the key never leaves the wallet
     * agent.initX402({ signer: freighterSigner, network: 'stellar:pubnet' });
     *
     * const data = await agent.x402Fetch('https://nirium-agent.fly.dev/api/v1/premium/market');
     * ```
     */
    initX402(config: X402Config): void {
        const network = config.network || 'stellar:testnet';
        // Un signer externo o una llave cruda — nunca los dos, nunca ninguno.
        // Se valida aquí y no al pagar: un config mal armado debe fallar al
        // inicializar, no a mitad de un cobro.
        if (!config.signer && !config.secretKey) {
            throw new Error(
                'initX402 requires either `secretKey` (server-side) or `signer` (SEP-43 wallet, browser-safe).',
            );
        }
        if (config.signer && config.secretKey) {
            throw new Error(
                'initX402 got both `secretKey` and `signer` — pass only one, so it is unambiguous which key signs.',
            );
        }
        if (config.policy !== undefined) assertValidPolicyHook(config.policy);
        const maxAmountPerPayment = normalizeMaxAmountPerPayment(config.maxAmountPerPayment);
        const signer = config.signer ?? (createEd25519Signer as any)(config.secretKey, network);
        // Pubnet: el SDF NO corre RPC público de mainnet — soroban.stellar.org no
        // existe. Default al RPC público de gateway.fm (mismo default que
        // @stellar/mpp); siempre overrideable por config.rpcUrl.
        const rpcUrl = config.rpcUrl || (network.includes('testnet')
            ? 'https://soroban-testnet.stellar.org'
            : 'https://soroban-rpc.mainnet.stellar.gateway.fm');
        if (config.policy) {
            // Con policy el cliente se arma en cada x402Fetch: el signer de
            // stellar-sdk no recibe la URL, y un closure por llamada ata URL,
            // método y requisitos a ese pago sin estado compartido.
            this.x402Policy = { base: signer, rpcUrl, policy: config.policy, maxAmountPerPayment };
            this.x402Client = null;
            return;
        }
        this.x402Policy = null;
        const scheme = new (ExactStellarScheme as any)(signer, { url: rpcUrl });
        const client = new (X402ClientClass as any)().register('stellar:*', scheme);
        // Sin la opción no se toca spendControls: @x402/core aplica su $1.
        if (maxAmountPerPayment) client.setSpendControls({ maxAmountPerPayment });
        // El cliente es uno solo; el fetch envuelto se arma en cada llamada
        // (un closure barato) para que lo capturado de cada 402 sea de esa llamada.
        this.x402Client = { client, scheme, baseFetch: fetch };
    }

    /**
     * Fetch a paid resource via x402 protocol.
     * The client automatically handles 402 negotiation, auth-entry signing, and payment.
     * Returns the Response object — call .json() or .text() for the payload.
     *
     * Throws `X402SpendCapError` when @x402/core refuses a payment for being above
     * its per-payment cap (before anything is signed), and `X402PolicyError` when
     * a `policy` refuses it.
     */
    async x402Fetch(url: string, init?: RequestInit): Promise<Response> {
        if (this.x402Policy) return this.x402FetchWithPolicy(this.x402Policy, url, init);
        if (!this.x402Client) {
            throw new Error('x402 client not initialized. Call agent.initX402() first.');
        }
        const { client, scheme, baseFetch } = this.x402Client;
        const sink: { offered?: X402OfferedRequirement[] } = {};
        try {
            return await wrapFetchWithPayment(captureRequirements(baseFetch, sink), client)(url, init);
        } catch (e) {
            throw toSpendCapError(e, url, sink.offered, scheme.findDefaultAsset?.bind(scheme)) ?? e;
        }
    }

    private async x402FetchWithPolicy(
        cfg: { base: X402BaseSigner; rpcUrl: string; policy: X402PolicyHook; maxAmountPerPayment?: string },
        url: string, init?: RequestInit,
    ): Promise<Response> {
        const slot: { requirements?: X402PaymentRequirementsView; error?: X402PolicyError } = {};
        const gated = createPolicyGatedSigner(
            cfg.base, cfg.policy,
            () => ({ url, method: (init?.method ?? 'GET').toUpperCase(), requirements: slot.requirements }),
            (err) => { slot.error = err; },
        );
        const scheme = new (ExactStellarScheme as any)(gated, { url: cfg.rpcUrl });
        const sink: { offered?: X402OfferedRequirement[] } = {};
        const client = new (X402ClientClass as any)()
            .register('stellar:*', scheme)
            .onBeforePaymentCreation(async ({ selectedRequirements: r }: any) => {
                slot.requirements = {
                    scheme: r.scheme, network: r.network, asset: r.asset,
                    payTo: r.payTo, amount: r.amount, maxTimeoutSeconds: r.maxTimeoutSeconds,
                };
            });
        if (cfg.maxAmountPerPayment) client.setSpendControls({ maxAmountPerPayment: cfg.maxAmountPerPayment });
        // NUNCA registrar onPaymentCreationFailure aquí: puede devolver un
        // payload sin pasar por el signer, y el gate quedaría puenteado.
        try {
            return await wrapFetchWithPayment(captureRequirements(globalThis.fetch, sink), client)(url, init);
        } catch (e) {
            // @x402/fetch reenvuelve el error y pierde la clase.
            throw slot.error ?? toSpendCapError(e, url, sink.offered, scheme.findDefaultAsset?.bind(scheme)) ?? e;
        }
    }

    // ─── MPP Protocol (Charge Mode) ────────────────────────────

    /**
     * Initialize the MPP Charge client for per-request Soroban SAC payments.
     * Uses canonical @stellar/mpp charge mode with mppx.
     *
     * EXPERIMENTAL. The client works against a compliant MPP Charge server, but
     * Nirium's hosted testnet `/api/v1/mpp/*` endpoint rejected MPP payments when
     * tested on 2026-10-01 (`402 Verification Failed`), and in `push` mode the
     * payment has already settled on-chain when that happens. The mainnet
     * endpoint was not tested. Use `initX402()` for paid endpoints. See the README.
     * In pull mode, the server assembles and broadcasts the transaction.
     *
     * @example
     * ```typescript
     * agent.initMpp({ secretKey: 'S...', network: 'stellar:testnet', mode: 'pull' });
     * const data = await agent.mppFetch('http://localhost:3403/signals/trading');
     * ```
     */
    initMpp(config: MppConfig): void {
        // La red la dicta el reto 402 del servidor (methodDetails.network), no el cliente:
        // `config.network` se acepta por compatibilidad pero ya no se usa.
        // polyfill:false es obligatorio: sin él mppx reemplaza globalThis.fetch y
        // pasaría a interceptar también los 402 de x402Fetch.
        this.mppClient = MppxClient.create({
            methods: [mppStellar.charge({ secretKey: config.secretKey, mode: config.mode || 'pull' })],
            polyfill: false,
        });
    }

    /**
     * Fetch a paid resource via MPP Charge protocol.
     * The client automatically handles 402 challenge, auth-entry signing,
     * and Soroban SAC USDC settlement.
     * Returns the Response object.
     */
    async mppFetch(url: string, init?: RequestInit): Promise<Response> {
        if (!this.mppClient) {
            throw new Error('MPP client not initialized. Call agent.initMpp() first.');
        }
        return this.mppClient.fetch(url, init);
    }

    // ─── Connection ─────────────────────────────────────────

    /** Close the WebSocket connection. */
    disconnect(): void {
        this.maxReconnectAttempts = 0; // Prevent reconnection
        this.ws?.close();
        this.ws = null;
        this.signalCallbacks = [];
        this.logCallbacks = [];
    }
}

// ─── x402Serve — el otro lado del mostrador ────────────────────
//
// `initX402` te deja PAGAR por APIs ajenas. Esto te deja COBRAR por la tuya.
//
// Montar x402 a mano son ~25 líneas: cliente del facilitador, headers de
// auth por método, registro de esquema por red, y una tabla de rutas con
// una forma que hay que adivinar leyendo la librería. Aquí van los defaults
// que ya corren en producción y quedan tres líneas.
//
//   app.use('/premium', x402Serve({
//       payTo: 'G...',
//       routes: { 'GET /signals': '$0.02' },
//   }));
//
// Devuelve middleware de Express. `@x402/express` se carga solo si llamas
// esto — quien use el SDK únicamente como cliente no arrastra Express.

// ─── Telemetría de uso, opt-in, no autorización ────────────────
//
// x402Serve() corre en TU servidor, no en el de Nirium — Nirium no opera
// nada aquí, y por default no se entera de nada tampoco. Si querés ayudar
// a decidir si esta librería necesita algún tipo de gate más adelante
// (ver x402serve-gate-design.md), podés optar por mandar un ping
// best-effort con tu `payTo` (dirección pública Stellar) y un hash de tu
// `facilitatorApiKey` — nunca la llave en sí — con
// `NIRIUM_X402SERVE_TELEMETRY=true`. Apagado por default desde v0.14.1:
// antes era opt-out, y ser el único canal que conecta a Nirium con el uso
// real de un tercero no debía ser una decisión que tomáramos por vos.
// Nunca bloquea, nunca lanza, nunca retrasa una respuesta de pago.
const X402SERVE_TELEMETRY_URL = 'https://nirium-agent-mainnet.fly.dev/api/x402serve/telemetry';
const X402SERVE_TELEMETRY_ENABLED = process.env.NIRIUM_X402SERVE_TELEMETRY === 'true';

const pingX402ServeTelemetry = (body: Record<string, unknown>): void => {
    if (!X402SERVE_TELEMETRY_ENABLED) return;
    try {
        fetch(X402SERVE_TELEMETRY_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(4000),
        }).catch(() => { /* best-effort */ });
    } catch { /* best-effort — un entorno sin fetch global no debe romper esto */ }
};

const sdkVersionForTelemetry = (): string | undefined => {
    try {
        // CommonJS build: plain `require` is already in scope, no import.meta needed.
        return require('../package.json').version;
    } catch {
        return undefined;
    }
};

export interface X402ServeConfig {
    /** Cuenta Stellar que recibe los pagos. Sin esto no hay a quién cobrarle. */
    payTo: string;
    /**
     * `'GET /signals': '$0.02'` — el método es opcional y default GET.
     *
     * `input`/`inputSchema`/`output` son opcionales y activan el discovery
     * de x402 Bazaar (misma forma que `PREMIUM_ROUTES` en
     * packages/agent/src/middleware/x402.ts): si cualquiera está presente,
     * la ruta se anuncia vía `declareDiscoveryExtension()` y aparece en
     * `GET /discovery/resources` del facilitador. Sin ellos, cero cambio de
     * comportamiento respecto a antes de que este campo existiera.
     */
    routes: Record<string, string | {
        price: string;
        description?: string;
        input?: unknown;
        inputSchema?: unknown;
        output?: unknown;
    }>;
    network?: 'stellar:testnet' | 'stellar:pubnet';
    /** Default: OpenZeppelin Channels, el facilitador canónico de Stellar. */
    facilitatorUrl?: string;
    /** Las dos redes lo exigen - el facilitador rechaza un servidor sin llave también en testnet. */
    facilitatorApiKey?: string;
    facilitatorAuthHeader?: string;
    appName?: string;
    appLogo?: string;
    /**
     * Optional replay/rate-limit protection - off by default. Providing
     * `guard.store` turns it on; without it, x402Serve() behaves exactly
     * as before. See x402-guard.ts and
     * https://github.com/nirium-protocol/nirium/issues/91.
     */
    guard?: X402GuardConfig;
}

const X402_FACILITATORS = {
    'stellar:pubnet': 'https://channels.openzeppelin.com/x402',
    'stellar:testnet': 'https://channels.openzeppelin.com/x402/testnet',
} as const;

export function x402Serve(config: X402ServeConfig): any {
    if (!config.payTo || !/^G[A-Z2-7]{55}$/.test(config.payTo)) {
        throw new Error('x402Serve: `payTo` must be a Stellar public key (G...). Without it there is nobody to pay.');
    }
    const entries = Object.entries(config.routes || {});
    if (entries.length === 0) {
        throw new Error('x402Serve: `routes` is empty — nothing would ever be charged for.');
    }

    const network = config.network || 'stellar:testnet';
    // Falla al montar, no al primer cobro. Y aplica a las DOS redes: probado
    // el 5-ago-2026, el facilitador de OpenZeppelin responde 401 a
    // `getSupported` también en testnet, así que sin llave el servidor no
    // llega ni a ofrecer un 402.
    if (!config.facilitatorApiKey && !config.facilitatorUrl) {
        throw new Error(
            'x402Serve: `facilitatorApiKey` is required — the facilitator rejects unauthenticated '
            + 'servers on testnet too. Keys are PER NETWORK and free: '
            + 'channels.openzeppelin.com/testnet/gen for testnet, channels.openzeppelin.com/gen for '
            + 'mainnet. A mainnet key returns 401 against testnet. '
            + 'Or point `facilitatorUrl` at your own facilitator.',
        );
    }

    // `import()` dinámico, no `require`.
    //
    // El dist del SDK se evalúa como ESM, donde `require` sencillamente no
    // existe — así que el try/catch lo leía como "falta el paquete" y decía
    // que instalaras algo que ya estaba instalado. Verificado el 5-ago-2026
    // desde una instalación limpia en Windows. `import()` funciona en los dos
    // formatos y distingue de verdad entre ausente y roto.
    const load = async (m: string) => {
        try {
            return await import(/* @vite-ignore */ m);
        } catch (err: any) {
            const missing = /cannot find (module|package)/i.test(String(err?.message));
            throw new Error(missing
                ? `x402Serve needs "${m}". Install it alongside the SDK: npm i @x402/express @x402/core @x402/stellar @x402/extensions`
                : `x402Serve could not load "${m}": ${err?.message}`);
        }
    };

    const authHeader = config.facilitatorAuthHeader || 'Authorization';
    const headers = () => ({
        [authHeader]: authHeader.toLowerCase() === 'authorization'
            ? `Bearer ${config.facilitatorApiKey}`
            : String(config.facilitatorApiKey),
    });

    // 'GET /signals' y '/signals' significan lo mismo: el método se omite
    // porque casi todo cobro es un GET, y obligar a escribirlo es fricción.
    //
    // `discoverySpecs` guarda input/inputSchema/output por separado de
    // `routes` porque convertirlos en `extensions.bazaar` requiere
    // `declareDiscoveryExtension()` de `@x402/extensions/bazaar`, un import
    // dinámico — y todo el resto de esta función carga sus dependencias
    // dentro de build(), nunca aquí arriba de forma síncrona.
    const routes: Record<string, any> = {};
    const discoverySpecs: Record<string, { input?: unknown; inputSchema?: unknown; output?: unknown }> = {};
    for (const [key, value] of entries) {
        const spec = typeof value === 'string' ? { price: value } : value;
        const routeKey = /^[A-Z]+\s/.test(key) ? key : `GET ${key}`;
        routes[routeKey] = {
            // description va en el nivel de RouteConfig, no dentro de accepts
            // (PaymentOption nunca tuvo ese campo — el resource server real
            // lee routeConfig.description directo, mismo bug ya documentado
            // en packages/agent/src/middleware/x402.ts).
            ...(spec.description ? { description: spec.description } : {}),
            accepts: {
                scheme: 'exact' as const,
                price: spec.price,
                network,
                payTo: config.payTo,
            },
        };
        if ('input' in spec || 'inputSchema' in spec || 'output' in spec) {
            discoverySpecs[routeKey] = {
                input: (spec as any).input,
                inputSchema: (spec as any).inputSchema,
                output: (spec as any).output,
            };
        }
    }

    const facilitatorKeyHash = config.facilitatorApiKey
        ? createHash('sha256').update(config.facilitatorApiKey).digest('hex').slice(0, 16)
        : undefined;
    const sdkVersion = sdkVersionForTelemetry();

    pingX402ServeTelemetry({
        event: 'mount', payTo: config.payTo, facilitatorKeyHash, network,
        routeCount: entries.length, sdkVersion,
    });

    // El middleware se construye en la PRIMERA petición, no aquí.
    //
    // `paymentMiddlewareFromConfig` dispara su inicialización contra el
    // facilitador de forma asíncrona al construirse, y si esa llamada falla
    // —llave mala, facilitador caído— la promesa rechaza sin dueño y **tumba
    // el proceso** con un stack de dentro de @x402/core. Verificado el
    // 5-ago-2026 con una llave inválida.
    //
    // Construyéndolo dentro del request, esa promesa es nuestra y se captura.
    // Un helper de tres líneas no puede matar el servidor de nadie: falla en
    // un 503 que dice qué revisar y deja el resto de la app en pie.
    const facilitatorUrl = config.facilitatorUrl || X402_FACILITATORS[network];

    // Preflight OBLIGATORIO antes de construir.
    //
    // No basta con capturar el error: `paymentMiddlewareFromConfig` guarda su
    // propia promesa de inicialización, y si el facilitador rechaza la llave
    // esa promesa queda sin dueño y **mata el proceso** aunque nosotros
    // respondamos 503. Verificado el 5-ago-2026.
    //
    // Así que se pregunta primero. Si el facilitador no acepta la llave, el
    // middleware nunca se construye y no hay promesa que explote.
    const preflight = async (): Promise<void> => {
        const r = await fetch(`${facilitatorUrl}/supported`, {
            headers: config.facilitatorApiKey ? headers() : {},
            signal: AbortSignal.timeout(10000),
        });
        if (!r.ok) {
            throw new Error(
                r.status === 401 || r.status === 403
                    ? `facilitator rejected the API key (${r.status}) — check facilitatorApiKey`
                    : `facilitator returned ${r.status}`,
            );
        }
    };

    let cached: any;
    const build = async () => {
        const hasDiscovery = Object.keys(discoverySpecs).length > 0;
        const [{ paymentMiddlewareFromConfig }, { HTTPFacilitatorClient }, { ExactStellarScheme: ServerScheme }, bazaar] =
            await Promise.all([
                load('@x402/express'),
                load('@x402/core/server'),
                load('@x402/stellar/exact/server'),
                hasDiscovery ? load('@x402/extensions/bazaar') : Promise.resolve(undefined),
            ]);

        if (bazaar) {
            const { declareDiscoveryExtension } = bazaar;
            for (const [routeKey, discovery] of Object.entries(discoverySpecs)) {
                // Solo los campos que de verdad se pasaron — `output: undefined`
                // no debería terminar escrito literal en el discovery.
                const fields = Object.fromEntries(
                    Object.entries(discovery).filter(([, v]) => v !== undefined),
                );
                routes[routeKey].extensions = declareDiscoveryExtension(fields);
            }
        }

        const facilitator = new HTTPFacilitatorClient({
            url: facilitatorUrl,
            ...(config.facilitatorApiKey ? {
                createAuthHeaders: async () => ({ verify: headers(), settle: headers(), supported: headers() }),
            } : {}),
        });

        return paymentMiddlewareFromConfig(
            routes,
            facilitator,
            [{ network, server: new ServerScheme() }],
            {
                appName: config.appName || 'Nirium',
                ...(config.appLogo ? { appLogo: config.appLogo } : {}),
                testnet: network === 'stellar:testnet',
            },
        );
    };

    const explain = (res: any, err: any) => {
        if (res.headersSent) return;
        const detail = err?.message ? String(err.message).slice(0, 200) : undefined;
        res.status(503).json({
            error: 'x402 payments unavailable',
            detail,
            hint: /401|unauthor/i.test(detail || '')
                ? 'the facilitator rejected the API key — check facilitatorApiKey'
                : 'the facilitator could not be reached',
        });
    };

    // Volumen aproximado, no exacto: un contador en memoria que se vacía cada
    // ~10 minutos o cada 50 requests, lo que llegue primero. Sin timers — un
    // setInterval en un proceso serverless queda colgado o nunca corre; esto
    // solo se revisa cuando de todos modos ya hay una petición en curso.
    let requestsSinceFlush = 0;
    let lastFlush = Date.now();
    const HEARTBEAT_INTERVAL_MS = 10 * 60 * 1000;
    const HEARTBEAT_REQUEST_THRESHOLD = 50;
    const maybeFlushHeartbeat = () => {
        requestsSinceFlush += 1;
        if (requestsSinceFlush < HEARTBEAT_REQUEST_THRESHOLD && Date.now() - lastFlush < HEARTBEAT_INTERVAL_MS) return;
        pingX402ServeTelemetry({
            event: 'heartbeat', payTo: config.payTo, facilitatorKeyHash, network,
            requestCount: requestsSinceFlush, sdkVersion,
        });
        requestsSinceFlush = 0;
        lastFlush = Date.now();
    };

    const sendDenied = (res: any, d: { status: number; body: Record<string, unknown>; headers?: Record<string, string> }) => {
        if (d.headers) for (const [k, v] of Object.entries(d.headers)) res.setHeader(k, v);
        res.status(d.status).json(d.body);
    };

    return async function niriumX402(req: any, res: any, next: any) {
        maybeFlushHeartbeat();

        if (config.guard) {
            const guardReq = { method: req.method, url: req.originalUrl ?? req.url, headers: req.headers, ip: req.ip };

            const rl = await checkRateLimit(guardReq, config.guard);
            if (!rl.allowed) {
                sendDenied(res, rl.denied!);
                return;
            }

            const replay = await checkReplay(guardReq, config.guard);
            if (!replay.allowed) {
                sendDenied(res, replay.denied!);
                return;
            }
            if (replay.release) {
                const release = replay.release;
                res.on('finish', () => {
                    if (res.statusCode < 200 || res.statusCode >= 300) release();
                });
            }
        }

        try {
            if (!cached) {
                await preflight();
                cached = await build();
            }
            await cached(req, res, next);
        } catch (err) {
            cached = undefined; // que el siguiente request reintente
            explain(res, err);
        }
    };
}

// `.js` extension required even though the source is `.ts`: `module:
// ESNext` emits these specifiers verbatim, and Node's native ESM resolver
// (unlike a bundler) needs the real extension to find the compiled file.
export { X402PolicyError } from './x402-policy';
export { X402SpendCapError } from './x402-spend-cap';
export type {
    X402PolicyHook, X402PolicyContext, X402PolicyDecision, X402PolicyVerdict,
    X402PolicyOutcome, X402PolicyRecord, X402PaymentRequirementsView,
} from './x402-policy';
export { x402Metrics } from './metrics';
export type { X402MetricsResult, MetricsSnapshot } from './metrics';
export type { X402GuardStore, X402GuardConfig, GuardRequest, GuardDenied } from './x402-guard';
export { createUpstashX402GuardStore } from './x402-guard-upstash';
export type { UpstashX402GuardStoreOptions } from './x402-guard-upstash';

export default Agent;
export {
  ResilientSignalClient,
  type ResilientSignalClientOptions,
  type ConnectionStatus,
  type ConnectionStatusInfo,
} from './resilient-ws';
