// A direct payment from a backend, no x402: the ML-DSA account authorizes a
// USDC transfer, and your own G account is the transaction source and pays the
// network fee (Ed25519). With --receipt the same process anchors the receipt.
//
//   PQ_ACCOUNT_CONTRACT=C... ML_DSA_SEED=<64 hex> AGENT_SECRET=S... \
//     npm run direct -- <to G... or C...> <amount, smallest unit> [testnet|mainnet] [--receipt] [--purpose "..."]
//
// MAX_AMOUNT caps it (default 1000000 = 0.1 USDC). Mainnet needs CONFIRM_MAINNET=1.
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { contract, Keypair, nativeToScVal, rpc } from '@stellar/stellar-sdk';
import { checkTransaction } from './check-tx.js';
import { keyId, mlDsaAuthorizer } from './ml-dsa-auth.js';
import { isNetwork, NETWORKS, usdcContract } from './networks.js';
import { paymentRecord, type Limits } from './receipt-record.js';
import { anchorReceipt, receiptSignerFromEnv } from './receipt.js';

const args = process.argv.slice(2);
const flag = (name: string) => {
    const i = args.indexOf(name);
    return i >= 0 ? args.splice(i, name === '--purpose' ? 2 : 1).slice(1)[0] ?? '' : undefined;
};
const purpose = flag('--purpose');
const wantReceipt = flag('--receipt') !== undefined;
const [to, amount, netArg = 'testnet'] = args;
const account = process.env.PQ_ACCOUNT_CONTRACT ?? '';
const seedHex = process.env.ML_DSA_SEED ?? '';
const backendSecret = process.env.AGENT_SECRET ?? '';
if (!to || !/^\d+$/.test(amount ?? '') || !isNetwork(netArg) || !account.startsWith('C')
    || !/^[0-9a-f]{64}$/i.test(seedHex) || !backendSecret.startsWith('S')) {
    console.error('usage: PQ_ACCOUNT_CONTRACT=C... ML_DSA_SEED=<64 hex> AGENT_SECRET=S... npm run direct -- <to> <amount> [testnet|mainnet] [--receipt] [--purpose "..."]');
    process.exit(2);
}
const net = netArg;
if (net === 'mainnet' && process.env.CONFIRM_MAINNET !== '1') {
    console.error('mainnet moves real funds: set CONFIRM_MAINNET=1 to go ahead');
    process.exit(2);
}
const limits: Limits = { maxAmount: process.env.MAX_AMOUNT ?? '1000000', allowedAssets: [usdcContract(net)] };
if (BigInt(amount) > BigInt(limits.maxAmount)) {
    console.error(`refused: ${amount} is above the limit of ${limits.maxAmount}`);
    process.exit(3);
}
const signer = wantReceipt ? receiptSignerFromEnv() : null;
if (wantReceipt && !signer) {
    console.error('--receipt needs RECEIPT_PQ_SEED=<64 hex> (AGENT_SECRET signs the receipt too)');
    process.exit(2);
}

const cfg = NETWORKS[net];
const backend = Keypair.fromSecret(backendSecret);
const owner = ml_dsa65.keygen(Buffer.from(seedHex, 'hex'));
const asset = usdcContract(net);

const tx = await contract.AssembledTransaction.build({
    contractId: asset,
    method: 'transfer',
    args: [
        nativeToScVal(account, { type: 'address' }),
        nativeToScVal(to, { type: 'address' }),
        nativeToScVal(amount, { type: 'i128' }),
    ],
    networkPassphrase: cfg.passphrase,
    rpcUrl: cfg.rpcUrl,
    publicKey: backend.publicKey(),
    signTransaction: contract.basicNodeSigner(backend, cfg.passphrase).signTransaction,
    parseResultXdr: (r) => r,
});
const signers = tx.needsNonInvokerSigningBy();
if (signers.length !== 1 || signers[0] !== account) {
    throw new Error(`expected one authorization, by ${account}; simulation asked for [${signers.join(', ')}]`);
}
const latest = (await new rpc.Server(cfg.rpcUrl).getLatestLedger()).sequence;
await tx.signAuthEntries({ address: account, expiration: latest + 60, authorizeEntry: mlDsaAuthorizer(account, owner.secretKey) });
await tx.simulate();
if (tx.simulation && rpc.Api.isSimulationError(tx.simulation)) {
    throw new Error(`the account rejected the signature in simulation: ${tx.simulation.error}`);
}
const sent = await tx.signAndSend();
const hash = sent.sendTransactionResponse?.hash;
if (!hash) throw new Error('no transaction hash');
console.log('sent', hash);

const result = await checkTransaction(hash, net);
console.log(JSON.stringify(result, null, 2));
const ok = result.authorizations.some((a) => a.account === account && a.verifies);
const transfer = result.transfers.find((t) => t.from === account && t.to === to && t.amount === amount);
if (!ok || !transfer) process.exit(1);

if (signer) {
    const record = paymentRecord({
        net, mode: 'direct', madeIn: 'direct.ts', purpose: purpose || `direct USDC transfer to ${to}`,
        tx: hash, payer: { address: account, ownerKeyId: keyId(owner.publicKey) },
        to, asset, amount, limits,
    });
    const anchored = await anchorReceipt(record, signer, net, { txHash: hash });
    console.log('receipt', anchored.cid, `(verify: npm run verify-receipt -- ${anchored.cid})`);
}
