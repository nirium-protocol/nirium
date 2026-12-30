# Changelog

All notable changes to the `nirium` (PyPI) package are documented here.

## Unreleased

- New, opt-in: `with_expected_asset_check(policy, expected)` refuses a payment, before signing, in an asset contract or network that is not on your list. DENY, with a reason that starts with `asset.unexpected` or `network.unexpected`. The default list is USDC on testnet and on mainnet; pass `[USDC_TESTNET]` or `[USDC_PUBNET]` to keep an agent on one network. `find_unexpected_asset(network, asset, expected)` is the check on its own. Same rules as the TypeScript SDK.
- The package now ships the full `LICENSE` text and a `NOTICE` file with the credit to keep.

## 0.15.3 - 2026-12-25

- `get_strategies()`, `get_skills()` and `get_skill_marketplace()` raise a `DeprecationWarning`: their node routes answer `410` since 24 Dec 2026, like the other routes closed with Treasury.
- README: the Quick Start is a signed receipt you can run with no account and no API key, and the pre-sign policy example imports `time`.

## 0.15.2 - 2026-12-24

- `verify_pq()` and `pq_key_id()` read base64 with or without its padding, like the node, the CLI and the TypeScript SDK: a receipt they accept is no longer reported as malformed here.
- `find_first_pq_key_registration()` and `check_pq_key_registration()` raise when Horizon answers without the list of operations, or without the next page of a full one, instead of saying the key is not registered.
- New, opt-in: `with_payee_lookalike_check(policy, known_payees)` refuses a payment, before signing, to an address that has the same first and last 4 characters as a known payee but is not that payee (address poisoning). DENY, with a reason that starts with `payee.lookalike` and names the address it imitates. `find_lookalike_payee(pay_to, known_payees, chars=4)` is the check on its own, to call inside any policy. Same rules as the TypeScript SDK.
- `audit_content_sha256()`, and so `attest_audit_record()` and `anchor_audit_record(signer=...)`, refuse an integer beyond 2^53 - 1 in a `record`. JavaScript rounds those, so the hash signed here was not the node's and the node answered 400. Pass them as strings.
- Tests with no network check the Python hash and signature against the signed receipts the CLI and the TypeScript SDK test with (`packages/cli/test/fixtures/verify`, `vectors/receipts`) (#525).
- README: the full signed flow (sign, anchor, verify), and what the signature proves and does not prove.

## 0.15.1 - 2026-12-16

- README only, so the PyPI page shows the README updated in #620. No code change.

## 0.15.0 - 2026-12-08

- Post-quantum signature for Audit Trail receipts, parity with the TypeScript SDK (nirium 0.23): `pq_keygen()`, `attest_pq()`, `verify_pq()`, `pq_key_id()`, `pq_key_registration_operation()` (manage_data `nirium-pq-v1` on your own account), `find_first_pq_key_registration()` and `check_pq_key_registration()` (only the account's first key counts). ML-DSA-65 (NIST FIPS 204), pure, empty context, over the same `nirium-audit-v1:<content_sha256>` statement as the ed25519 signature; the same seed gives the same key as `nirium pq keygen` and `pqKeygen`. New optional extra: `pip install "nirium[pq]"` (cryptography 51+).
- `anchor_audit_record()` takes `signer` (a stellar_sdk Keypair, signs locally and checks `attestedBy`), `signer_id`, `pq_signer` and `pq`. A `pq` without an ed25519 signature sends nothing; a missing `pqAttested` in the answer raises.
- New `audit_content_sha256()` and `attest_audit_record()`: the content hash follows the node's rule (`JSON.stringify` of the record, including JavaScript's key order), and floats are refused because JavaScript writes some of them differently.
- Live checks, 8 Dec 2026, Nirium self-tests (not third-party use): testnet, a fresh account registered its key with `pq_key_registration_operation` (tx 8f1b2a6b...) and anchored QmWHkTV38bmSMmQDyop7WkQ95xu37smW9EkWuJXj3vuF2H; mainnet, the account that registered its key with nirium-cli 4.2.0 (tx 1cf5ff3c...) anchored QmdUWvhbXbENU9d4HBHef6pwxkXyr2ZF5LXanBaKP27ySQ from Python with the same seed. `nirium verify --require-pq` passes both.

## 0.14.0 - 2026-12-03

- The methods whose node routes answer `410` now raise a `DeprecationWarning` before the request: `execute()`, `execute_demo()`, `start_loop()`, `get_recent_signals()`, `create_payout_run()`, `submit_payout()`, `onboard_payout_recipient()`, `submit_payout_onboard()`, `deploy_treasury_vault()`, `deposit_to_treasury_vault()`, `build_treasury_rebalance()`, `propose_treasury_rebalance()` and `execute_treasury_rebalance()`. Treasury and Payouts were tested only with the team's own funds and discontinued on 30 Nov 2026. The treasury exits and the read methods are unchanged.
- Docstrings no longer say "invite-only".
- `__version__` and `setup.py` said 0.12.9 while `pyproject.toml` said 0.13.0; all three now say 0.14.0.

## 0.13.0 - 2026-11-23

- `stellar-sdk` dependency moves to `>=17.0.1,<18.0.0` (was `>=15.0.0,<16.0.0`). 15.0.0 carried XDR from before Protocol 28, so it could not read Protocol 28 or 30 types such as CAP-71 address-bound credentials or CAP-84 muxed contract addresses (`W...`). 17.0.1 carries Protocol 30 XDR, and Protocol 30 is live on mainnet.
- From stellar-sdk 16 on, simulation records CAP-71 `ADDRESS_V2` credentials by default, so `x402_fetch()` now signs the address-bound preimage. The pre-sign policy already handled it: `ctx.authorization` reports `preimageType: "cap71"` and the bound address must equal the signer, as before.
- `setup.py` declared `stellar-sdk>=11.0.0,<16.0.0` while `pyproject.toml` declared `>=15.0.0`; both now declare the same range.
- Checked with real testnet payments to Nirium's own test endpoint (our own test, not usage): without a policy `6649626b8dd41b9690f74ce3bdc50f74e78fdfb7115bd65f684a817fa362bdbe`, with an ALLOW policy `f4185ab27a2f0facf0c5f003e71c97667878b7fc80bdb87946d68b46c215330c`, and a DENY policy that signed nothing.

## 0.12.9 - 2026-11-22

- Pre-sign policy hook (`init_x402(policy=...)`): parity with TypeScript SDK pre-sign policy hook (#355). Evaluates policy before signing; DENY and WAIT never call the signer; fail closed on exceptions; stale ALLOW invalidation via `current_version`.
- Raised `stellar-sdk` dependency floor to `>=15.0.0` for Soroban authorization preimage and payload hash support (`build_authorization_preimage`, `authorization_payload_hash`, and address envelope constants).
- Aligned `contextHash` wire formatting with the TypeScript SDK (`{"v":1,"url":"...","method":"...","payloadHash":"..."}` with exact key ordering and no whitespace separators).
- README: the Audit Trail note said IPFS content "cannot be deleted". Corrected: nobody can guarantee deletion from IPFS, because anyone with the CID may have kept a copy; the advice is unchanged (anchor a hash, not personal data).

## 0.12.8 - 2026-11-21

New `receipt_cid(document)`: recomputes a receipt's IPFS CID (CIDv0) locally, with no IPFS node and no new dependency, so a copy you kept can be shown to be the original. `anchor_audit_record()` returns the exact pinned `document` on nodes deployed after 21 Nov 2026; the README shows how to save it. Also: tests for every Treasury method (#370), and the README's hosted WebSocket note re-checked on 21 Nov.

## 0.12.7 - 2026-11-19

README: the hosted signal stream (wss://nirium-agent.fly.dev/ws/signals) did not accept connections when checked on 18 Nov 2026; the WebSocket section and the endpoint table now say so. No code change.

## 0.12.6 - 2026-11-17

README: a short note on what a receipt adds over the ledger, with a link to the design FAQ. No code change.

## 0.12.5 - 2026-11-17

Package description and keywords updated. No code change.
