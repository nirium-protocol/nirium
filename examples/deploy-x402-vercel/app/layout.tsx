import type { ReactNode } from "react";

export const metadata = {
  title: "A paid API on Vercel",
  description: "Charge USDC on Stellar for an API route with x402",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: "sans-serif", margin: 0, padding: "2rem" }}>{children}</body>
    </html>
  );
}
