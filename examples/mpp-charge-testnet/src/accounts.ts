import {
  Asset,
  BASE_FEE,
  Horizon,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
} from "@stellar/stellar-sdk";

export const USDC_ISSUER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";

/** Circle's testnet USDC, the asset the upstream Charge server prices in by default. */
export const TESTNET_USDC = new Asset("USDC", USDC_ISSUER);

export function horizon(): Horizon.Server {
  return new Horizon.Server(process.env.HORIZON_URL ?? "https://horizon-testnet.stellar.org");
}

export async function fundWithFriendbot(publicKey: string): Promise<void> {
  const res = await fetch(`https://friendbot.stellar.org/?addr=${encodeURIComponent(publicKey)}`, {
    signal: AbortSignal.timeout(30_000),
  });
  // Friendbot answers 400 for an account it has already funded.
  if (!res.ok && res.status !== 400) throw new Error(`friendbot HTTP ${res.status}`);
}

async function submit(secret: string, build: (tx: TransactionBuilder) => void): Promise<string> {
  const keypair = Keypair.fromSecret(secret);
  const server = horizon();
  const account = await server.loadAccount(keypair.publicKey());
  const builder = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: Networks.TESTNET });
  build(builder);
  const tx = builder.setTimeout(60).build();
  tx.sign(keypair);
  const result = await server.submitTransaction(tx);
  return result.hash;
}

/** Adds a USDC trustline unless the account already has one. Returns the tx hash when it did work. */
export async function ensureUsdcTrustline(secret: string): Promise<string | undefined> {
  const keypair = Keypair.fromSecret(secret);
  const account = await horizon().loadAccount(keypair.publicKey());
  const hasLine = account.balances.some(
    (line) => "asset_code" in line
      && line.asset_code === TESTNET_USDC.getCode()
      && "asset_issuer" in line
      && line.asset_issuer === TESTNET_USDC.getIssuer(),
  );
  if (hasLine) return undefined;
  return submit(secret, (tx) => tx.addOperation(Operation.changeTrust({ asset: TESTNET_USDC })));
}

/**
 * Testnet USDC comes from Circle's faucet, which needs a browser. The testnet
 * order book trades XLM for USDC, so a Friendbot-funded account can buy some
 * without leaving the terminal.
 */
export async function buyUsdcWithXlm(secret: string, xlmAmount = "100"): Promise<string> {
  const server = horizon();
  const paths = await server.strictSendPaths(Asset.native(), xlmAmount, [TESTNET_USDC]).call();
  const best = paths.records?.[0];
  if (!best) throw new Error(`no testnet order book path XLM -> USDC for ${xlmAmount} XLM`);
  // 2% of slack: the book can move between the path query and the submit.
  const destMin = (Number(best.destination_amount) * 0.98).toFixed(7);
  const payer = Keypair.fromSecret(secret).publicKey();
  return submit(secret, (tx) => tx.addOperation(Operation.pathPaymentStrictSend({
    sendAsset: Asset.native(),
    sendAmount: xlmAmount,
    destination: payer,
    destAsset: TESTNET_USDC,
    destMin,
    path: best.path.map((p) => (p.asset_type === "native" ? Asset.native() : new Asset(p.asset_code, p.asset_issuer))),
  })));
}

export async function usdcBalance(publicKey: string): Promise<string> {
  const account = await horizon().loadAccount(publicKey);
  const line = account.balances.find(
    (balance) => "asset_code" in balance
      && balance.asset_code === TESTNET_USDC.getCode()
      && "asset_issuer" in balance
      && balance.asset_issuer === TESTNET_USDC.getIssuer(),
  );
  return line && "balance" in line ? line.balance : "0";
}
