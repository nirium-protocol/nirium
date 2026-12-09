// Verify a Nirium receipt end to end, trusting neither the gateway nor us:
//
//   1. the bytes from IPFS hash to the CID you asked for
//   2. the record hashes to the anchored content_sha256
//   3. the Ed25519 signature of the G account is valid
//   4. the ML-DSA-65 signature over the same statement is valid
//   5. that ML-DSA key is the first one the G account registered, before the receipt
//   6. the Soroban contract pq-receipt-check accepts the same signature on chain (simulation)
//   7. for a payment: the transaction moved exactly what the record says, out of the
//      ML-DSA account, and that account's owner key signed it (see check-tx)
//
//   npm run verify-receipt -- <CID> [testnet|mainnet]
import { contract, Keypair, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import { auditContentSha256, checkPqKeyRegistration, pqKeyId, receiptCid, verifyPq } from 'nirium';
import { checkTransaction, type CheckResult } from './check-tx.js';
import { fromHex, toHex } from './ml-dsa-auth.js';
import { formatUsdc, isNetwork, NETWORKS, usdcContract, type NetworkName } from './networks.js';

export const GATEWAYS = [
    'https://nirium.myfilebase.com',
    'https://gateway.pinata.cloud',
    'https://ipfs.io',
    'https://dweb.link',
];

export interface ReceiptDocument {
    content_sha256: string;
    record?: Record<string, unknown>;
    agent?: { key: string; signature: string; statement?: string };
    pq?: { alg: string; key: string; signature: string };
    txHash?: string;
    network?: string;
    anchoredAt?: string;
    [k: string]: unknown;
}

export interface Check {
    name: string;
    ok: boolean;
    detail: string;
}

/** Fetch a receipt by CID and keep it only if its bytes give back that CID. */
export async function fetchReceipt(cid: string, gateways = GATEWAYS): Promise<{ bytes: Uint8Array; gateway: string }> {
    const errors: string[] = [];
    for (const g of gateways) {
        try {
            const res = await fetch(`${g}/ipfs/${cid}`, { signal: AbortSignal.timeout(15_000) });
            if (!res.ok) { errors.push(`${g}: HTTP ${res.status}`); continue; }
            const bytes = new Uint8Array(await res.arrayBuffer());
            if (receiptCid(bytes) !== cid) { errors.push(`${g}: content does not match the CID`); continue; }
            return { bytes, gateway: g };
        } catch (e) {
            errors.push(`${g}: ${(e as Error).message}`);
        }
    }
    throw new Error(`could not fetch ${cid}: ${errors.join('; ')}`);
}

/** Checks 2-4: no network needed. */
export function checkSignatures(doc: ReceiptDocument): { checks: Check[]; sha: string } {
    const checks: Check[] = [];
    const sha = doc.record ? auditContentSha256({ record: doc.record }) : doc.content_sha256;
    checks.push({
        name: 'record hash',
        ok: sha === doc.content_sha256,
        detail: `sha-256 of the record ${sha === doc.content_sha256 ? 'matches' : 'does NOT match'} the anchored ${doc.content_sha256}`,
    });
    // Never trust the statement written in the document: rebuild it from the hash.
    const statement = `nirium-audit-v1:${sha}`;
    let edOk = false;
    try {
        edOk = !!doc.agent && Keypair.fromPublicKey(doc.agent.key).verify(Buffer.from(statement, 'utf8'), Buffer.from(doc.agent.signature, 'base64'));
    } catch { edOk = false; }
    checks.push({ name: 'ed25519 signature', ok: edOk, detail: `by ${doc.agent?.key ?? '(none)'}` });
    const pq = verifyPq(doc.pq, sha);
    checks.push({ name: 'ML-DSA-65 signature', ok: pq.ok, detail: pq.ok ? `key ${pqKeyId(doc.pq!.key)}` : pq.error });
    return { checks, sha };
}

/** Check 6: ask the pq-receipt-check contract, by simulation (no fee, nothing signed). */
export async function checkOnChain(doc: ReceiptDocument, sha: string, net: NetworkName): Promise<Check> {
    const cfg = NETWORKS[net];
    const bytes = (b: Uint8Array) => xdr.ScVal.scvBytes(b);
    try {
        const tx = await contract.AssembledTransaction.build({
            contractId: cfg.pqReceiptCheck,
            method: 'verify_receipt',
            args: [
                bytes(Uint8Array.from(Buffer.from(doc.pq!.key, 'base64'))),
                bytes(fromHex(sha)),
                bytes(Uint8Array.from(Buffer.from(doc.pq!.signature, 'base64'))),
            ],
            publicKey: doc.agent!.key,
            networkPassphrase: cfg.passphrase,
            rpcUrl: cfg.rpcUrl,
            parseResultXdr: (r: xdr.ScVal) => r,
        });
        const raw = tx.result as unknown as { bytes?: { value?: Uint8Array } | Uint8Array };
        const out = raw?.bytes instanceof Uint8Array ? raw.bytes : (raw?.bytes as { value?: Uint8Array })?.value;
        const returned = out ? toHex(Uint8Array.from(out)) : '';
        const expected = pqKeyId(doc.pq!.key);
        return {
            name: 'on-chain check (Soroban)',
            ok: returned === expected,
            detail: `${cfg.pqReceiptCheck}.verify_receipt returned key ${returned || '(nothing)'}`,
        };
    } catch (e) {
        return { name: 'on-chain check (Soroban)', ok: false, detail: `rejected: ${(e as Error).message.slice(0, 160)}` };
    }
}

export async function verifyReceipt(cid: string, netArg?: NetworkName) {
    const { bytes, gateway } = await fetchReceipt(cid);
    const doc = JSON.parse(new TextDecoder().decode(bytes)) as ReceiptDocument;
    const net: NetworkName = netArg ?? (doc.network === NETWORKS.mainnet.x402 ? 'mainnet' : 'testnet');
    const checks: Check[] = [{ name: 'CID', ok: true, detail: `${gateway} served bytes that hash to ${cid}` }];
    const sig = checkSignatures(doc);
    checks.push(...sig.checks);

    if (doc.agent && doc.pq) {
        const reg = await checkPqKeyRegistration(doc.agent.key, doc.pq.key, { horizonUrl: NETWORKS[net].horizonUrl });
        const before = !!reg.first && !!doc.anchoredAt && Date.parse(reg.first.registeredAt) < Date.parse(doc.anchoredAt);
        checks.push({
            name: 'ML-DSA key registration',
            ok: reg.status === 'first' && before,
            detail: reg.status === 'first'
                ? `first key of ${doc.agent.key}, registered ${reg.first!.registeredAt} (${before ? 'before' : 'AFTER'} the receipt), tx ${reg.first!.txHash}`
                : `${reg.status} on ${doc.agent.key}`,
        });
        checks.push(await checkOnChain(doc, sig.sha, net));
    }

    const tx = paymentOf(doc)?.tx;
    if (tx) checks.push(...checkPayment(doc, await checkTransaction(tx, net), net));
    return { cid, network: net, type: doc.record?.type ?? null, checks, ok: checks.every((c) => c.ok) };
}

type RecordPayment = { tx?: string; from?: string; to?: string; asset?: string; amount?: string };
const paymentOf = (doc: ReceiptDocument) => doc.record?.payment as RecordPayment | undefined;

/** Checks 7-8, offline: compare the record with what the transaction did (from checkTransaction or checkEnvelope). */
export function checkPayment(doc: ReceiptDocument, chain: Pick<CheckResult, 'transfers' | 'authorizations'>, net: NetworkName): Check[] {
    const payment = paymentOf(doc);
    if (!payment?.tx) return [];
    const owner = (doc.record?.payerAccount as { ownerKeyId?: string } | undefined)?.ownerKeyId;
    // Receipts from before this example wrote the asset as "USDC" and the amount as a decimal.
    const asset = payment.asset === 'USDC' ? usdcContract(net) : payment.asset;
    const moved = chain.transfers.find((t) => t.from === payment.from && t.to === payment.to && t.asset === asset
        && (t.amount === payment.amount || formatUsdc(t.amount) === payment.amount));
    const auth = chain.authorizations.find((a) => a.account === payment.from);
    return [
        {
            name: 'payment matches the record',
            ok: !!moved,
            detail: moved ? `${payment.amount} of ${payment.asset} from ${payment.from} to ${payment.to}, tx ${payment.tx}` : `tx ${payment.tx} has no such transfer`,
        },
        {
            name: 'payment authorized with ML-DSA-65',
            ok: !!auth?.verifies && (!owner || auth.ownerKeyId === owner),
            detail: auth ? `owner key ${auth.ownerKeyId}${owner && auth.ownerKeyId !== owner ? ` (record says ${owner})` : ''}` : 'no contract-account authorization found',
        },
    ];
}

if (typeof process !== 'undefined' && import.meta.url === `file://${process.argv[1]}`) {
    const [cid, netArg] = process.argv.slice(2);
    if (!cid || (netArg && !isNetwork(netArg))) {
        console.error('usage: npm run verify-receipt -- <CID> [testnet|mainnet]');
        process.exit(2);
    }
    const result = await verifyReceipt(cid, netArg as NetworkName | undefined);
    for (const c of result.checks) console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name}: ${c.detail}`);
    console.log(result.ok ? `\nreceipt ${cid} verified` : `\nreceipt ${cid} did NOT verify`);
    process.exit(result.ok ? 0 : 1);
}
