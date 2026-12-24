import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';

import { X402PolicyError, type X402PolicyContext } from 'nirium';

import { askUntilDenied, DEFAULT_DAILY_CAP, QUESTIONS } from '../src/agent.ts';
import { DailyBudgetPolicy } from '../src/policy/daily-budget-policy.ts';
import { cannedAnswer, createSeller, ROUTE } from '../src/seller.ts';

const SELLER = 'GCH3GC4WSTK7WFHZUPRKSN4LZ7BVYXIXGVZQXS4MWXTTHJH3K2FZYPCK';
const PRICE_BASE_UNITS = 100_000n;

const listen = (server: Server) => new Promise<string>((resolve) => {
  server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`));
});

const paid = (answer: string, transaction = 'ab'.repeat(32)) => new Response(JSON.stringify({ answer }), {
  headers: { 'PAYMENT-RESPONSE': Buffer.from(JSON.stringify({ success: true, transaction })).toString('base64') },
});

const context = (nonce: number) => ({
  contextHash: `hash-${nonce}`,
  signer: 'GAGENT',
  authorization: { amount: String(PRICE_BASE_UNITS), nonce: String(nonce) },
}) as unknown as X402PolicyContext;

test('an unpaid call gets 402 with the price, the network and the seller, and no answer', async (t) => {
  const facilitator = createServer((_req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({
      kinds: [{ x402Version: 2, scheme: 'exact', network: 'stellar:testnet', extra: { areFeesSponsored: true } }],
      extensions: [],
      signers: {},
    }));
  });
  const facilitatorUrl = await listen(facilitator);
  const seller = createServer(createSeller({ payTo: SELLER, facilitatorApiKey: 'test', facilitatorUrl }));
  const base = await listen(seller);
  t.after(() => { seller.close(); facilitator.close(); });

  const response = await fetch(`${base}${ROUTE}?q=${encodeURIComponent(QUESTIONS[0]!)}`);
  const body = await response.text();
  assert.equal(response.status, 402);
  assert.ok(!body.includes(cannedAnswer(QUESTIONS[0]!)));

  const required = JSON.parse(Buffer.from(response.headers.get('PAYMENT-REQUIRED')!, 'base64').toString('utf8'));
  assert.equal(required.accepts.length, 1);
  assert.equal(required.accepts[0].network, 'stellar:testnet');
  assert.equal(required.accepts[0].payTo, SELLER);
  assert.equal(required.accepts[0].amount, String(PRICE_BASE_UNITS));
});

test('the default budget allows three calls and denies the fourth', async () => {
  const budget = new DailyBudgetPolicy({ dailyCap: DEFAULT_DAILY_CAP });
  const decisions = [];
  for (let i = 1; i <= 4; i += 1) decisions.push((await budget.evaluate(context(i))).decision);
  assert.deepEqual(decisions, ['ALLOW', 'ALLOW', 'ALLOW', 'DENY']);
});

test('the agent stops at the first DENY and does not ask the rest', async () => {
  const budget = new DailyBudgetPolicy({ dailyCap: DEFAULT_DAILY_CAP });
  let calls = 0;
  const results = await askUntilDenied('http://seller/v1/answer', QUESTIONS, async () => {
    calls += 1;
    const decision = await budget.evaluate(context(calls));
    if (decision.decision !== 'ALLOW') throw new X402PolicyError('DENY', decision.reason ?? '', { decision });
    return paid('ok');
  });
  assert.equal(calls, 4);
  assert.deepEqual(results.map((result) => result.status), ['paid', 'paid', 'paid', 'denied']);
  assert.deepEqual(results[3], {
    status: 'denied',
    question: QUESTIONS[3],
    reason: 'daily cap 300000 exceeded: spent 300000, requested 100000',
  });
});

test('a failure that is not a DENY is thrown, not reported as a budget stop', async () => {
  const run = (pay: () => Promise<Response>) => askUntilDenied('http://seller/v1/answer', QUESTIONS, pay);
  await assert.rejects(run(async () => new Response('settle failed', { status: 402 })), /HTTP 402 settle failed/);
  await assert.rejects(run(async () => new Response('{"answer":"free"}')), /call was not paid: HTTP 200/);
  await assert.rejects(run(async () => { throw new X402PolicyError('TIMEOUT', 'slow'); }), /TIMEOUT/);
});
