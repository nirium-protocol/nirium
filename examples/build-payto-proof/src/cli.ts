import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { Keypair } from '@stellar/stellar-sdk';
import { config } from 'dotenv';
import { anchorWith, TAG, verify } from './audit.js';
import { buy } from './buyer.js';
import { buyUsdc, explorerTx, fund, trustUsdc, usdcBalance } from './ledger.js';
import { createApp, HONEST_ROUTE, PROOF_PATH, SWAPPED_ROUTE } from './seller.js';

const ENV = '.env';
const EVIDENCE = 'records/evidence.json';
const PORT = 3630;
const KEYS = ['SELLER_SECRET', 'BUYER_SECRET', 'DECOY_SECRET'] as const;
const FACILITATOR_GEN = 'https://channels.openzeppelin.com/testnet/gen';

const load = () => config({ path: ENV, quiet: true });

function env(name: string): string {
    const value = process.env[name];
    if (!value) throw new Error(`${name} is missing from ${ENV}: run \`npm run keys\` first.`);
    return value;
}

const key = (name: (typeof KEYS)[number]) => Keypair.fromSecret(env(name));

const accounts = () => ({
    seller: key('SELLER_SECRET').publicKey(),
    buyer: key('BUYER_SECRET').publicKey(),
    decoy: key('DECOY_SECRET').publicKey(),
});

function appendEnv(line: string): void {
    const existing = existsSync(ENV) ? readFileSync(ENV, 'utf8') : '';
    const separator = existing && !existing.endsWith('\n') ? '\n' : '';
    appendFileSync(ENV, `${separator}${line}\n`, { mode: 0o600 });
    chmodSync(ENV, 0o600);
}

const publicUrl = (): URL => new URL(env('PUBLIC_URL'));

function requireHttps(): URL {
    const url = publicUrl();
    if (url.protocol !== 'https:') {
        throw new Error(
            `PUBLIC_URL is ${url.origin}. withPayToProof only reads payout proofs for https URLs: over http the check ` +
                'returns "unchecked" and a swapped payTo would be paid. Put the seller behind https (see README).',
        );
    }
    return url;
}

type Evidence = Record<string, unknown>;

function saveEvidence(patch: Evidence): void {
    mkdirSync('records', { recursive: true });
    const current = existsSync(EVIDENCE) ? (JSON.parse(readFileSync(EVIDENCE, 'utf8')) as Evidence) : {};
    writeFileSync(EVIDENCE, `${JSON.stringify({ ...current, ...patch }, null, 2)}\n`);
}

async function keys(): Promise<void> {
    const existing = existsSync(ENV) ? readFileSync(ENV, 'utf8') : '';
    for (const name of KEYS) {
        if (new RegExp(`^${name}=S[A-Z2-7]{55}\\s*$`, 'm').test(existing)) continue;
        appendEnv(`${name}=${Keypair.random().secret()}`);
    }
    if (!/^FACILITATOR_API_KEY=\S+/m.test(existing)) {
        const res = await fetch(FACILITATOR_GEN);
        const body = (await res.json().catch(() => ({}))) as { apiKey?: string };
        if (!res.ok || !body.apiKey) throw new Error(`Could not get a testnet facilitator key: HTTP ${res.status}`);
        appendEnv(`FACILITATOR_API_KEY=${body.apiKey}`);
    }
    // PUBLIC_URL is not a secret: one given in the shell replaces the stored one (tunnel URLs change).
    const shellUrl = process.env.PUBLIC_URL;
    if (shellUrl) {
        const current = readFileSync(ENV, 'utf8');
        if (/^PUBLIC_URL=.*$/m.test(current)) writeFileSync(ENV, current.replace(/^PUBLIC_URL=.*$/m, `PUBLIC_URL=${shellUrl}`), { mode: 0o600 });
        else appendEnv(`PUBLIC_URL=${shellUrl}`);
    }
    load();
    for (const [role, pub] of Object.entries(accounts())) console.log(`${role.padEnd(6)} ${pub}`);
}

async function setup(): Promise<void> {
    const roles = [['seller', 'SELLER_SECRET'], ['buyer', 'BUYER_SECRET'], ['decoy', 'DECOY_SECRET']] as const;
    for (const [role, name] of roles) {
        const k = key(name);
        const funded = await fund(k.publicKey());
        const trusted = await trustUsdc(k);
        console.log(`${role.padEnd(6)} ${k.publicKey()}  ${funded ? 'funded' : 'exists'}, USDC trustline ${trusted ? 'added' : 'present'}`);
    }
    const buyer = key('BUYER_SECRET');
    if (Number(await usdcBalance(buyer.publicKey())) < 0.05) {
        const hash = await buyUsdc(buyer);
        console.log(`buyer bought USDC with 20 XLM: ${explorerTx(hash)}`);
    }
    console.log(`buyer USDC balance: ${await usdcBalance(buyer.publicKey())}`);
}

function seller(): void {
    const url = publicUrl();
    const { seller: sellerPub, decoy } = accounts();
    const app = createApp({ publicHost: url.host, seller: sellerPub, decoy, facilitatorApiKey: env('FACILITATOR_API_KEY') });
    app.listen(PORT, () => {
        console.log(`seller on :${PORT} as ${url.origin}`);
        console.log(`proof          ${url.origin}${PROOF_PATH}  (publishes ${sellerPub})`);
        console.log(`honest quote   ${url.origin}${HONEST_ROUTE}  (payTo ${sellerPub})`);
        console.log(`swapped quote  ${url.origin}${SWAPPED_ROUTE}  (payTo ${decoy})`);
    });
}

async function buyHonest(): Promise<number> {
    const url = requireHttps();
    const buyer = key('BUYER_SECRET');
    const target = `${url.origin}${HONEST_ROUTE}`;
    const result = await buy(target, { secretKey: buyer.secret(), anchor: anchorWith(buyer) });
    if (result.kind !== 'paid') throw new Error(`Expected a payment, got a refusal: ${result.reason}`);
    console.log(`paid ${target}: HTTP ${result.status}`);
    console.log(`tx   ${result.tx}`);
    console.log(`     ${explorerTx(result.tx)}`);
    console.log(`cid  ${result.cid}`);
    saveEvidence({
        network: 'stellar:testnet',
        tag: TAG,
        host: url.host,
        accounts: accounts(),
        payment: { url: target, tx: result.tx, explorer: explorerTx(result.tx), cid: result.cid },
    });
    return 0;
}

async function buySwapped(): Promise<number> {
    const url = requireHttps();
    const buyer = key('BUYER_SECRET');
    const { decoy } = accounts();
    const target = `${url.origin}${SWAPPED_ROUTE}`;
    const before = await usdcBalance(buyer.publicKey());
    const result = await buy(target, { secretKey: buyer.secret(), anchor: anchorWith(buyer) });
    console.log(`buyer USDC  before ${before}  after ${await usdcBalance(buyer.publicKey())}`);
    console.log(`decoy USDC  ${await usdcBalance(decoy)}`);
    if (result.kind === 'paid') {
        console.log(`PAID the swapped address: ${explorerTx(result.tx)}`);
        return 1;
    }
    console.log(`refused     ${result.code}: ${result.reason}`);
    console.log(`evidence    ${JSON.stringify(result.evidence)}`);
    console.log('signed: no');
    console.log(`cid         ${result.cid}`);
    saveEvidence({ refusal: { url: target, code: result.code, evidence: result.evidence, cid: result.cid } });
    return 0;
}

function verifyAll(): number {
    const evidence = JSON.parse(readFileSync(EVIDENCE, 'utf8')) as { payment?: { cid?: string }; refusal?: { cid?: string } };
    const cids = [evidence.payment?.cid, evidence.refusal?.cid].filter((c): c is string => Boolean(c));
    if (cids.length === 0) throw new Error(`${EVIDENCE} lists no CID yet.`);
    let failed = 0;
    for (const cid of cids) {
        const res = verify(cid);
        console.log(`${res.ok ? 'OK  ' : 'FAIL'} ${cid}\n${res.output}\n`);
        if (!res.ok) failed++;
    }
    return failed === 0 ? 0 : 1;
}

/** Resolves to an exit code, or to null for the long-running seller. */
async function main(command: string | undefined): Promise<number | null> {
    load();
    switch (command) {
        case 'keys':
            await keys();
            return 0;
        case 'setup':
            await setup();
            return 0;
        case 'seller':
            seller();
            return null;
        case 'buy':
            return buyHonest();
        case 'buy-swapped':
            return buySwapped();
        case 'verify':
            return verifyAll();
        default:
            throw new Error('Usage: cli.ts keys | setup | seller | buy | buy-swapped | verify');
    }
}

main(process.argv[2]).then(
    (code) => {
        if (code !== null) process.exitCode = code;
    },
    (err: unknown) => {
        console.error(err instanceof Error ? err.message : err);
        process.exitCode = 1;
    },
);
