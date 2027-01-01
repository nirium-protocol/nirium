import type { ReactNode } from "react";

export const metadata = {
  title: "A paid route in Next.js",
  description: "Charge USDC on Stellar for a Next.js Route Handler with x402",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
