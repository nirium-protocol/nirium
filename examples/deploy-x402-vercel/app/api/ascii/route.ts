import { NextResponse, type NextRequest } from "next/server";

import { paid } from "../../../lib/x402.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ART: Record<string, string> = {
  cat: `
 /\\_/\\ 
( o.o )
 > ^ < 
`,
  owl: `
 (\\_/)
 (o.o)
 (">")
`,
  robot: `
  [o_o]
  /|_|\\
  /   \\
`,
  rocket: `
   /\\  
  /  \\ 
 |  || 
 |  || 
 /====\\
  //\\\\ 
`,
};

// Put your own data here. It runs only after the payment is checked.
async function ascii(request: NextRequest) {
  const asked = request.nextUrl.searchParams.get("style") ?? "cat";
  const style = Object.hasOwn(ART, asked) ? asked : "cat";
  return NextResponse.json({ ok: true, style, art: ART[style] });
}

export const GET = paid(ascii, "$0.01", "ASCII art");
