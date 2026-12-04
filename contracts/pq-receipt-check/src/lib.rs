#![no_std]
//! Checks a Nirium receipt's post-quantum signature on chain.
//!
//! A Nirium receipt can carry a `pq` block: an ML-DSA-65 signature (NIST FIPS 204, pure,
//! empty context) over `nirium-audit-v1:<content_sha256 as lowercase hex>`, the same
//! statement its ed25519 `agent` signature covers. Since Protocol 30 (CAP-87) Soroban can
//! verify ML-DSA natively, so a contract can make a decision depend on that signature.
//!
//! The contract builds the statement itself from the 32-byte hash: a caller cannot make it
//! verify any other message. It stores nothing and has no admin. It returns the key id
//! (sha-256 of the public key, the value an account registers under `manage_data
//! nirium-pq-v1`) so a caller can compare it with the signer's first registered key; that
//! lookup reads account history and stays off chain (nirium-cli, nirium.xyz/verify).
//!
//! It checks the receipt's signature only. The payment a receipt describes is still signed
//! with the account's ed25519 key.

use soroban_sdk::{contract, contractimpl, Bytes, BytesN, Env};

const PREFIX: &[u8] = b"nirium-audit-v1:";
const HEX: &[u8; 16] = b"0123456789abcdef";

#[contract]
pub struct PqReceiptCheck;

#[contractimpl]
impl PqReceiptCheck {
    /// Verifies `signature` (ML-DSA-65) by `public_key` over the receipt statement for
    /// `content_sha256`. Traps if it does not verify. Returns sha-256 of `public_key`.
    pub fn verify_receipt(
        env: Env,
        public_key: BytesN<1952>,
        content_sha256: BytesN<32>,
        signature: BytesN<3309>,
    ) -> BytesN<32> {
        let statement = Self::statement(env.clone(), content_sha256);
        env.crypto()
            .ml_dsa_65_verify(&public_key, &statement, &signature, &Bytes::new(&env));
        env.crypto().sha256(&public_key.into()).into()
    }

    /// The exact bytes a receipt signs: `nirium-audit-v1:` followed by the hash in lowercase hex.
    pub fn statement(env: Env, content_sha256: BytesN<32>) -> Bytes {
        let mut msg = Bytes::from_slice(&env, PREFIX);
        for b in content_sha256.to_array().iter() {
            msg.push_back(HEX[(b >> 4) as usize]);
            msg.push_back(HEX[(b & 0x0f) as usize]);
        }
        msg
    }
}

#[cfg(test)]
mod test;
