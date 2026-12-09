// Bind your ML-DSA-65 receipt key to your G account, once, before you rely on
// it: a manage_data entry `nirium-pq-v1` = sha-256 of the public key. Verifiers
// count only the account's first registration, and only for receipts anchored
// after it, so a key someone adds later can't be used to forge old receipts.
//
//   AGENT_SECRET=S... RECEIPT_PQ_SEED=<64 hex> npm run register-key -- [testnet|mainnet]
//
// Without RECEIPT_PQ_SEED it makes a new seed and prints it once: keep it.
import { randomBytes } from 'node:crypto';
import { Keypair, rpc, TransactionBuilder, BASE_FEE } from '@stellar/stellar-sdk';
import { pqKeygen, pqKeyId, pqKeyRegistrationOperation } from 'nirium';
import { NETWORKS, isNetwork } from './networks.js';
import { receiptKeyStatus } from './receipt.js';

const [netArg = 'testnet'] = process.argv.slice(2);
const agentSecret = process.env.AGENT_SECRET ?? '';
if (!isNetwork(netArg) || !agentSecret.startsWith('S')) {
    console.error('usage: AGENT_SECRET=S... [RECEIPT_PQ_SEED=<64 hex>] npm run register-key -- [testnet|mainnet]');
    process.exit(2);
}
if (netArg === 'mainnet' && process.env.CONFIRM_MAINNET !== '1') {
    console.error('mainnet: set CONFIRM_MAINNET=1 (the registration costs a network fee and 0.5 XLM of reserve)');
    process.exit(2);
}
let seedHex = process.env.RECEIPT_PQ_SEED ?? '';
if (!/^[0-9a-f]{64}$/i.test(seedHex)) {
    seedHex = randomBytes(32).toString('hex');
    console.error('New receipt key. Keep this seed secret, it is shown only now:');
    console.log(`RECEIPT_PQ_SEED=${seedHex}`);
}
const cfg = NETWORKS[netArg];
const kp = Keypair.fromSecret(agentSecret);
const pq = pqKeygen(Buffer.from(seedHex, 'hex'));

const before = await receiptKeyStatus({ agentSecret, receiptSeedHex: seedHex }, netArg);
if (before.status === 'first') {
    console.log(`already registered: key ${before.keyId} on ${kp.publicKey()} (tx ${before.first?.txHash}, ${before.first?.registeredAt})`);
    process.exit(0);
}
if (before.status === 'not-first') {
    console.error(`${kp.publicKey()} registered another key first (${before.first?.keyId}); verifiers will only count that one`);
    process.exit(1);
}

const server = new rpc.Server(cfg.rpcUrl);
const account = await server.getAccount(kp.publicKey());
const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: cfg.passphrase })
    .addOperation(pqKeyRegistrationOperation(pq.publicKey))
    .setTimeout(60)
    .build();
tx.sign(kp);
const sent = await server.sendTransaction(tx);
if (sent.status !== 'PENDING') throw new Error(`send failed: ${sent.status} ${JSON.stringify(sent.errorResult ?? '')}`);
const done = await server.pollTransaction(sent.hash, { attempts: 20 });
if (done.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new Error(`registration ${sent.hash} ended as ${done.status}`);
console.log(`registered key ${pqKeyId(pq.publicKey)} on ${kp.publicKey()}: ${cfg.explorer}/tx/${sent.hash}`);
