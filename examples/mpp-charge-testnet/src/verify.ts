import { USDC_ISSUER, usdcBalance } from "./accounts.js";
import { explorerTx } from "./pay.js";

const HORIZON = process.env.HORIZON_URL ?? "https://horizon-testnet.stellar.org";

type HorizonTx = { hash: string; successful: boolean; ledger: number; created_at: string };

type HorizonEffect = {
  type: string;
  account?: string;
  asset_code?: string;
  asset_issuer?: string;
  amount?: string;
};

async function getJson<T>(path: string): Promise<T> {
  const response = await fetch(`${HORIZON}${path}`, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`Horizon ${path} -> HTTP ${response.status}`);
  return (await response.json()) as T;
}

/**
 * Reads the settlement back from Horizon rather than from the server or the
 * receipt. A SAC transfer is a Soroban invocation, so Horizon reports it as
 * effects, not as a classic `payment` operation.
 */
export async function printEvidence(options: {
  recipient: string;
  payer: string;
  txHash?: string;
}): Promise<boolean> {
  let credited = false;

  if (options.txHash) {
    const tx = await getJson<HorizonTx>(`/transactions/${options.txHash}`);
    console.log(`tx ${tx.hash}`);
    console.log(`  successful ${tx.successful} | ledger ${tx.ledger} | ${tx.created_at}`);
    console.log(`  ${explorerTx(tx.hash)}`);

    const effects = await getJson<{ _embedded: { records: HorizonEffect[] } }>(
      `/transactions/${tx.hash}/effects?limit=50`,
    );
    for (const effect of effects._embedded.records) {
      if (effect.asset_code !== "USDC" || effect.asset_issuer !== USDC_ISSUER) continue;
      if (effect.type === "account_debited") {
        console.log(`  ${effect.amount} USDC debited from ${effect.account}`);
      }
      if (effect.type === "account_credited") {
        console.log(`  ${effect.amount} USDC credited to ${effect.account}`);
        if (effect.account === options.recipient) credited = true;
      }
    }
  }

  console.log(`recipient ${options.recipient}`);
  console.log(`  USDC balance now: ${await usdcBalance(options.recipient)}`);
  console.log(`payer ${options.payer}`);
  console.log(`  USDC balance now: ${await usdcBalance(options.payer)}`);
  return credited;
}
