import { HTTPFacilitatorClient, x402ResourceServer } from "@x402/core/server";
import { withX402 } from "@x402/next";
import { ExactStellarScheme } from "@x402/stellar/exact/server";
import { NextResponse, type NextRequest } from "next/server";

type Handler = (request: NextRequest) => Promise<NextResponse>;

const FACILITATORS = {
  "stellar:testnet": "https://channels.openzeppelin.com/x402/testnet",
  "stellar:pubnet": "https://channels.openzeppelin.com/x402",
};

function charge(handler: Handler, description: string): Handler {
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

  return withX402(
    handler,
    {
      accepts: { scheme: "exact", price: process.env.X402_PRICE || "$0.02", network, payTo },
      description,
    },
    server,
  );
}

/**
 * Charges USDC on Stellar for a Route Handler. The payment is checked before the
 * handler runs, and settles only if the handler answers without an error.
 */
export function paid(handler: Handler, description: string): Handler {
  let charged: Handler | undefined;

  return async (request) => {
    // Built on the first request, so `next build` needs no settings.
    try {
      charged ??= charge(handler, description);
    } catch (error) {
      return NextResponse.json({ error: (error as Error).message }, { status: 500 });
    }
    return charged(request);
  };
}
