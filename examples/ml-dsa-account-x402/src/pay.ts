// Pay an x402 endpoint from an ML-DSA account, then check the settled
// transaction on chain without trusting the server or the facilitator.
//
//   PQ_ACCOUNT_CONTRACT=C... ML_DSA_SEED=<64 hex> npm run pay -- <url> [testnet|mainnet]
//
// Optional: MAX_AMOUNT (smallest unit, default 1000000 = 0.1 USDC), PAY_TO
// (comma-separated payees allowed). Mainnet also needs CONFIRM_MAINNET=1.
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { Asset } from '@stellar/stellar-sdk';
import { wrapFetchWithPayment, x402Client, decodePaymentResponseHeader } from '@x402/fetch';
import { MlDsaAccountExactScheme } from './scheme.js';
import { checkTransaction, NETWORKS, type NetworkName } from './check-tx.js';

const USDC_ISSUER = {
    testnet: 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5',
    mainnet: 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN',
} as const;

const [url, netArg = 'testnet'] = process.argv.slice(2);
const account = process.env.PQ_ACCOUNT_CONTRACT ?? '';
const seedHex = process.env.ML_DSA_SEED ?? '';
if (!url || !(netArg in NETWORKS) || !account.startsWith('C') || !/^[0-9a-f]{64}$/i.test(seedHex)) {
    console.error('usage: PQ_ACCOUNT_CONTRACT=C... ML_DSA_SEED=<64 hex> npm run pay -- <url> [testnet|mainnet]');
    process.exit(2);
}
const net = netArg as NetworkName;
if (net === 'mainnet' && process.env.CONFIRM_MAINNET !== '1') {
    console.error('mainnet moves real funds: set CONFIRM_MAINNET=1 to go ahead');
    process.exit(2);
}
const cfg = NETWORKS[net];
const usdc = new Asset('USDC', USDC_ISSUER[net]).contractId(cfg.passphrase);
const { secretKey } = ml_dsa65.keygen(Buffer.from(seedHex, 'hex'));

const scheme = new MlDsaAccountExactScheme({
    accountContractId: account,
    secretKey,
    rpcUrl: cfg.rpcUrl,
    networkPassphrase: cfg.passphrase,
    maxAmount: BigInt(process.env.MAX_AMOUNT ?? '1000000'),
    allowedAssets: [usdc],
    allowedPayTo: process.env.PAY_TO ? process.env.PAY_TO.split(',') : undefined,
});
// The scheme enforces its own limits above, so @x402/core's USD spend controls are off.
const client = x402Client.fromConfig({ schemes: [{ network: cfg.x402, client: scheme }], spendControls: false });
const pay = wrapFetchWithPayment(fetch, client);

const res = await pay(url);
const body = await res.text();
console.log('HTTP', res.status, body.slice(0, 200).replace(/\s+/g, ' '));
const header = res.headers.get('PAYMENT-RESPONSE') ?? res.headers.get('X-PAYMENT-RESPONSE');
if (!header) {
    console.error('no PAYMENT-RESPONSE header: nothing was settled');
    process.exit(1);
}
const settle = decodePaymentResponseHeader(header);
console.log('settled', JSON.stringify(settle));

// Independent check: read what the facilitator submitted and verify the ML-DSA signature.
let result;
for (let i = 0; i < 20; i++) {
    try {
        result = await checkTransaction(settle.transaction, net);
        break;
    } catch {
        await new Promise((r) => setTimeout(r, 1500));
    }
}
if (!result) {
    console.error(`could not read ${settle.transaction} from ${net}`);
    process.exit(1);
}
console.log(JSON.stringify(result, null, 2));
process.exit(result.authorizations.some((a) => a.account === account && a.verifies) ? 0 : 1);
