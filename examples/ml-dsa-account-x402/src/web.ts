// The web page: pays an x402 endpoint from an ML-DSA account, signing in the
// browser, checks the settled transaction, and optionally anchors the receipt
// from the page. Testnet only: it asks for seeds, and a page that holds a seed
// is a test tool, not a wallet. Seeds stay in this tab's memory.
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { wrapFetchWithPayment, x402Client, decodePaymentResponseHeader } from '@x402/fetch';
import type { PaymentRequirements } from '@x402/core/types';
import { MlDsaAccountExactScheme } from './scheme.js';
import { checkTransaction } from './check-tx.js';
import { fromHex, keyId } from './ml-dsa-auth.js';
import { NETWORKS, usdcContract } from './networks.js';
import { paymentRecord, refusalRecord, type Limits } from './receipt-record.js';
import { anchorReceiptInBrowser, sha256Hex } from './receipt-browser.js';

const net = 'testnet' as const;

export interface RunInput {
    contract: string;
    seedHex: string;
    url: string;
    maxAmount: string;
    agentSecret?: string;
    receiptSeedHex?: string;
}

export interface RunOutput {
    status: 'paid' | 'refused';
    tx?: string;
    verifies?: boolean;
    reason?: string;
    receipt?: string;
}

const out = () => document.getElementById('log') as HTMLPreElement;
function log(line: string) {
    out().textContent += `${line}\n`;
}

export async function run(input: RunInput): Promise<RunOutput> {
    const cfg = NETWORKS[net];
    if (!/^[0-9a-f]{64}$/i.test(input.seedHex)) throw new Error('the ML-DSA seed must be 64 hex characters');
    const owner = ml_dsa65.keygen(fromHex(input.seedHex));
    const payer = { address: input.contract, ownerKeyId: keyId(owner.publicKey) };
    const limits: Limits = { maxAmount: input.maxAmount, allowedAssets: [usdcContract(net)] };
    const signer = input.agentSecret && input.receiptSeedHex
        ? { agentSecret: input.agentSecret, receiptSeedHex: input.receiptSeedHex }
        : null;
    log(`account ${input.contract}, owner key ${payer.ownerKeyId.slice(0, 16)}...`);

    let refused: { req: PaymentRequirements; reason: string } | null = null;
    const scheme = new MlDsaAccountExactScheme({
        accountContractId: input.contract,
        secretKey: owner.secretKey,
        rpcUrl: cfg.rpcUrl,
        networkPassphrase: cfg.passphrase,
        maxAmount: BigInt(input.maxAmount),
        allowedAssets: limits.allowedAssets,
        onRefuse: (req, reason) => { refused = { req, reason }; },
    });
    const client = x402Client.fromConfig({ schemes: [{ network: cfg.x402, client: scheme }], spendControls: false });
    const pay = wrapFetchWithPayment(fetch, client);

    let res: Response;
    try {
        log(`GET ${input.url}`);
        res = await pay(input.url);
    } catch (e) {
        const r = refused as { req: PaymentRequirements; reason: string } | null;
        if (!r) throw e;
        log(`refused before signing: ${r.reason}`);
        let receipt: string | undefined;
        if (signer) {
            const record = refusalRecord({
                net, madeIn: 'web page', reason: r.reason, payer, limits,
                requested: { amount: r.req.amount, asset: r.req.asset, payTo: r.req.payTo },
                request: { method: 'GET', url: input.url },
            });
            receipt = (await anchorReceiptInBrowser(record, signer, net, { tag: 'ml-dsa-account-refusal' })).cid;
            log(`refusal receipt ${receipt}`);
        }
        return { status: 'refused', reason: r.reason, receipt };
    }

    const body = new Uint8Array(await res.arrayBuffer());
    const header = res.headers.get('PAYMENT-RESPONSE') ?? res.headers.get('X-PAYMENT-RESPONSE');
    if (!header) throw new Error(`HTTP ${res.status} without a PAYMENT-RESPONSE header: nothing was settled`);
    const settle = decodePaymentResponseHeader(header);
    log(`HTTP ${res.status}, settled in ${settle.transaction}`);

    let check: Awaited<ReturnType<typeof checkTransaction>> | undefined;
    for (let i = 0; i < 20 && !check; i++) {
        try { check = await checkTransaction(settle.transaction, net); } catch { await new Promise((r) => setTimeout(r, 1500)); }
    }
    if (!check) throw new Error(`could not read ${settle.transaction}`);
    const auth = check.authorizations.find((a) => a.account === input.contract);
    const transfer = check.transfers.find((t) => t.from === input.contract);
    log(`on chain: ${auth?.signatureBytes ?? 0}-byte ML-DSA-65 signature ${auth?.verifies ? 'verifies' : 'does NOT verify'} with the owner key`);

    let receipt: string | undefined;
    if (signer && auth?.verifies && transfer) {
        const record = paymentRecord({
            net, mode: 'x402', madeIn: 'web page', purpose: `x402 GET ${input.url}`,
            tx: settle.transaction, payer, to: transfer.to, asset: transfer.asset, amount: transfer.amount, limits,
            request: { method: 'GET', url: input.url, status: res.status, responseSha256: await sha256Hex(body) },
        });
        receipt = (await anchorReceiptInBrowser(record, signer, net, { txHash: settle.transaction })).cid;
        log(`receipt ${receipt} (Ed25519 + ML-DSA-65, signed in this page)`);
    }
    return { status: 'paid', tx: settle.transaction, verifies: !!auth?.verifies, receipt };
}

function field(id: string): string {
    return (document.getElementById(id) as HTMLInputElement).value.trim();
}

document.getElementById('pay-form')?.addEventListener('submit', (ev) => {
    ev.preventDefault();
    out().textContent = '';
    run({
        contract: field('contract'),
        seedHex: field('seed'),
        url: field('url'),
        maxAmount: field('max'),
        agentSecret: field('agent') || undefined,
        receiptSeedHex: field('receipt-seed') || undefined,
    }).then(
        (r) => log(`done: ${JSON.stringify(r)}`),
        (e) => log(`error: ${(e as Error).message}`),
    );
});

(window as unknown as { mlDsaExample: { run: typeof run } }).mlDsaExample = { run };
(document.getElementById('url') as HTMLInputElement | null)?.setAttribute('value', `${NETWORKS[net].niriumNode}/api/v1/premium/market`);
