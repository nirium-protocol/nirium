import "dotenv/config";

import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { pathToFileURL } from "node:url";

import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { Agent } from "nirium";

import { explorerTx, licenseAsset, payOnly, readChallenge, type Challenge, type LicenseRun } from "./client.js";
import { createCreatorApp, licensePath } from "./creator.js";
import { CREATORS, CREATOR_A, CREATOR_B, type CreatorListing } from "./creators.js";
import { buyUsdcWithXlm, ensureUsdcTrustline, fundWithFriendbot, usdcBalance } from "./setup.js";
import { creatorEvidence, formatPayment } from "./verify.js";

function need(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing ${name}. See .env.example.`);
    process.exit(1);
  }
  return value;
}

function needPublicKey(name: string): string {
  const value = need(name);
  if (!StrKey.isValidEd25519PublicKey(value)) {
    console.error(`${name} is not a Stellar public key (G...).`);
    process.exit(1);
  }
  return value;
}

function envPrefix(listing: CreatorListing): string {
  return listing.label.toUpperCase().replace("-", "_");
}

function defaultPort(listing: CreatorListing): string {
  return listing.label === CREATOR_A.label ? "3404" : "3405";
}

function creatorUrl(listing: CreatorListing): string {
  const override = process.env[`${envPrefix(listing)}_URL`];
  if (override) return override;
  const port = process.env[`${envPrefix(listing)}_PORT`] ?? defaultPort(listing);
  return `http://127.0.0.1:${port}${licensePath(listing.asset.id)}`;
}

function secretFor(listing: CreatorListing): string {
  return need(listing.label === CREATOR_A.label ? "CREATOR_A_SECRET" : "CREATOR_B_SECRET");
}

async function startCreator(listing: CreatorListing, port: number): Promise<Server> {
  const app = createCreatorApp({
    name: listing.name,
    signer: Keypair.fromSecret(secretFor(listing)),
    asset: listing.asset,
    price: listing.price,
    facilitatorApiKey: need("FACILITATOR_API_KEY"),
    ...(process.env.FACILITATOR_URL ? { facilitatorUrl: process.env.FACILITATOR_URL } : {}),
  });
  const server = app.listen(port);
  await new Promise<void>((resolve, reject) => {
    server.once("listening", () => resolve());
    server.once("error", reject);
  });
  return server;
}

function printChallenge(listing: CreatorListing, url: string, challenge: Challenge): void {
  console.log(`${listing.label} (${listing.name}) sells "${listing.asset.title}" at ${url}`);
  console.log(`  unpaid request -> 402: pay ${challenge.amount} of ${challenge.asset} on ${challenge.network}`);
  console.log(`  payTo: ${challenge.payTo}`);
}

async function unpaid(): Promise<void> {
  for (const listing of CREATORS) {
    const url = creatorUrl(listing);
    printChallenge(listing, url, await readChallenge(url));
  }
}

function printRun(run: LicenseRun): void {
  const { token } = run;
  console.log(`  paid ${run.challenge.amount} to ${run.challenge.payTo} (the challenge names no other account)`);
  console.log(`  token ${token.licenseId} for "${token.asset.title}" (${token.asset.id})`);
  console.log(`  licensee: ${token.licensee}`);
  console.log(`  signature: ${run.check.ok ? "VALID" : `INVALID (${run.check.reasons.join("; ")})`}`);
  console.log(`  token sha256: ${run.digest}`);
  if (run.settlementTx) {
    console.log(`  settlement tx: ${run.settlementTx}`);
    console.log(`  ${run.explorerUrl ?? explorerTx(run.settlementTx, run.challenge.network)}`);
  } else {
    console.log("  settlement tx: not in the response headers");
  }
}

async function license(): Promise<void> {
  const buyer = Keypair.fromSecret(need("BUYER_SECRET"));
  const expected: Array<[CreatorListing, string]> = [
    [CREATOR_A, needPublicKey("CREATOR_A_PUBLIC")],
    [CREATOR_B, needPublicKey("CREATOR_B_PUBLIC")],
  ];
  console.log(`buyer: ${buyer.publicKey()}`);

  let failed = false;
  for (const [listing, creatorPublicKey] of expected) {
    const agent = new Agent({ apiKey: "unused-x402-only" });
    agent.initX402({
      secretKey: need("BUYER_SECRET"),
      network: "stellar:testnet",
      maxAmountPerPayment: "$0.10",
      policy: payOnly(creatorPublicKey),
    });
    const run = await licenseAsset({
      url: creatorUrl(listing),
      assetId: listing.asset.id,
      creatorPublicKey,
      licensee: buyer.publicKey(),
      paidFetch: (url) => agent.x402Fetch(url),
    });
    console.log(`${listing.label} (${listing.name})`);
    printRun(run);
    if (!run.check.ok) failed = true;
  }
  if (failed) process.exitCode = 1;
}

/** One terminal: both creators in-process on ephemeral ports, then a paying client. */
async function demo(): Promise<void> {
  const servers: Server[] = [];
  try {
    for (const listing of CREATORS) {
      const server = await startCreator(listing, 0);
      servers.push(server);
      const { port } = server.address() as AddressInfo;
      process.env[`${envPrefix(listing)}_URL`] = `http://127.0.0.1:${port}${licensePath(listing.asset.id)}`;
      console.log(`${listing.label} listening on http://127.0.0.1:${port}`);
    }
    console.log("\n== without payment ==");
    await unpaid();
    console.log("\n== with payment ==");
    await license();
  } finally {
    await Promise.all(servers.map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
  }
}

async function setup(): Promise<void> {
  const accounts: Array<[string, string]> = [
    [CREATOR_A.label, need("CREATOR_A_SECRET")],
    [CREATOR_B.label, need("CREATOR_B_SECRET")],
    ["buyer", need("BUYER_SECRET")],
  ];
  for (const [label, secret] of accounts) {
    const publicKey = Keypair.fromSecret(secret).publicKey();
    await fundWithFriendbot(publicKey);
    const trust = await ensureUsdcTrustline(secret);
    console.log(`${label} ${publicKey}: ${trust ? `trustline added (${trust})` : "trustline already present"}`);
  }
  const buyerSecret = need("BUYER_SECRET");
  const buyerPublic = Keypair.fromSecret(buyerSecret).publicKey();
  if (Number(await usdcBalance(buyerPublic)) < 1) {
    const hash = await buyUsdcWithXlm(buyerSecret, process.env.BUY_USDC_XLM ?? "100");
    console.log(`buyer bought testnet USDC with XLM: ${hash}\n${explorerTx(hash)}`);
  }
  for (const [label, secret] of accounts) {
    console.log(`${label} USDC balance: ${await usdcBalance(Keypair.fromSecret(secret).publicKey())}`);
  }
}

/** Reads the chain: what each creator holds, and who paid it. */
async function verify(): Promise<void> {
  for (const listing of CREATORS) {
    const publicKey = needPublicKey(`${envPrefix(listing)}_PUBLIC`);
    const evidence = await creatorEvidence(publicKey);
    console.log(`${listing.label} (${listing.name}) ${publicKey}`);
    console.log(`  USDC balance: ${evidence.balance}`);
    if (evidence.payments.length === 0) {
      console.log("  no incoming USDC payments on testnet yet");
      continue;
    }
    for (const payment of evidence.payments) console.log(formatPayment(payment));
  }
}

async function main(): Promise<void> {
  const command = process.argv[2];
  switch (command) {
    case "keys": {
      for (const label of ["CREATOR_A", "CREATOR_B", "BUYER"]) {
        const keypair = Keypair.random();
        console.log(`${label}_SECRET=${keypair.secret()}`);
        console.log(`${label}_PUBLIC=${keypair.publicKey()}`);
      }
      console.log("\nPut the secrets in .env only. Never commit them.");
      return;
    }
    case "setup": {
      await setup();
      return;
    }
    case "serve": {
      for (const listing of CREATORS) {
        const port = Number(process.env[`${envPrefix(listing)}_PORT`] ?? defaultPort(listing));
        await startCreator(listing, port);
        const payTo = Keypair.fromSecret(secretFor(listing)).publicKey();
        console.log(`${listing.label} (${listing.name}) sells "${listing.asset.title}" at ${creatorUrl(listing)} price ${listing.price} payTo ${payTo}`);
      }
      return;
    }
    case "unpaid": {
      await unpaid();
      return;
    }
    case "license": {
      await license();
      return;
    }
    case "verify": {
      await verify();
      return;
    }
    case "demo": {
      await demo();
      return;
    }
    default:
      console.log("usage: cli.ts keys | setup | serve | unpaid | license | verify | demo");
      process.exitCode = command ? 1 : 0;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
