import "dotenv/config";
import { randomBytes } from "node:crypto";
import { Keypair } from "@stellar/stellar-sdk";
import { buyUsdcWithXlm, ensureUsdcTrustline, fundWithFriendbot, usdcBalance } from "./accounts.js";
import { need, needPublicKey, serverUrl } from "./config.js";
import { explorerTx, payOnce, probeChallenge, type PaidRequest } from "./pay.js";
import { listen, SIGNALS_PATH } from "./server.js";
import { printEvidence } from "./verify.js";

function keys(): void {
  for (const name of ["SERVER", "PAYER"]) {
    const keypair = Keypair.random();
    console.log(`${name}_SECRET=${keypair.secret()}`);
    console.log(`${name}_PUBLIC=${keypair.publicKey()}`);
  }
  console.log(`MPP_SECRET_KEY=${randomBytes(32).toString("hex")}`);
}

async function setup(): Promise<void> {
  const serverSecret = need("SERVER_SECRET");
  const payerSecret = need("PAYER_SECRET");
  const serverKey = Keypair.fromSecret(serverSecret).publicKey();
  const payerKey = Keypair.fromSecret(payerSecret).publicKey();

  await fundWithFriendbot(serverKey);
  await fundWithFriendbot(payerKey);
  for (const [who, secret] of [["server", serverSecret], ["payer", payerSecret]] as const) {
    const hash = await ensureUsdcTrustline(secret);
    console.log(`${who} trustline: ${hash ? explorerTx(hash) : "already present"}`);
  }
  const swap = await buyUsdcWithXlm(payerSecret, process.env.BUY_USDC_XLM ?? "100");
  console.log(`payer bought USDC: ${explorerTx(swap)}`);
  console.log(`server USDC ${await usdcBalance(serverKey)} | payer USDC ${await usdcBalance(payerKey)}`);
}

async function serve(): Promise<void> {
  const server = await listen({
    recipient: needPublicKey("SERVER_PUBLIC"),
    secretKey: need("MPP_SECRET_KEY"),
    amount: process.env.MPP_AMOUNT ?? "0.01",
    port: Number(process.env.PORT ?? "3412"),
  });
  process.on("SIGINT", () => {
    void server.close().then(() => process.exit(0));
  });
}

function report(paid: PaidRequest): void {
  console.log(`HTTP ${paid.status}`);
  console.log(`body  ${JSON.stringify(paid.body)}`);
  if (paid.receipt) console.log(`receipt ${JSON.stringify(paid.receipt)}`);
  if (paid.txHash) console.log(`settlement tx ${paid.txHash}\n${explorerTx(paid.txHash)}`);
}

async function demo(): Promise<void> {
  const serverKey = needPublicKey("SERVER_PUBLIC");
  const payerKey = needPublicKey("PAYER_PUBLIC");
  const running = await listen({
    recipient: serverKey,
    secretKey: need("MPP_SECRET_KEY"),
    amount: process.env.MPP_AMOUNT ?? "0.01",
    port: Number(process.env.PORT ?? "3412"),
  });
  let paid: PaidRequest;
  try {
    paid = await payWithChallenge();
  } finally {
    await running.close();
  }
  const credited = await printEvidence({ recipient: serverKey, payer: payerKey, txHash: paid.txHash });
  if (paid.status !== 200 || !paid.txHash || !credited) process.exitCode = 1;
}

async function payWithChallenge(): Promise<PaidRequest> {
  const url = `${serverUrl()}${SIGNALS_PATH}`;
  const challenge = await probeChallenge(url);
  console.log(`unpaid request -> 402${challenge ? `\n  ${challenge}` : ""}`);
  const paid = await payOnce({ url, secretKey: need("PAYER_SECRET") });
  report(paid);
  return paid;
}

async function pay(): Promise<void> {
  const paid = await payWithChallenge();
  if (paid.status !== 200 || !paid.txHash) process.exitCode = 1;
}

async function verify(): Promise<void> {
  const txHash = process.argv[3];
  if (!txHash) {
    console.error("usage: cli.ts verify <txHash>  (or `npm run verify -- <txHash>`)");
    process.exit(1);
  }
  const covered = await printEvidence({
    recipient: needPublicKey("SERVER_PUBLIC"),
    payer: needPublicKey("PAYER_PUBLIC"),
    txHash,
  });
  if (!covered) process.exitCode = 1;
}

const command = process.argv[2];
const commands: Record<string, () => Promise<void> | void> = {
  keys,
  setup,
  server: serve,
  pay,
  verify,
  demo,
};

const run = commands[command ?? ""];
if (!run) {
  console.error(`usage: cli.ts <${Object.keys(commands).join("|")}>`);
  process.exit(1);
}
await run();
