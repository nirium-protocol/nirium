export default function Home() {
  return (
    <main style={{ maxWidth: 640 }}>
      <h1>A paid API on Vercel</h1>
      <p>
        <code>GET /api/ascii</code> costs 0.01 USDC on Stellar. Without a payment it answers <code>402</code> with
        the price and the account to pay.
      </p>
      <pre style={{ background: "#eee", padding: "1rem", overflowX: "auto" }}>
        curl -i https://your-domain.vercel.app/api/ascii?style=owl
      </pre>
    </main>
  );
}
