/**
 * Offline tests: nothing here reaches the network. `global.fetch` is replaced
 * and only the mock facilitator origin and the local test servers answer;
 * anything else throws. The real paid round trip is the testnet run recorded in
 * the README.
 */
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import test from "node:test";

import express from "express";
import {
  Account,
  Address,
  authorizeEntry,
  Keypair,
  nativeToScVal,
  Networks,
  Operation,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";

import { licenseAsset, payOnly, readChallenge, readSettlementTx } from "../src/client.js";
import { createCreatorApp, issueLicenseForRequest, licensePath, payerFromPaymentHeader } from "../src/creator.js";
import { CREATOR_A, CREATOR_B } from "../src/creators.js";
import { canonicalize, issueLicense, licenseDigest, parseLicenseToken, verifyLicense } from "../src/license.js";
import { TESTNET_USDC } from "../src/setup.js";

const MOCK_FACILITATOR = "https://mock-facilitator.test";
const FEE_PLACEHOLDER = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const PAYER = Keypair.random();
const OTHER = Keypair.random();

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
}

function base64Json(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64");
}

function mockFacilitator(realFetch: typeof fetch): typeof fetch {
  return async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input.toString());
    if (url.hostname === "127.0.0.1" || url.hostname === "localhost") return realFetch(input, init);
    if (url.origin !== MOCK_FACILITATOR) throw new Error(`Unexpected network call to ${url.origin}`);
    if (url.pathname === "/api/x402serve/telemetry") return json({ ok: true });
    if (url.pathname === "/supported") {
      return json({
        kinds: [{ x402Version: 2, scheme: "exact", network: "stellar:testnet" }],
        extensions: [],
        signers: {},
      });
    }
    return json({ isValid: false, invalidReason: "no payment in test" });
  };
}

/** A payment header shaped like the one @x402/stellar produces: base64 JSON with a tx XDR. */
async function paymentHeader(
  payer: Keypair,
  network: "stellar:testnet" | "stellar:pubnet" = "stellar:testnet",
): Promise<string> {
  const passphrase = network === "stellar:testnet" ? Networks.TESTNET : Networks.PUBLIC;
  const args = new xdr.InvokeContractArgs({
    contractAddress: Address.fromString(TESTNET_USDC.contractId(Networks.TESTNET)).toScAddress(),
    functionName: "transfer",
    args: [
      nativeToScVal(payer.publicKey(), { type: "address" }),
      nativeToScVal(OTHER.publicKey(), { type: "address" }),
      nativeToScVal(200000n, { type: "i128" }),
    ],
  });
  const entry = new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddressV2(new xdr.SorobanAddressCredentials({
      address: Address.fromString(payer.publicKey()).toScAddress(),
      nonce: xdr.Int64.fromString("1"),
      signatureExpirationLedger: 0,
      signature: xdr.ScVal.scvVec([]),
    })),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(args),
      subInvocations: [],
    }),
  });
  // The x402 client signs the auth entry, not the envelope: the facilitator pays the fee.
  const signed = await authorizeEntry(entry, payer, 1000, passphrase);
  const tx = new TransactionBuilder(new Account(FEE_PLACEHOLDER, "0"), { fee: "100", networkPassphrase: passphrase })
    .addOperation(Operation.invokeHostFunction({
      func: xdr.HostFunction.hostFunctionTypeInvokeContract(args),
      auth: [signed],
    }))
    .setTimeout(0)
    .build();
  return base64Json({ x402Version: 2, scheme: "exact", network, payload: { transaction: tx.toXDR() } });
}

async function listen(app: express.Express): Promise<{ base: string; close: () => Promise<void> }> {
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    base: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test("canonicalize sorts keys at every level and skips undefined", () => {
  assert.equal(canonicalize({ b: 1, a: { d: 2, c: [3, { f: 4, e: 5 }] } }), '{"a":{"c":[3,{"e":5,"f":4}],"d":2},"b":1}');
  assert.equal(canonicalize({ a: undefined, b: null }), '{"b":null}');
  assert.equal(canonicalize([undefined, 1]), "[null,1]");
});

test("a license verifies under the creator key that signed it", () => {
  const creator = Keypair.random();
  const token = issueLicense({
    asset: CREATOR_A.asset,
    issuer: creator,
    licensee: PAYER.publicKey(),
    price: CREATOR_A.price,
    network: "stellar:testnet",
    issuedAt: new Date("2026-12-22T00:00:00.000Z"),
    licenseId: "fixed",
  });
  assert.equal(token.issuer, creator.publicKey());
  assert.equal(token.issuedAt, "2026-12-22T00:00:00.000Z");
  assert.deepEqual(
    verifyLicense(token, {
      issuerPublicKey: creator.publicKey(),
      assetId: CREATOR_A.asset.id,
      licensee: PAYER.publicKey(),
    }),
    { ok: true, reasons: [] },
  );
  assert.equal(licenseDigest(token), licenseDigest(parseLicenseToken(JSON.parse(JSON.stringify(token)))));
});

test("a changed field, another creator key or another licensee is rejected", () => {
  const creator = Keypair.random();
  const token = issueLicense({
    asset: CREATOR_A.asset,
    issuer: creator,
    licensee: PAYER.publicKey(),
    price: CREATOR_A.price,
    network: "stellar:testnet",
  });

  const tampered = { ...token, asset: { ...token.asset, title: "something else" } };
  const tamperCheck = verifyLicense(tampered, { issuerPublicKey: creator.publicKey() });
  assert.equal(tamperCheck.ok, false);
  assert.match(tamperCheck.reasons.join(" "), /signature/);

  const otherCreator = Keypair.random();
  const wrongIssuer = verifyLicense(token, { issuerPublicKey: otherCreator.publicKey() });
  assert.equal(wrongIssuer.ok, false);
  assert.match(wrongIssuer.reasons.join(" "), /expected/);

  const wrongLicensee = verifyLicense(token, { issuerPublicKey: creator.publicKey(), licensee: OTHER.publicKey() });
  assert.equal(wrongLicensee.ok, false);

  // A token from creator A never verifies as a license from creator B.
  const a = issueLicense({ asset: CREATOR_A.asset, issuer: Keypair.random(), licensee: PAYER.publicKey(), price: "$0.02", network: "stellar:testnet" });
  const b = issueLicense({ asset: CREATOR_B.asset, issuer: Keypair.random(), licensee: PAYER.publicKey(), price: "$0.03", network: "stellar:testnet" });
  assert.equal(verifyLicense(a, { issuerPublicKey: b.issuer }).ok, false);
  assert.equal(verifyLicense(b, { issuerPublicKey: a.issuer }).ok, false);
});

test("parseLicenseToken rejects malformed tokens", () => {
  assert.throws(() => parseLicenseToken(null), /shape/);
  assert.throws(() => parseLicenseToken({ version: 2 }), /shape/);
});

test("the payer is read from the payment header, and nothing else is", async () => {
  assert.equal(payerFromPaymentHeader(await paymentHeader(PAYER)), PAYER.publicKey());
  assert.equal(payerFromPaymentHeader(undefined), undefined);
  assert.equal(payerFromPaymentHeader("not-base64-json"), undefined);
  assert.equal(payerFromPaymentHeader(base64Json({ payload: {} })), undefined);
  assert.equal(payerFromPaymentHeader(base64Json({ payload: { transaction: "AAAA" } })), undefined);
});

test("a verified payment produces a license bound to the payer", async () => {
  const creator = Keypair.random();
  const config = {
    asset: CREATOR_A.asset,
    signer: creator,
    price: CREATOR_A.price,
    network: "stellar:testnet" as const,
    now: () => new Date("2026-12-22T12:00:00.000Z"),
  };
  const token = issueLicenseForRequest(config, await paymentHeader(PAYER));
  assert.ok(token);
  assert.equal(token.licensee, PAYER.publicKey());
  assert.equal(token.issuer, creator.publicKey());
  assert.deepEqual(
    verifyLicense(token, {
      issuerPublicKey: creator.publicKey(),
      assetId: CREATOR_A.asset.id,
      licensee: PAYER.publicKey(),
    }),
    { ok: true, reasons: [] },
  );
  assert.equal(issueLicenseForRequest(config, undefined), undefined);
});

test("an unpaid request gets 402 with the creator's own address and no token", async (t) => {
  const real = global.fetch;
  global.fetch = mockFacilitator(real);
  t.after(() => {
    global.fetch = real;
  });

  const creators = [CREATOR_A, CREATOR_B];
  for (const listing of creators) {
    const signer = Keypair.random();
    const app = createCreatorApp({
      name: listing.name,
      signer,
      asset: listing.asset,
      price: listing.price,
      facilitatorApiKey: "test-key",
      facilitatorUrl: MOCK_FACILITATOR,
    });
    const { base, close } = await listen(app);
    t.after(close);

    const res = await fetch(`${base}${licensePath(listing.asset.id)}`);
    assert.equal(res.status, 402);
    const header = res.headers.get("payment-required");
    assert.ok(header, "expected a PAYMENT-REQUIRED header");
    const decoded = JSON.parse(Buffer.from(header, "base64").toString("utf8")) as {
      accepts: Array<Record<string, unknown>>;
    };
    const accepted = decoded.accepts[0]!;
    assert.equal(accepted.network, "stellar:testnet");
    assert.equal(accepted.payTo, signer.publicKey());
    // $0.02 and $0.03 in 7-decimal USDC units: each creator sets its own price.
    assert.equal(accepted.amount, listing.price === "$0.02" ? "200000" : "300000");

    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    assert.equal(body.token, undefined);
    assert.equal(body.ok, undefined);

    const catalog = await fetch(`${base}/catalog`);
    assert.equal(catalog.status, 200);
    const info = (await catalog.json()) as { payTo: string; license: { price: string } };
    assert.equal(info.payTo, signer.publicKey());
    assert.equal(info.license.price, listing.price);
  }
});

test("the two creators are paid at two different addresses", async (t) => {
  const real = global.fetch;
  global.fetch = mockFacilitator(real);
  t.after(() => {
    global.fetch = real;
  });
  const addresses = new Set<string>();
  for (const listing of [CREATOR_A, CREATOR_B]) {
    const signer = Keypair.random();
    const app = createCreatorApp({
      name: listing.name,
      signer,
      asset: listing.asset,
      price: listing.price,
      facilitatorApiKey: "test-key",
      facilitatorUrl: MOCK_FACILITATOR,
    });
    const { base, close } = await listen(app);
    t.after(close);
    const challenge = await readChallenge(`${base}${licensePath(listing.asset.id)}`);
    addresses.add(challenge.payTo);
  }
  assert.equal(addresses.size, 2);
});

test("the client refuses to pay an account that is not the creator", async (t) => {
  const impostor = Keypair.random();
  const app = express();
  app.get("/paid", (_req, res) => {
    res.setHeader("PAYMENT-REQUIRED", base64Json({
      x402Version: 2,
      accepts: [{ scheme: "exact", network: "stellar:testnet", payTo: impostor.publicKey(), amount: "200000", asset: "C" }],
    }));
    res.status(402).json({ error: "payment required" });
  });
  const { base, close } = await listen(app);
  t.after(close);

  await assert.rejects(
    licenseAsset({
      url: `${base}/paid`,
      assetId: CREATOR_A.asset.id,
      creatorPublicKey: Keypair.random().publicKey(),
      licensee: PAYER.publicKey(),
      paidFetch: async () => json({ ok: true }),
    }),
    /Refusing to pay an account that is not the creator/,
  );
});

test("the pre-sign policy allows the creator and denies any other recipient", async () => {
  const creator = Keypair.random().publicKey();
  const policy = payOnly(creator);
  // Only the fields the policy reads: the SDK decodes `to` from the bytes to be signed.
  const context = (to: string) =>
    ({ authorization: { to }, contextHash: "abc" }) as unknown as Parameters<typeof policy.evaluate>[0];
  const opts = { signal: new AbortController().signal };

  assert.deepEqual(await policy.evaluate(context(creator), opts), { decision: "ALLOW", contextHash: "abc" });

  const denied = await policy.evaluate(context(OTHER.publicKey()), opts);
  assert.equal(denied.decision, "DENY");
  assert.equal(denied.code, "PAYTO_NOT_ALLOWED");
  assert.match(denied.reason ?? "", /not the creator/);
});

test("the client accepts a token signed by the creator it paid, and reads the settlement", async (t) => {
  const creator = Keypair.random();
  const app = express();
  app.get("/paid", (_req, res) => {
    res.setHeader("PAYMENT-REQUIRED", base64Json({
      x402Version: 2,
      accepts: [{ scheme: "exact", network: "stellar:testnet", payTo: creator.publicKey(), amount: "200000", asset: "C" }],
    }));
    res.status(402).json({ error: "payment required" });
  });
  const { base, close } = await listen(app);
  t.after(close);

  const token = issueLicense({
    asset: CREATOR_A.asset,
    issuer: creator,
    licensee: PAYER.publicKey(),
    price: CREATOR_A.price,
    network: "stellar:testnet",
  });
  const settlement = base64Json({ success: true, transaction: "a".repeat(64) });

  const run = await licenseAsset({
    url: `${base}/paid`,
    assetId: CREATOR_A.asset.id,
    creatorPublicKey: creator.publicKey(),
    licensee: PAYER.publicKey(),
    paidFetch: async () => json({ ok: true, token }, 200, { "PAYMENT-RESPONSE": settlement }),
  });

  assert.deepEqual(run.check, { ok: true, reasons: [] });
  assert.equal(run.challenge.payTo, creator.publicKey());
  assert.equal(run.settlementTx, "a".repeat(64));
  assert.equal(run.explorerUrl, `https://stellar.expert/explorer/testnet/tx/${"a".repeat(64)}`);
  assert.equal(run.digest, licenseDigest(token));
});

test("a token licensed to someone else is reported, not silently accepted", async (t) => {
  const creator = Keypair.random();
  const app = express();
  app.get("/paid", (_req, res) => {
    res.setHeader("PAYMENT-REQUIRED", base64Json({
      x402Version: 2,
      accepts: [{ scheme: "exact", network: "stellar:testnet", payTo: creator.publicKey(), amount: "200000", asset: "C" }],
    }));
    res.status(402).json({ error: "payment required" });
  });
  const { base, close } = await listen(app);
  t.after(close);

  const token = issueLicense({
    asset: CREATOR_A.asset,
    issuer: creator,
    licensee: OTHER.publicKey(),
    price: CREATOR_A.price,
    network: "stellar:testnet",
  });
  const run = await licenseAsset({
    url: `${base}/paid`,
    assetId: CREATOR_A.asset.id,
    creatorPublicKey: creator.publicKey(),
    licensee: PAYER.publicKey(),
    paidFetch: async () => json({ ok: true, token }),
  });
  assert.equal(run.check.ok, false);
  assert.match(run.check.reasons.join(" "), /licensed to/);
  assert.equal(run.settlementTx, undefined);
});

test("readSettlementTx tolerates missing or broken headers", () => {
  assert.equal(readSettlementTx(json({})), undefined);
  assert.equal(readSettlementTx(json({}, 200, { "PAYMENT-RESPONSE": "not-base64-json" })), undefined);
  assert.equal(
    readSettlementTx(json({}, 200, { "PAYMENT-RESPONSE": base64Json({ settleResponse: { txHash: "abc" } }) })),
    "abc",
  );
});

test("a creator app cannot mount without a facilitator key or URL", () => {
  assert.throws(
    () =>
      createCreatorApp({
        name: "no-key",
        signer: Keypair.random(),
        asset: CREATOR_A.asset,
        price: CREATOR_A.price,
        facilitatorApiKey: "",
      }),
    /facilitatorApiKey/,
  );
});
