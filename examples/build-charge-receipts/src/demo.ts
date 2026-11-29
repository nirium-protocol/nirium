// Testnet demo with a sample settle request and answer shaped like Fermah Pay's
// `/settle` (docs/api/x402.md). It anchors one receipt and prints how to check
// it. It does not call a live gateway: wire `buildChargeRecord` after your own
// `/settle` call for that.
//
//   SELLER_SECRET=S... npm run demo     (or leave it unset for a throwaway key)
import { randomBytes } from 'node:crypto';
import { Keypair } from '@stellar/stellar-sdk';
import { buildChargeRecord, shouldAnchor, anchorChargeReceipt, sha256Hex } from './receipt.js';
import type { SettleRequest, SettleResponse } from './receipt.js';

const NODE = process.env.NIRIUM_AUDIT_URL ?? 'https://nirium-agent.fly.dev'; // testnet node
const seller = process.env.SELLER_SECRET ? Keypair.fromSecret(process.env.SELLER_SECRET) : Keypair.random();
const commitment = randomBytes(32).toString('hex');

const req: SettleRequest = {
  x402Version: 2,
  paymentPayload: {
    resource: { url: 'https://seller.example/api/answer?q=weather' },
    payload: { payer: Keypair.random().publicKey(), commitment },
  },
  paymentRequirements: {
    scheme: 'batch-settlement',
    network: 'stellar:testnet',
    amount: '50000',
    asset: 'CSAMPLEUSDCASSETFORTHEDEMOONLY',
    payTo: 'CSAMPLELEDGERCONTRACTFORTHEDEMOONLY',
  },
};
const res: SettleResponse = {
  success: true,
  transaction: commitment,
  extensions: { prepaidLedger: { chargeId: 'demo-charge-1', contractChargeId: '1', state: 'admitted' } },
};

if (!shouldAnchor(res)) throw new Error('nothing to anchor');
const record = buildChargeRecord(
  req,
  res,
  { method: 'GET', path: '/api/answer?q=weather', responseSha256: sha256Hex('{"answer":"sunny"}') },
  new Date().toISOString(),
);
const out = await anchorChargeReceipt(record, seller, { baseUrl: NODE, id: 'x402-seller-demo' });
console.log(JSON.stringify({ seller: seller.publicKey(), ...out }, null, 2));
console.log(`\nCheck it: npx nirium-cli verify ${out.cid}`);
