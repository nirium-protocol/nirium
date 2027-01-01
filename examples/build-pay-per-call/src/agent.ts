import { pathToFileURL } from 'node:url';

import dotenv from 'dotenv';
import { Agent, X402PolicyError, type X402PolicyOutcome } from 'nirium';

import { DailyBudgetPolicy } from './policy/daily-budget-policy.ts';

/** 0.03 USDC a day in base units (7 decimals): three calls at $0.01. */
export const DEFAULT_DAILY_CAP = 300_000n;

export const QUESTIONS = [
  'What is x402?',
  'What is a trustline?',
  'What is a base unit?',
  'What is a facilitator?',
  'What is a ledger?',
];

export type PayFn = (url: string) => Promise<Response>;

export type CallResult =
  | { status: 'paid'; question: string; answer: string; tx: string }
  | { status: 'denied'; question: string; reason: string };

/** Transaction hash from the x402 `PAYMENT-RESPONSE` header (base64 JSON). */
export function settlementTx(response: Response): string | undefined {
  const header = response.headers.get('PAYMENT-RESPONSE');
  if (!header) return undefined;
  const settled = JSON.parse(Buffer.from(header, 'base64').toString('utf8')) as { transaction?: string };
  return settled.transaction || undefined;
}

/** Asks and pays one question at a time. The first DENY ends the run; any other failure throws. */
export async function askUntilDenied(
  url: string,
  questions: string[],
  pay: PayFn,
  onResult: (result: CallResult) => void = () => {},
): Promise<CallResult[]> {
  const results: CallResult[] = [];
  for (const question of questions) {
    let result: CallResult;
    try {
      const response = await pay(`${url}?q=${encodeURIComponent(question)}`);
      const tx = settlementTx(response);
      if (!response.ok || !tx) throw new Error(`call was not paid: HTTP ${response.status} ${await response.text()}`);
      const { answer } = (await response.json()) as { answer: string };
      result = { status: 'paid', question, answer, tx };
    } catch (error) {
      if (!(error instanceof X402PolicyError) || error.outcome !== 'DENY') throw error;
      result = { status: 'denied', question, reason: error.decision?.reason ?? error.message };
    }
    results.push(result);
    onResult(result);
    if (result.status === 'denied') break;
  }
  return results;
}

async function main(): Promise<void> {
  dotenv.config({ quiet: true });
  const secretKey = process.env.AGENT_SECRET_KEY;
  if (!secretKey) {
    console.error('Set AGENT_SECRET_KEY in .env, or run `npm run setup`.');
    process.exit(1);
  }
  const url = process.env.SELLER_URL ?? `http://127.0.0.1:${process.env.PORT ?? 3402}/v1/answer`;
  const dailyCap = BigInt(process.env.DAILY_CAP ?? DEFAULT_DAILY_CAP);

  // What the SDK reports about every authorization: ALLOWED then SIGNED, or DENY alone.
  const outcomes: X402PolicyOutcome[] = [];
  const budget = new DailyBudgetPolicy({ dailyCap });
  const agent = new Agent({ apiKey: 'unused-x402-only' });
  agent.initX402({
    secretKey,
    network: 'stellar:testnet',
    policy: budget.hook({ onDecision: (record) => outcomes.push(record.outcome) }),
  });

  console.log(`daily budget: ${dailyCap} base units\n`);
  await askUntilDenied(url, QUESTIONS, (u) => agent.x402Fetch(u), (result) => {
    console.log(`Q: ${result.question}`);
    if (result.status === 'paid') console.log(`A: ${result.answer}\nPAID  tx=${result.tx}\n`);
    else console.log(`DENY  ${result.reason}\n`);
  });
  console.log(`policy outcomes: ${outcomes.join(', ')}`);
  console.log(`signatures: ${outcomes.filter((outcome) => outcome === 'SIGNED').length}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
