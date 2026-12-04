extern crate std;

use super::{PqReceiptCheck, PqReceiptCheckClient};
use base64::{engine::general_purpose::STANDARD, Engine};
use soroban_sdk::{BytesN, Env};

// Copy of the real testnet receipt QmPW2nfYSztABDoLuc1fgCgURtfCNUuKmdnN2DDjqUV7p6
// (4 Dec 2026, Nirium self-test), the same file nirium-cli's tests use.
const FIXTURE: &str = include_str!("../test_fixtures/testnet-QmPW2nfY.json");

struct Receipt {
    key: [u8; 1952],
    sha: [u8; 32],
    sig: [u8; 3309],
    statement: std::string::String,
}

fn receipt() -> Receipt {
    let doc: serde_json::Value = serde_json::from_str(FIXTURE).unwrap();
    let pq = &doc["pq"];
    let key: [u8; 1952] = STANDARD.decode(pq["key"].as_str().unwrap()).unwrap().try_into().unwrap();
    let sig: [u8; 3309] = STANDARD.decode(pq["signature"].as_str().unwrap()).unwrap().try_into().unwrap();
    let sha_hex = doc["content_sha256"].as_str().unwrap();
    let mut sha = [0u8; 32];
    for (i, byte) in sha.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&sha_hex[2 * i..2 * i + 2], 16).unwrap();
    }
    Receipt { key, sha, sig, statement: pq["statement"].as_str().unwrap().into() }
}

fn setup() -> (Env, PqReceiptCheckClient<'static>) {
    let env = Env::default();
    env.cost_estimate().budget().reset_unlimited();
    let id = env.register(PqReceiptCheck, ());
    let client = PqReceiptCheckClient::new(&env, &id);
    (env, client)
}

#[test]
fn statement_matches_the_receipt() {
    let (env, client) = setup();
    let r = receipt();
    let got = client.statement(&BytesN::from_array(&env, &r.sha));
    let mut buf = std::vec![0u8; got.len() as usize];
    got.copy_into_slice(&mut buf);
    assert_eq!(std::str::from_utf8(&buf).unwrap(), r.statement);
}

#[test]
fn the_real_receipt_verifies_and_returns_the_key_id() {
    let (env, client) = setup();
    let r = receipt();
    let key_id = client.verify_receipt(
        &BytesN::from_array(&env, &r.key),
        &BytesN::from_array(&env, &r.sha),
        &BytesN::from_array(&env, &r.sig),
    );
    // sha-256 of the raw public key: the value GAZKTB4N...XN54 registered under
    // manage_data nirium-pq-v1 on testnet (tx e773af42...22d6).
    let registered = "626668342a15e8921589eab93f9565412baa392291f74540e1e9db012c6ebf9e";
    let got: std::string::String =
        key_id.to_array().iter().map(|b| std::format!("{:02x}", b)).collect();
    assert_eq!(got, registered);
}

#[test]
fn a_flipped_bit_in_the_signature_fails() {
    let (env, client) = setup();
    let r = receipt();
    let mut sig = r.sig;
    sig[100] ^= 1;
    let res = client.try_verify_receipt(
        &BytesN::from_array(&env, &r.key),
        &BytesN::from_array(&env, &r.sha),
        &BytesN::from_array(&env, &sig),
    );
    assert!(res.is_err());
}

#[test]
fn another_hash_fails() {
    let (env, client) = setup();
    let r = receipt();
    let mut sha = r.sha;
    sha[0] ^= 1;
    let res = client.try_verify_receipt(
        &BytesN::from_array(&env, &r.key),
        &BytesN::from_array(&env, &sha),
        &BytesN::from_array(&env, &r.sig),
    );
    assert!(res.is_err());
}

#[test]
fn another_key_fails() {
    let (env, client) = setup();
    let r = receipt();
    let mut key = r.key;
    key[40] ^= 1;
    let res = client.try_verify_receipt(
        &BytesN::from_array(&env, &key),
        &BytesN::from_array(&env, &r.sha),
        &BytesN::from_array(&env, &r.sig),
    );
    assert!(res.is_err());
}
