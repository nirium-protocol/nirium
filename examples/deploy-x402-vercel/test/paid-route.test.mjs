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
let facilitator, paid, guarded, createMemoryStore, NextRequest, NextResponse;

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
  ({ paid } = await import("../lib/x402.ts"));
  ({ guarded } = await import("../lib/guard.ts"));
  ({ createMemoryStore } = await import("../lib/memory-store.ts"));
});

after(() => facilitator.close());
beforeEach(() => {
  Object.assign(calls, { verify: 0, settle: 0, handler: 0 });
  accepted = true;
});

const URL = "http://localhost:3000/api/ascii";
const route = (status = 200) =>
  paid(async () => {
    calls.handler++;
    return NextResponse.json({ art: "( o.o )" }, { status });
  }, "$0.01", "ASCII art");

async function price(get) {
  const response = await get(new NextRequest(URL));
  return { response, terms: JSON.parse(Buffer.from(response.headers.get("payment-required"), "base64").toString()) };
}

// Each call signs a new payment, unless it is told to send the same one again.
let signed = 0;
async function pay(get, transaction = `AAAA${signed++}`) {
  const { terms } = await price(get);
  const payment = { x402Version: 2, resource: terms.resource, accepted: terms.accepts[0], payload: { transaction } };
  const header = Buffer.from(JSON.stringify(payment)).toString("base64");
  return get(new NextRequest(URL, { headers: { "payment-signature": header } }));
}

test("without a payment it answers 402 with the price and the account to pay", async () => {
  const { response, terms } = await price(route());
  assert.equal(response.status, 402);
  assert.equal(terms.accepts[0].payTo, PAY_TO);
  assert.equal(terms.accepts[0].amount, "100000"); // 0.01 USDC, 7 decimals
  assert.equal(terms.accepts[0].network, "stellar:testnet");
  assert.equal(calls.handler, 0);
});

test("a good payment gets the data and settles once", async () => {
  const response = await pay(route());
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { art: "( o.o )" });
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

test("the same payment can't be used twice", async () => {
  const get = route();
  assert.equal((await pay(get, "same")).status, 200);
  const again = await pay(get, "same");
  assert.equal(again.status, 409);
  assert.deepEqual(await again.json(), { error: "payment_replayed" });
  assert.deepEqual(calls, { verify: 1, settle: 1, handler: 1 });
});

test("two copies of one payment sent together: only one is served", async () => {
  const get = route();
  const answers = await Promise.all([pay(get, "together"), pay(get, "together")]);
  assert.deepEqual(answers.map((response) => response.status).sort(), [200, 409]);
  assert.equal(calls.handler, 1);
});

test("a payment that was not charged can be sent again", async () => {
  assert.equal((await pay(route(500), "retry")).status, 500);
  assert.equal((await pay(route(), "retry")).status, 200);
});

test("too many requests from one IP get 429", async () => {
  const get = guarded(async () => NextResponse.json({}), createMemoryStore(), { max: 2, windowMs: 60_000 });
  const from = (ip) => get(new NextRequest(URL, { headers: { "x-forwarded-for": ip } }));
  assert.equal((await from("192.0.2.1")).status, 200);
  assert.equal((await from("192.0.2.1")).status, 200);
  const third = await from("192.0.2.1");
  assert.equal(third.status, 429);
  assert.equal(third.headers.get("retry-after"), "60");
  assert.equal((await from("192.0.2.2")).status, 200);
});

test("if the store is down, a payment is not taken", async () => {
  const down = async () => {
    throw new Error("down");
  };
  const get = guarded(async () => NextResponse.json({}), { claimOnce: down, release: down, slidingWindowHit: down });
  assert.equal((await get(new NextRequest(URL, { headers: { "payment-signature": "x" } }))).status, 503);
  assert.equal((await get(new NextRequest(URL))).status, 200);
});

test("a missing setting is named in the answer", async () => {
  process.env.PAY_TO = "";
  const response = await route()(new NextRequest(URL));
  process.env.PAY_TO = PAY_TO;
  assert.equal(response.status, 500);
  assert.match((await response.json()).error, /PAY_TO/);
});
