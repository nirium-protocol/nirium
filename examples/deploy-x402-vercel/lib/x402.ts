import { HTTPFacilitatorClient, x402ResourceServer } from "@x402/core/server";
import { withX402 } from "@x402/next";
import { ExactStellarScheme } from "@x402/stellar/exact/server";
import { NextResponse } from "next/server";
import { createUpstashX402GuardStore, type X402GuardStore } from "nirium";

import { guarded, type Handler } from "./guard.ts";
import { createMemoryStore } from "./memory-store.ts";

const FACILITATORS = {
  "stellar:testnet": "https://channels.openzeppelin.com/x402/testnet",
  "stellar:pubnet": "https://channels.openzeppelin.com/x402",
};

let store: X402GuardStore | undefined;

/** One store for all paid routes: Upstash if it is set, this process's memory if not. */
function sharedStore(): X402GuardStore {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (url && !token) throw new Error("UPSTASH_REDIS_REST_TOKEN is missing");
  store ??= url && token ? createUpstashX402GuardStore({ url, token }) : createMemoryStore();
  return store;
}

function charge(handler: Handler, price: string, description: string): Handler {
  const network = (process.env.X402_NETWORK || "stellar:testnet") as keyof typeof FACILITATORS;
  const payTo = process.env.PAY_TO ?? "";
  const apiKey = process.env.X402_FACILITATOR_API_KEY;
  const url = process.env.X402_FACILITATOR_URL || FACILITATORS[network];

  if (!url) throw new Error("X402_NETWORK must be stellar:testnet or stellar:pubnet");
  if (!/^G[A-Z2-7]{55}$/.test(payTo)) throw new Error("PAY_TO must be a Stellar public key (G...)");
  if (!apiKey && !process.env.X402_FACILITATOR_URL) {
    throw new Error("X402_FACILITATOR_API_KEY is missing. See .env.example");
  }

  const auth: Record<string, string> = apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
  const facilitator = new HTTPFacilitatorClient({
    url,
    createAuthHeaders: async () => ({ verify: auth, settle: auth, supported: auth }),
  });
  const server = new x402ResourceServer(facilitator).register(network, new ExactStellarScheme());

  return withX402(handler, { accepts: { scheme: "exact", price, network, payTo }, description }, server);
}

/**
 * Charges USDC on Stellar for a Route Handler. The payment is checked before the
 * handler runs, and settles only if the handler answers without an error.
 */
export function paid(handler: Handler, price: string, description: string): Handler {
  let charged: Handler | undefined;

  return async (request) => {
    // Built on the first request, so `next build` needs no settings.
    try {
      charged ??= guarded(charge(handler, price, description), sharedStore());
    } catch (error) {
      return NextResponse.json({ error: (error as Error).message }, { status: 500 });
    }
    return charged(request);
  };
}
