import { createHash, randomUUID } from "node:crypto";

import { NextResponse, type NextRequest } from "next/server";
import type { X402GuardStore } from "nirium";

export type Handler = (request: NextRequest) => Promise<NextResponse>;

const USED_FOR_MS = 15 * 60_000;

/** Answers 409 to a payment that was already used, and 429 to too many requests from one IP. */
export function guarded(handler: Handler, store: X402GuardStore, limit = { max: 30, windowMs: 60_000 }): Handler {
  return async (request) => {
    // Vercel sets this header itself, so a caller can't fake it there.
    const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
    // If the counter is down, requests go through: the limit must not take the API offline.
    const hits = await store.slidingWindowHit(`x402:ip:${ip}`, limit.windowMs, randomUUID()).catch(() => 0);
    if (hits > limit.max) {
      const headers = { "Retry-After": String(Math.ceil(limit.windowMs / 1000)) };
      return NextResponse.json({ error: "rate_limited" }, { status: 429, headers });
    }

    const payment = request.headers.get("payment-signature") ?? request.headers.get("x-payment");
    if (!payment) return handler(request);

    const digest = createHash("sha256").update(`${request.method} ${request.nextUrl.pathname}\n${payment}`).digest("hex");
    const key = `x402:used:${digest}`;
    let first: boolean;
    try {
      first = await store.claimOnce(key, USED_FOR_MS);
    } catch {
      // If the store is down, nothing is served: the check must not disappear quietly.
      return NextResponse.json({ error: "replay_protection_unavailable" }, { status: 503 });
    }
    if (!first) return NextResponse.json({ error: "payment_replayed" }, { status: 409 });

    let ok = false;
    try {
      const response = await handler(request);
      ok = response.ok;
      return response;
    } finally {
      // Not charged, so the buyer may try again with the same payment.
      if (!ok) await store.release(key).catch(() => {});
    }
  };
}
