import { explorerTx } from "./client.js";
import { horizon, TESTNET_USDC, usdcBalance } from "./setup.js";

export interface IncomingPayment {
  from: string;
  to: string;
  amount: string;
  txHash: string;
  createdAt: string;
}

type EffectRecord = Record<string, unknown> & { _links?: { operation?: { href?: string } } };

function isUsdc(effect: EffectRecord): boolean {
  return effect.asset_code === TESTNET_USDC.code && effect.asset_issuer === TESTNET_USDC.issuer;
}

/**
 * The payer of a Soroban SAC transfer is not a `payment` record: the transfer
 * shows up as a credit effect on the creator and a debit effect on the payer in
 * the same transaction. Read both so the payer is the chain's answer, not ours.
 */
async function payerOf(txHash: string, amount: string): Promise<string> {
  const page = await horizon().effects().forTransaction(txHash).limit(50).call();
  const debit = page.records
    .map((record) => record as unknown as EffectRecord)
    .find((record) => record.type === "account_debited" && isUsdc(record) && record.amount === amount);
  return debit ? String(debit.account) : "unknown";
}

/** Effects do not carry the transaction hash, so follow the operation link. */
async function transactionOf(effect: EffectRecord): Promise<string | undefined> {
  const href = effect._links?.operation?.href;
  const operationId = href?.split("/").pop();
  if (!operationId) return undefined;
  const operation = (await horizon().operations().operation(operationId).call()) as unknown as Record<string, unknown>;
  return typeof operation.transaction_hash === "string" ? operation.transaction_hash : undefined;
}

/** USDC credits Horizon reports for one creator, newest first. */
export async function incomingUsdcPayments(publicKey: string, limit = 5): Promise<IncomingPayment[]> {
  const page = await horizon()
    .effects()
    .forAccount(publicKey)
    .order("desc")
    .limit(limit * 10)
    .call();
  const credits = page.records
    .map((record) => record as unknown as EffectRecord)
    .filter((record) => record.type === "account_credited" && isUsdc(record) && record.account === publicKey)
    .slice(0, limit);

  const payments: IncomingPayment[] = [];
  for (const credit of credits) {
    const amount = String(credit.amount);
    const txHash = await transactionOf(credit);
    if (!txHash) continue;
    payments.push({
      from: await payerOf(txHash, amount),
      to: publicKey,
      amount,
      txHash,
      createdAt: String(credit.created_at),
    });
  }
  return payments;
}

export interface CreatorEvidence {
  publicKey: string;
  balance: string;
  payments: IncomingPayment[];
}

export async function creatorEvidence(publicKey: string): Promise<CreatorEvidence> {
  return {
    publicKey,
    balance: await usdcBalance(publicKey),
    payments: await incomingUsdcPayments(publicKey),
  };
}

export function formatPayment(payment: IncomingPayment): string {
  return `  ${payment.amount} USDC from ${payment.from} at ${payment.createdAt}\n  ${explorerTx(payment.txHash)}`;
}
