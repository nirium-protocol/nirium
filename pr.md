The mainnet contract `pq-receipt-check` can be rebuilt byte for byte from this repo (same sha-256 as on chain, checked again today on a clean clone with rustc 1.97.1 and stellar-cli 30.0.1). This PR adds a workflow that does it through the Stellar Registry release workflow, so the build is public and attested.

- New `pq-receipt-check-attested-build.yml`, pinned to a commit of `stellar-registry/actions`. On pull requests it is a dry run: it builds, uploads the wasm, and fails if the sha-256 is not `a16a6225…4e51`. Nothing is released or signed.
- Running it by hand with `dry_run` off creates the release, the build provenance attestation and the hash for stellar.expert contract validation. I would do that only after this dry run is green.
- README: it said "Not deployed on mainnet" a few lines above the mainnet address. Fixed.

Nothing changes on chain and the contract is not redeployed. What I don't know yet is whether stellar.expert shows the contract as validated from this alone, or also needs the on-chain registry publish. The real run will tell.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
