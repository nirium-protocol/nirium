import { Asset, BASE_FEE, Horizon, Keypair, Networks, Operation, TransactionBuilder } from '@stellar/stellar-sdk';

export const HORIZON = 'https://horizon-testnet.stellar.org';
export const USDC = new Asset('USDC', 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5');

const server = new Horizon.Server(HORIZON);

export const explorerTx = (hash: string): string => `https://stellar.expert/explorer/testnet/tx/${hash}`;

async function account(pub: string): Promise<Horizon.AccountResponse | null> {
    try {
        return await server.loadAccount(pub);
    } catch (err) {
        if ((err as { response?: { status?: number } }).response?.status === 404) return null;
        throw err;
    }
}

/** Friendbot only when the account does not exist yet, so `setup` can run again. */
export async function fund(pub: string): Promise<boolean> {
    if (await account(pub)) return false;
    const res = await fetch(`https://friendbot.stellar.org?addr=${pub}`);
    if (!res.ok) throw new Error(`Friendbot failed for ${pub}: HTTP ${res.status}`);
    return true;
}

async function submit(key: Keypair, op: ReturnType<typeof Operation.changeTrust>): Promise<string> {
    const source = await server.loadAccount(key.publicKey());
    const tx = new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
        .addOperation(op)
        .setTimeout(60)
        .build();
    tx.sign(key);
    return (await server.submitTransaction(tx)).hash;
}

const hasTrustline = (acc: Horizon.AccountResponse): boolean =>
    acc.balances.some((b) => 'asset_code' in b && b.asset_code === USDC.code && b.asset_issuer === USDC.issuer);

export async function trustUsdc(key: Keypair): Promise<boolean> {
    const acc = await account(key.publicKey());
    if (!acc) throw new Error(`${key.publicKey()} does not exist: run Friendbot first.`);
    if (hasTrustline(acc)) return false;
    await submit(key, Operation.changeTrust({ asset: USDC }));
    return true;
}

/** Sells 20 XLM for USDC on the testnet market, to the same account: no faucet, no captcha. */
export async function buyUsdc(key: Keypair): Promise<string> {
    return submit(
        key,
        Operation.pathPaymentStrictSend({
            sendAsset: Asset.native(),
            sendAmount: '20',
            destination: key.publicKey(),
            destAsset: USDC,
            destMin: '1',
        }),
    );
}

/** USDC balance as a decimal string, `'0'` without a trustline or account. */
export async function usdcBalance(pub: string): Promise<string> {
    const acc = await account(pub);
    const line = acc?.balances.find((b) => 'asset_code' in b && b.asset_code === USDC.code && b.asset_issuer === USDC.issuer);
    return line ? line.balance : '0';
}
