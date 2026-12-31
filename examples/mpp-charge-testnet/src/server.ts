import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { USDC_SAC_TESTNET } from "@stellar/mpp";
import { Mppx, stellar, Store } from "@stellar/mpp/charge/server";

export const SIGNALS_PATH = "/signals/trading";

export type ChargeServerOptions = {
  /** Public key that receives the USDC. The upstream Charge method pays this account. */
  recipient: string;
  /** Signs the 402 challenges. Any long random string; it never moves funds. */
  secretKey: string;
  /** Human-readable price per request. */
  amount?: string;
  rpcUrl?: string;
  port?: number;
};

/**
 * The upstream `@stellar/mpp` Charge server. This file deliberately contains no
 * Nirium code: the point of the example is to pay a server that Nirium did not write.
 */
export function chargeHandler(options: ChargeServerOptions): (request: Request) => Promise<Response> {
  const mppx = Mppx.create({
    secretKey: options.secretKey,
    methods: [
      stellar.charge({
        recipient: options.recipient,
        currency: USDC_SAC_TESTNET,
        network: "stellar:testnet",
        store: Store.memory(),
        ...(options.rpcUrl ? { rpcUrl: options.rpcUrl } : {}),
      }),
    ],
  });

  return async (request: Request): Promise<Response> => {
    const { pathname } = new URL(request.url);
    if (pathname === "/health") return Response.json({ ok: true });
    if (pathname !== SIGNALS_PATH) return new Response("not found", { status: 404 });

    const result = await mppx.charge({
      amount: options.amount ?? "0.01",
      currency: USDC_SAC_TESTNET,
      recipient: options.recipient,
      description: "Latest XLM/USDC trading signal",
    })(request);

    if (result.status === 402) return result.challenge;

    return result.withReceipt(Response.json({
      symbol: "XLM/USDC",
      signal: "buy",
      confidence: 0.71,
      paidWith: "mpp-charge",
    }));
  };
}

/** Node's http server fronting the Fetch-style handler above. */
export function listen(options: ChargeServerOptions): Promise<{ close: () => Promise<void>; port: number }> {
  const handler = chargeHandler(options);

  const toRequest = (req: IncomingMessage): Request => {
    const host = req.headers.host ?? `127.0.0.1:${options.port ?? 3412}`;
    const url = new URL(req.url ?? "/", `http://${host}`);
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) {
      if (Array.isArray(value)) value.forEach((v) => headers.append(name, v));
      else if (value !== undefined) headers.set(name, value);
    }
    return new Request(url, { method: req.method, headers });
  };

  const writeResponse = async (out: ServerResponse, response: Response): Promise<void> => {
    out.statusCode = response.status;
    for (const [name, value] of response.headers) {
      if (name.toLowerCase() === "set-cookie") continue;
      out.setHeader(name, value);
    }
    const cookies = response.headers.getSetCookie?.() ?? [];
    if (cookies.length > 0) out.setHeader("set-cookie", cookies);
    const body = Buffer.from(await response.arrayBuffer());
    if (body.length > 0) out.setHeader("content-length", String(body.length));
    out.end(body);
  };

  const server = createServer((req, res) => {
    void (async () => {
      try {
        await writeResponse(res, await handler(toRequest(req)));
      } catch (error) {
        const message = error instanceof Error ? error.stack ?? error.message : String(error);
        console.error(`[server] ${message}`);
        if (!res.headersSent) res.statusCode = 500;
        res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
      }
    })();
  });

  const port = options.port ?? 3412;
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      console.log(`@stellar/mpp Charge server on http://127.0.0.1:${port}${SIGNALS_PATH}`);
      console.log(`  recipient ${options.recipient}`);
      console.log(`  price     ${options.amount ?? "0.01"} USDC (${USDC_SAC_TESTNET})`);
      resolve({
        port,
        close: () => new Promise<void>((done) => server.close(() => done())),
      });
    });
  });
}
