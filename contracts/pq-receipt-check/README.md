# pq-receipt-check

A Soroban contract that checks a Nirium receipt's post-quantum signature on chain.

A receipt can carry a `pq` block next to its ed25519 `agent` signature: an ML-DSA-65
signature (NIST FIPS 204) over the same statement,
`nirium-audit-v1:<content_sha256 in lowercase hex>`. Since Protocol 30 (CAP-87) Soroban
verifies ML-DSA natively, so another contract can make a decision depend on that signature:
release an escrow, accept a delivery, record an approval.

## What it does

```
verify_receipt(public_key: BytesN<1952>, content_sha256: BytesN<32>, signature: BytesN<3309>) -> BytesN<32>
statement(content_sha256: BytesN<32>) -> Bytes
```

- `verify_receipt` builds the statement from the 32-byte hash itself, so a caller cannot make
  it check any other message. It calls `ml_dsa_65_verify` (pure ML-DSA, empty context) and
  traps if the signature does not verify. On success it returns sha-256 of the public key.
- That return value is the key id an account registers with `manage_data nirium-pq-v1`. Only
  the account's first registration counts. Finding it means reading the account's history,
  which a contract cannot do, so the caller compares the two: `nirium verify --require-pq`,
  nirium.xyz/verify and the `verify-audit-cid` Action do that lookup.
- No storage, no admin, no upgrade path. Calling it changes nothing on chain.

What it does not do: it checks the receipt's signature, not the payment. The payment a receipt
describes is still signed with the account's ed25519 key, and so is the receipt's `agent`
signature, which this contract does not check.

## Tested on testnet (4 Dec 2026)

| | |
| --- | --- |
| Contract | `CBQKCPCCGJ2OTGLUZ5XTKIRFJ3UHITDKMOUGOUKKKUT4O3X5CDFXAGC2` |
| Wasm sha-256 | `a16a622521e7bd75963a29f22e0004567bf74603fabd802b849a4bc86c884e51` (1,372 bytes, stellar-cli 30.0.1) |
| Deploy tx | `c909af7fbbf577fc3938a6df333f10f6f2b774dcd0ba8f5aff6c0f092559e289` |

| Receipt | Result | Tx |
| --- | --- | --- |
| `QmPW2nfYSztABDoLuc1fgCgURtfCNUuKmdnN2DDjqUV7p6` | verifies, returns `626668…bf9e`, the first key `GAZKTB4N…XN54` registered (tx `e773af42…22d6`) | `dac60c9b57cd282a26d66f576c594b96c75b7628756728c9e7094095c45dab65` |
| `QmWwdPH98fbStnEDYXCGZKpAz8u2qKU7pcba1EgKwJjNBG` | verifies, returns `29ab77…2a6e`, the first key `GDK7ODGX…GWRI` registered (tx `02fd706e…e020`) | `b3c026d74a9d4c3d8ebebc8aa008aa4dfa89c3688d796b63cdb7befe4d9b0e93` |
| first receipt, one signature bit flipped | rejected, `Error(Crypto, InvalidInput)` | simulation only |
| first receipt's key with the second receipt | rejected, `Error(Crypto, InvalidInput)` | simulation only |

Cost of one check (tx `dac60c9b…`): fee charged 14,150 stroops, declared instruction budget
3,426,538. Testnet resets wipe contracts and accounts; the hashes above are a record of the run,
not something to call later.

Also deployed on mainnet as `CCQQ2G3Q4SAJ5QSC3Z754HGGGQ72F6T5T27IILN3VES3WTATN2HRTFVX`, with the same wasm (see "Rebuild the deployed wasm").

## Build and test

Needs Rust with the `wasm32v1-none` target and stellar-cli 30 or later (soroban-sdk 30 refuses
older CLIs).

```sh
cargo test                     # 5 tests against a real testnet receipt in test_fixtures/
stellar contract build
```

### Rebuild the deployed wasm

The mainnet contract `CCQQ2G3Q4SAJ5QSC3Z754HGGGQ72F6T5T27IILN3VES3WTATN2HRTFVX` and the testnet
contract `CBQKCPCCGJ2OTGLUZ5XTKIRFJ3UHITDKMOUGOUKKKUT4O3X5CDFXAGC2` run the same 1,372-byte wasm,
sha-256 `a16a622521e7bd75963a29f22e0004567bf74603fabd802b849a4bc86c884e51`. It was built with:

- rustc 1.97.1, target `wasm32v1-none`
- stellar-cli 30.0.1 (`stellar contract build`)
- soroban-sdk 30.0.0, from the committed `Cargo.lock`
- the release profile in `Cargo.toml`

To check it, build with those versions and compare `sha256sum target/wasm32v1-none/release/pq_receipt_check.wasm`
with the hash above, or with `stellar contract fetch --id <CONTRACT> --network mainnet -o deployed.wasm`.
Rebuilt from a fresh clone with these versions on 7 Dec 2026 and again on 21 Dec 2026: same hash. Both rebuilds are ours; nobody outside the team has confirmed one yet.

Invoke it (hex for the byte arguments):

```sh
stellar contract invoke --id <CONTRACT> --source <KEY> --network testnet -- verify_receipt \
  --public_key <1952-byte key, hex> --content_sha256 <receipt content_sha256> --signature <3309-byte signature, hex>
```

The `pq.key` and `pq.signature` fields of a receipt are base64; decode them and pass hex.

## References

- CAP-0087, ML-DSA host functions: https://github.com/stellar/stellar-protocol/blob/master/core/cap-0087.md
- FIPS 204: https://csrc.nist.gov/pubs/fips/204/final

License: Apache-2.0
