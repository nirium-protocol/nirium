import {
  Asset,
  BASE_FEE,
  Horizon,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
} from "@stellar/stellar-sdk";

/** Circle's testnet USDC, the asset x402Serve prices in by default. */
export const TESTNET_USDC = new Asset(
  "USDC",
  "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
);

export const HORIZON_TESTNET = "https://horizon-testnet.stellar.org";

export function horizon(): Horizon.Server {
  return new Horizon.Server(process.env.HORIZON_URL ?? HORIZON_TESTNET);
}

export async function fundWithFriendbot(publicKey: string): Promise<void> {
  const res = await fetch(
    `https://friendbot.stellar.org/?addr=${encodeURIComponent(publicKey)}`,
    { signal: AbortSignal.timeout(30_000) },
  );
  // Friendbot answers 400 for an account it has already funded.
  if (!res.ok && res.status !== 400) throw new Error(`friendbot HTTP ${res.status}`);
}

async function submit(secret: string, build: (tx: TransactionBuilder) => void): Promise<string> {
  const keypair = Keypair.fromSecret(secret);
  const server = horizon();
  const account = await server.loadAccount(keypair.publicKey());
  const builder = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  });
  build(builder);
  const tx = builder.setTimeout(60).build();
  tx.sign(keypair);
  const result = await server.submitTransaction(tx);
  return result.hash;
}

function usdcLine(account: Horizon.AccountResponse) {
  return account.balances.find(
    (b) => (b.asset_type === "credit_alphanum4" || b.asset_type === "credit_alphanum12")
      && b.asset_code === TESTNET_USDC.code
      && b.asset_issuer === TESTNET_USDC.issuer,
  );
}

export async function hasUsdcTrustline(publicKey: string): Promise<boolean> {
  const account = await horizon().loadAccount(publicKey);
  return usdcLine(account) !== undefined;
}

export async function ensureUsdcTrustline(secret: string): Promise<string | undefined> {
  const publicKey = Keypair.fromSecret(secret).publicKey();
  if (await hasUsdcTrustline(publicKey)) return undefined;
  return submit(secret, (tx) => tx.addOperation(Operation.changeTrust({ asset: TESTNET_USDC })));
}

export async function usdcBalance(publicKey: string): Promise<string> {
  const account = await horizon().loadAccount(publicKey);
  return usdcLine(account)?.balance ?? "0";
}

/**
 * Testnet USDC is only handed out by Circle's faucet, which needs a browser.
 * The testnet order book trades XLM for USDC, so a Friendbot-funded account can
 * buy a few USDC without leaving the terminal.
 */
export async function buyUsdcWithXlm(secret: string, xlmAmount = "100"): Promise<string> {
  const server = horizon();
  const paths = await server.strictSendPaths(Asset.native(), xlmAmount, [TESTNET_USDC]).call();
  const best = paths.records?.[0];
  if (!best) throw new Error(`no testnet order book path XLM -> USDC for ${xlmAmount} XLM`);
  // 2% of slack: the book can move between the path query and the submit.
  const destMin = (Number(best.destination_amount) * 0.98).toFixed(7);
  return submit(secret, (tx) => tx.addOperation(Operation.pathPaymentStrictSend({
    sendAsset: Asset.native(),
    sendAmount: xlmAmount,
    destination: Keypair.fromSecret(secret).publicKey(),
    destAsset: TESTNET_USDC,
    destMin,
    path: best.path.map((p) => (p.asset_type === "native" ? Asset.native() : new Asset(p.asset_code, p.asset_issuer))),
  })));
}
