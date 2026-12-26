import { pathToFileURL } from 'node:url';

import dotenv from 'dotenv';
import express, { type Express } from 'express';
import { x402Serve } from 'nirium';

export const ROUTE = '/v1/answer';
export const PRICE = '$0.01';

// Canned on purpose: the example is about charging per call, not about the model.
const ANSWERS: Record<string, string> = {
  'What is x402?': 'A way to pay for an HTTP request: the server answers 402 with a price, the client pays and retries.',
  'What is a trustline?': 'The entry that lets a Stellar account hold an asset such as USDC.',
  'What is a base unit?': 'The smallest amount of an asset. USDC on Stellar has 7 decimals, so 0.01 USDC is 100000.',
};

export function cannedAnswer(question: string): string {
  return ANSWERS[question] ?? 'This is a canned reply. Put your model here.';
}

export interface SellerConfig {
  /** Stellar account (G...) that receives the payments. */
  payTo: string;
  facilitatorApiKey: string;
  facilitatorUrl?: string;
}

export function createSeller(config: SellerConfig): Express {
  const app = express();

  app.use(
    x402Serve({
      ...config,
      network: 'stellar:testnet',
      appName: 'Nirium pay-per-call example',
      routes: { [`GET ${ROUTE}`]: { price: PRICE, description: 'One answer to one question' } },
    }),
  );

  // Reached only with a payment that was verified. The answer is sent after it settles.
  app.get(ROUTE, (req, res) => {
    const question = typeof req.query.q === 'string' ? req.query.q : '';
    console.log(`answering a paid call: ${JSON.stringify(question.slice(0, 200))}`);
    res.json({ question, answer: cannedAnswer(question) });
  });

  return app;
}

function main(): void {
  dotenv.config({ quiet: true });
  const { SELLER_PUBLIC_KEY, FACILITATOR_API_KEY, FACILITATOR_URL } = process.env;
  if (!SELLER_PUBLIC_KEY || !FACILITATOR_API_KEY) {
    console.error('Set SELLER_PUBLIC_KEY and FACILITATOR_API_KEY in .env, or run `npm run setup`.');
    process.exit(1);
  }
  const port = Number(process.env.PORT ?? 3402);
  const app = createSeller({
    payTo: SELLER_PUBLIC_KEY,
    facilitatorApiKey: FACILITATOR_API_KEY,
    ...(FACILITATOR_URL ? { facilitatorUrl: FACILITATOR_URL } : {}),
  });
  app.listen(port, '127.0.0.1', (error) => {
    if (error) throw error;
    console.log(`seller on http://127.0.0.1:${port}${ROUTE}  ${PRICE} per call  payTo ${SELLER_PUBLIC_KEY}`);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
