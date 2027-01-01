import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { parseArgs } from 'node:util';
import { Keypair } from '@stellar/stellar-sdk';
import { pqKeygen } from 'nirium';
import { cliVerify } from './audit.js';
import { DEFAULT_TAG, type ReceiptMeta, checkDocument, signAndAnchorDocument } from './records.js';

const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
        doc: { type: 'string', default: 'records/board-minutes.txt' },
        receipt: { type: 'string', default: 'records/board-minutes.receipt.json' },
        tag: { type: 'string', default: DEFAULT_TAG },
    },
});
const [command] = positionals;

if (command === 'anchor') {
    const secret = process.env.STELLAR_SECRET_KEY;
    if (!secret) throw new Error('Set STELLAR_SECRET_KEY to your funded stellar:testnet secret key (S...).');
    const pqSigner = process.env.PQ_SEED ? pqKeygen(Buffer.from(process.env.PQ_SEED, 'hex')) : pqKeygen();
    const meta = await signAndAnchorDocument(readFileSync(values.doc), Keypair.fromSecret(secret), pqSigner, { tag: values.tag });
    mkdirSync(dirname(values.receipt), { recursive: true });
    writeFileSync(values.receipt, `${JSON.stringify(meta, null, 2)}\n`);
    console.log(`Anchored ${values.doc}\nCID: ${meta.cid}\nSHA-256: ${meta.sha256}\nPQ registration tx: ${meta.registrationTxHash}`);
} else if (command === 'check') {
    const receipt = JSON.parse(readFileSync(values.receipt, 'utf8')) as ReceiptMeta;
    const outcome = await checkDocument(readFileSync(values.doc), receipt, cliVerify);
    console.log(`PQ registration status: ${outcome.registration.status}`);
    if (outcome.registration.first) console.log(`First registered PQ key: ${outcome.registration.first.keyId} (tx ${outcome.registration.first.txHash})`);
    if (outcome.ok) console.log(`OK: document, ed25519 signature, ML-DSA-65 signature, and first-key registration verified for ${receipt.cid}.`);
    else {
        for (const err of outcome.errors) console.error(`FAIL: ${err}`);
        process.exitCode = 1;
    }
} else {
    console.error('Usage: anchor|check [--doc <file>] [--receipt <file>] [--tag <wave12-...>]');
    process.exitCode = 2;
}
