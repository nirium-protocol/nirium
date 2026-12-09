// Make an ML-DSA-65 owner key for the account contract.
// Prints the 32-byte seed (secret: it recreates the whole keypair), the
// 1952-byte public key for the contract's constructor, and its key id.
//
//   npm run keygen
import { randomBytes } from 'node:crypto';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { keyId } from './ml-dsa-auth.js';

const seed = randomBytes(32);
const { publicKey } = ml_dsa65.keygen(seed);
console.error('Keep ML_DSA_SEED secret. Anyone with it can move everything the account holds.');
console.log(`ML_DSA_SEED=${seed.toString('hex')}`);
console.log(`PUBLIC_KEY_HEX=${Buffer.from(publicKey).toString('hex')}`);
console.log(`KEY_ID=${keyId(publicKey)}`);
