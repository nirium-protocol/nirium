import { NextResponse } from "next/server";

import { paid } from "../../lib/x402";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Put your own data here. It runs only after the payment is checked.
async function report() {
  return NextResponse.json({ report: "your data" });
}

export const GET = paid(report, "A sample report");
