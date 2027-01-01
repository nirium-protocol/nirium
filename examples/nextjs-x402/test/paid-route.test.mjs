// Runs the real x402 wrapper against a local facilitator. No keys and no network needed.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { registerHooks } from "node:module";
import test, { after, before, beforeEach } from "node:test";

// Next.js finds "next/server" when it bundles the app. Plain Node needs the file name.
registerHooks({
  resolve: (name, context, next) => next(name === "next/server" ? "next/server.js" : name, context),
});

const PAY_TO = "GAPHWZW7F4QJLXJF2MGZPICXOKFUTKMLCIO6S73Z76BHXZ2Y2FEHLZKK";
const PAYER = "GD4YY3TMX3Z57XIQQGIOLJTR7KDXVBEJYAIIF3RQSKL3XIHDVTBASGO4";
const calls = { verify: 0, settle: 0, handler: 0 };
let accepted = true;
let facilitator, paid, NextRequest, NextResponse;

before(async () => {
  facilitator = createServer((req, res) => {
    const reply = (body) => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(body));
    };
    req.resume();
    if (req.url === "/supported") {
      return reply({
        kinds: [{ x402Version: 2, scheme: "exact", network: "stellar:testnet", extra: { areFeesSponsored: true } }],
        extensions: [],
        signers: {},
      });
    }
    if (req.url === "/verify") {
      calls.verify++;
      return reply(accepted ? { isValid: true, payer: PAYER } : { isValid: false, invalidReason: "invalid_payload" });
    }
    calls.settle++;
    return reply({ success: true, transaction: "a".repeat(64), network: "stellar:testnet", payer: PAYER });
  });
  await new Promise((resolve) => facilitator.listen(0, "127.0.0.1", resolve));

  process.env.PAY_TO = PAY_TO;
  process.env.X402_FACILITATOR_URL = `http://127.0.0.1:${facilitator.address().port}`;
  ({ NextRequest, NextResponse } = await import("next/server"));
  ({ paid } = await import("../app/lib/x402.ts"));
});

after(() => facilitator.close());
beforeEach(() => {
  Object.assign(calls, { verify: 0, settle: 0, handler: 0 });
  accepted = true;
});

const URL = "http://localhost:3000/api/report";
const route = (status = 200) =>
  paid(async () => {
    calls.handler++;
    return NextResponse.json({ report: "your data" }, { status });
  }, "A sample report");

async function price(get) {
  const response = await get(new NextRequest(URL));
  return { response, terms: JSON.parse(Buffer.from(response.headers.get("payment-required"), "base64").toString()) };
}

async function pay(get) {
  const { terms } = await price(get);
  const payment = { x402Version: 2, resource: terms.resource, accepted: terms.accepts[0], payload: { transaction: "AAAA" } };
  const header = Buffer.from(JSON.stringify(payment)).toString("base64");
  return get(new NextRequest(URL, { headers: { "payment-signature": header } }));
}

test("without a payment it answers 402 with the price and the account to pay", async () => {
  const { response, terms } = await price(route());
  assert.equal(response.status, 402);
  assert.equal(terms.accepts[0].payTo, PAY_TO);
  assert.equal(terms.accepts[0].amount, "200000"); // 0.02 USDC, 7 decimals
  assert.equal(terms.accepts[0].network, "stellar:testnet");
  assert.equal(calls.handler, 0);
});

test("a good payment gets the data and settles once", async () => {
  const response = await pay(route());
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { report: "your data" });
  assert.ok(response.headers.get("payment-response"));
  assert.deepEqual(calls, { verify: 1, settle: 1, handler: 1 });
});

test("a refused payment never reaches the handler", async () => {
  accepted = false;
  const response = await pay(route());
  assert.equal(response.status, 402);
  assert.deepEqual(calls, { verify: 1, settle: 0, handler: 0 });
});

test("if the handler fails, nobody is charged", async () => {
  const response = await pay(route(500));
  assert.equal(response.status, 500);
  assert.deepEqual(calls, { verify: 1, settle: 0, handler: 1 });
});

test("a missing setting is named in the answer", async () => {
  process.env.PAY_TO = "";
  const response = await route()(new NextRequest(URL));
  process.env.PAY_TO = PAY_TO;
  assert.equal(response.status, 500);
  assert.match((await response.json()).error, /PAY_TO/);
});
