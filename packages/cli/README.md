# nirium-cli

Nirium from the terminal: anchor and verify signed receipts, pay or serve an x402 API on Stellar, check a seller before you pay it, and export reports. Non-custodial: your key signs on your machine and is never sent.

## Try it in 30 seconds

Check a real mainnet receipt (an invoice we signed ourselves on 20 Dec 2026). No install, no account, no key:

```bash
npx -y nirium-cli@latest verify QmZn36Bo99JnzfRGcuTtSbVbcE1WTj7egDdLWtM75eUTTU
```

It downloads the receipt from IPFS, recomputes its CID and its hash, and checks the ed25519 signature on your computer. `VERIFICATION PASSED` means the bytes are the ones that key signed. The same check in a browser: [nirium.xyz/verify](https://nirium.xyz/verify?cid=QmZn36Bo99JnzfRGcuTtSbVbcE1WTj7egDdLWtM75eUTTU).

Now make one of your own, on testnet. Any Stellar secret key works, funded or not ([create one](https://lab.stellar.org/account/create)):

```bash
npm install -g nirium-cli
nirium config set secretKey        # hidden prompt, stored on your machine
nirium anchor --record '{"order":"A-12","purpose":"October hosting"}' --sign --save receipt.json
```

| I want to | Command |
|---|---|
| Anchor a record or a file's hash | [`nirium anchor`](#anchor-a-record) |
| Check a receipt | [`nirium verify`](#verify-an-audit-record) |
| Charge for my API | [`nirium create x402`](#charge-for-your-api-in-five-minutes) |
| Pay an x402 API | [`nirium pay`](#pay-an-x402-endpoint-from-the-terminal) |
| Test a client against a local seller | [`nirium serve`](#spin-up-a-local-x402-test-server) |
| Check a seller, or my own setup | [`nirium doctor`](#diagnose-your-x402-setup) |
| Export what was paid and anchored | [`nirium report`](#reporting-summaries-and-exports) |

**What a receipt adds over the ledger:** a Stellar payment is already public, so a receipt that only repeats payer, payee and amount proves nothing new; link the transaction instead. Receipts are for what the ledger doesn't hold: policy decisions (including refused payments that were never signed), what a payment was for, off-chain records, and which key declared them. More in the [design FAQ](https://github.com/nirium-protocol/nirium/blob/main/docs/DESIGN-FAQ.md).

> **What a receipt proves**
> A receipt proves the record has not changed since it was anchored and which key declared it. It does not prove the content is true. The time shown (`anchoredAt`) is the anchoring node's clock, not a ledger timestamp. A receipt is tamper-evident, not tamper-proof or immutable: anyone can check whether the data still matches its CID, but nothing prevents someone from changing a local copy.

## Anchor a record

```bash
nirium anchor --file evidence.json
nirium anchor --hash <64-hex-sha256>
nirium anchor --record '{"order":"A-12"}'
```

Anchors a sha-256 hash (or a small JSON object, up to 8KB) to IPFS via an
Audit Trail node's `POST /api/audit/log`, and prints back the CID.

- `--file <path>` computes the sha-256 of the file locally and sends only
  the hash - the file's contents are never uploaded. Nobody can guarantee
  that something is deleted from IPFS, so hashing locally keeps your raw
  evidence on your machine.
- `--hash <hex>` sends a sha-256 you already have (64 hex chars, optional
  `sha-256:` prefix).
- `--record <json>` anchors a small JSON object verbatim (max 8KB,
  enforced here before the request, not just by the server). Don't put
  personal data in it: the record is public, and nobody can guarantee that
  it is ever deleted.

Exactly one of the three is required. `--tx <hash>` and `--tag <label>`
are optional and attached to the anchor as-is. There is no `--network`
flag: the agent box anchoring the record decides its own network, and a
client-supplied network field is rejected server-side anyway.

| Option | Purpose | Default |
|---|---|---|
| `--file <path>` | anchor this file's sha-256 | none |
| `--hash <hex>` | anchor this sha-256 directly | none |
| `--record <json>` | anchor this small JSON object verbatim | none |
| `--tx <hash>` | associate a transaction hash | none |
| `--tag <label>` | free-form label | none |
| `--sign` | attach an ed25519 attestation of which key produced this anchor | off |
| `--key-env <VAR>` | env var holding the secret key to sign with (`--sign` only) | config store's `secretKey` |
| `--pq` | also sign with your post-quantum key (ML-DSA-65), same statement; needs `--sign` | off |
| `--pq-seed-env <VAR>` | env var holding the ML-DSA-65 seed (64 hex chars); implies `--pq` | config store's `pqSeed` |
| `-u, --url <url>` | agent URL | `https://nirium-agent.fly.dev` |
| `--save <file>` | save your own copy of the anchored document (see below) | off |
| `--json` | machine-readable result | off |

On success, prints the CID, the content hash, the gateway URL, and a
`nirium verify <cid>` suggestion so the anchor can be independently
re-checked right away.

### Keep your own copy

```bash
nirium anchor --hash <64-hex> --save receipt.json
nirium cid receipt.json --expect <CID>      # any time later, no IPFS node needed
```

The receipt lives on IPFS only while someone keeps it pinned. Nirium pins it,
but cannot promise that forever. `--save` writes the exact document that was
anchored, byte for byte, and only after checking that those bytes give back the
anchored CID. `nirium cid` recomputes the CID of a saved copy locally, so you
can show it is the original. If IPFS ever loses the receipt, add the file again
with `ipfs add --cid-version=0 receipt.json` (or any pinning service) and you
get the same CID back. Don't reformat the file: a changed space or a trailing
newline gives a different CID.

### Attesting which key produced an anchor

```bash
nirium config set secretKey          # hidden prompt, stored in ~/.niriumrc.json
nirium anchor --hash <64-hex> --sign
# or, without touching the config store:
NIRIUM_KEY=S... nirium anchor --hash <64-hex> --sign --key-env NIRIUM_KEY
```

The CID alone proves the anchored fact wasn't altered; `--sign` proves
*which key* declared it, not who holds that key. The secret key signs `nirium-audit-v1:<content_sha256>`
locally with ed25519 - only the resulting signature and the derived
public key (`G...`) ever leave this process, never the secret itself. If
the node rejects the signature, nothing is anchored (`400`, exit non-zero).
`nirium verify <cid>` independently re-checks it afterward and reports
`SIGNATURE: VALID` against the same public key.

### Post-quantum signature on your receipts

```bash
nirium pq keygen                     # once: ML-DSA-65 key, seed kept in ~/.niriumrc.json (pqSeed), never printed
nirium pq register                   # once: manage_data nirium-pq-v1 on your own account (testnet by default)
nirium anchor --record '{"order":"A-12"}' --sign --pq
nirium verify <cid> --require-pq
```

A receipt is kept for years, and its ed25519 signature is what a large
quantum computer could forge one day. `--pq` adds a second signature,
ML-DSA-65 (NIST FIPS 204), over the same `nirium-audit-v1:<content_sha256>`
statement, made locally like `--sign`: only the public key and the
signature leave this process. It needs `--sign`, and the command fails if
the node does not confirm it (`pqAttested`).

The second signature only says something if your account registered the
key before the receipt, while ed25519 still held. `nirium pq register`
writes `sha-256` of the public key under `nirium-pq-v1` on the account of
your `secretKey` (or `--key-env`). Only the account's first registration
counts, so it refuses when the account already registered a different key,
and does nothing when this key is already the first one. On
`stellar:pubnet` it needs `--yes-mainnet`: it is a real transaction, and
the entry locks one base reserve of your own XLM until you remove it.
Back up `~/.niriumrc.json`: the 32-byte seed is the only way to rebuild
the key, and a key registered later does not count. `nirium pq id` prints
the key id; `--pq-seed-env <VAR>` takes the seed from an environment
variable instead of the config store.

This protects the receipt only. The payment it describes is still signed
with the account's ed25519 key.

Live check, 8 Dec 2026, testnet: a fresh account registered its key
([`451c68ca…4e49`](https://stellar.expert/explorer/testnet/tx/451c68ca3a293f0b4ad12935b0e2439aab4f91b3c8a7a7cf69a5844e75444e49)),
anchored [`QmZAomRf…Fia16`](https://nirium.xyz/verify?cid=QmZAomRfKZP1hLH4k7fP5oMa58NXUBcM8UqhooiZuFia16)
with `--sign --pq`, and `nirium verify --require-pq` passed (`PQ KEY:
REGISTERED ... before the anchor`). A Nirium self-test, not third-party use.

## Verify an audit record

```bash
nirium verify <cid>
```

Independently re-checks a Nirium audit document anchored to IPFS: fetches
it from a gateway, recomputes its SHA-256 content hash, and, if the
document carries an agent attestation, verifies the ed25519 signature
over `nirium-audit-v1:<content_sha256>` against the declared signer's
Stellar public key. Nothing here trusts the document's own claims about
itself; both the hash and the signed statement are recomputed from the
raw content, not read off the document.

Hash-only anchors (no `record`, the recommended mode) have nothing to
recompute: the document's `content_sha256` is the hash you submitted. Pass
`--hash <hex>` or `--evidence <file>` to compare it with your own evidence;
without either, the hash is reported as NOT CHECKED (not as a mismatch)
and the signature is still verified over `nirium-audit-v1:<content_sha256>`.
Signatures are accepted as base64 or hex, raw ed25519 or SEP-53
(Freighter `signMessage`), like the anchoring node.

`-g, --gateway <url>` is repeatable and tried in order as fallbacks. A
`404` is retried on the *same* gateway up to `--retries` times with a
short backoff first - a fresh pin can take a moment to propagate, so a
404 there doesn't mean the CID is wrong, just not there *yet*. Any other
failure (a real error, or a timed-out request) moves straight to the
next gateway instead, since retrying the same one won't help.

With no `--gateway`, it tries Filebase's dedicated gateway, then Pinata,
then `ipfs.io`, then `dweb.link`. Shared public gateways often answer
`429` under load, so the dedicated one goes first:

```bash
nirium verify <cid> --gateway https://gateway.pinata.cloud --gateway https://ipfs.io --retries 3
```

| Option | Purpose | Default |
|---|---|---|
| `-g, --gateway <url>` | IPFS gateway to fetch from - repeat for fallbacks | `nirium.myfilebase.com`, then `gateway.pinata.cloud`, `ipfs.io`, `dweb.link` |
| `--retries <n>` | retries per gateway on a 404, with backoff | `2` |
| `--timeout <ms>` | per-request timeout | `8000` |
| `--json` | machine-readable result | off |
| `--hash <hex>` | expected evidence hash for a hash-only anchor (`sha-256:` prefix optional) | none |
| `--evidence <file>` | file whose SHA-256 is compared with the anchored hash | none |
| `--allow-unsigned` | accept a document with no agent signature on its hash alone (integrity only) | off |
| `--require-signature` | fail unless the document has a valid agent signature (the default since 4.0.0, kept for existing scripts) | on |
| `--require-pq` | fail unless the document has a valid post-quantum signature whose key is the first one the signer registered, before the anchor | off |
| `--horizon <url>` | Horizon used to look up the post-quantum key registration | from the document's `network` |
| `--seller-receipt <file>` | the seller's signed x402 receipt (JSON), compared with the digest in the record | none |
| `--response-body <file>` | the response body you received, compared with the digest in the record | none |

If every gateway comes back 404 after exhausting retries, that's
reported as **NOT YET AVAILABLE** (`availability: "not_yet_available"`
in `--json`) - distinct from a hash mismatch, because nothing was
actually fetched to compare. A mix of real errors across gateways is
reported as a gateway error instead. Both exit non-zero, same as before.

Exits non-zero (and prints which check failed) if the hash doesn't match
or the signature doesn't verify. A pass also requires that at least one
of the two checks actually ran and succeeded, a matching `--hash`/
`--evidence`, a valid agent signature, or both. If both were skipped
(an unsigned hash-only anchor with no `--hash` or `--evidence`), nothing
was verified, so `verify` prints `NOTHING VERIFIED`, exits non-zero, and
sets `verified: false` in `--json`, instead of reporting a pass.

Since 4.0.0 an unsigned document fails by default ("Not signed ...
integrity only"): its hash proves the content did not change, not which key
declared it, and someone could change a record, re-hash it and drop the
signature. Pass `--allow-unsigned` to accept unsigned receipts on their
hash alone. Same rule as the `require-signature` input of the
verify-audit-cid Action.

`verify` also recomputes the CID from the bytes each gateway serves and
only reads a document whose bytes match it (`cidMatch` in `--json`), so a
gateway cannot hand it a different document. A gateway that serves
anything else is skipped; if none matches, it fails with
`availability: "cid_mismatch"`.

A file that matches its CID but is not JSON, writes the same key twice in
one object, or holds a number too big to be read fails with
`availability: "unreadable"`: a person reading it could see something
other than what was signed. Text that comes from the receipt is printed
on its own line, with control, invisible and direction marks as `\uXXXX`.
`agent.id` is shown as "a label, not signed": the signature does not
cover it.


### Receipt extensions

A record that declares `ext: "nirium-receipt-extensions-v1"` ([format](https://github.com/nirium-protocol/nirium/blob/main/docs/receipt-extensions-v1.md)) is also checked for what it adds: that it is in canonical form, that its `attempt` id matches its own fields (the same id joins a policy decision with the payment that followed), that a refusal code is on the list and matches the outcome, and the digests of the seller's receipt and of the response. `verify` prints one line per check:

```
✔ EXTENSIONS:  VALID (receipt extensions v1)
```

Give it what you kept and it compares that too: `--seller-receipt seller.json` (the seller's signed x402 receipt) and `--response-body body.bin` (the exact bytes you received). Giving one to a record that does not bind it fails. The seller's own signature on its receipt is not checked. `--json` adds `extensions`. A record without `ext` is reported exactly as before.

```bash
nirium verify <cid> --seller-receipt seller.json --response-body body.bin
```

### Post-quantum signature (pq)

Some receipts carry a second signature next to `agent`: a `pq` block with
ML-DSA-65 (NIST FIPS 204) over the same `nirium-audit-v1:<content_sha256>`
statement. `verify` checks it and prints two more lines:

```
✔ PQ SIGNATURE: VALID (ML-DSA-65, NIST FIPS 204, same statement)
✔ PQ KEY:      REGISTERED by G... on 2026-12-04T18:06:22Z, before the anchor (tx e773af42...)
```

A `pq` block that does not verify, or one with no valid `agent` signature
next to it, fails the whole receipt. The signature only says something
about the signer if the signer's own account registered sha-256 of the key
(`manage_data` entry `nirium-pq-v1`) before the receipt was anchored, while
ed25519 was still safe. `verify` looks that up on Horizon (mainnet or
testnet, from the document's `network`; `--horizon` to use another).

Only the account's **first** registration counts. Anyone holding the
account's ed25519 key can add an entry, so once ed25519 breaks an attacker
could register a key of their own and anchor after it; the first entry was
written while ed25519 still held. Failed transactions, other accounts'
operations and deletions are skipped, and overwriting or removing the
entry later changes nothing.

If the key was registered after the receipt, is not the account's first
key, or was never registered, it prints a warning and the receipt still
passes on its ed25519 signature. If Horizon is down or the account's
history is longer than 5,000 operations, it says the key was not checked.
Pass `--require-pq` to fail in all of those cases. In `--json`: `pqStatus`
(`absent`, `valid`, `invalid`) and `pqRegistration.status`
(`before-anchor`, `after-anchor`, `not-first`, `not-found`, `unknown`).

This protects the receipt only. The payment it describes is still signed
with the account's ed25519 key.

## Charge for your API in five minutes

```bash
nirium create x402 --name my-paid-api
cd my-paid-api && npm install
```

Fill two values in the generated `.env`:

| Variable | Where it comes from |
|---|---|
| `STELLAR_PAY_TO` | the Stellar account that receives payments (`G...`) |
| `X402_FACILITATOR_API_KEY` | free, one per network: [testnet](https://channels.openzeppelin.com/testnet/gen) (what the template uses) or [mainnet](https://channels.openzeppelin.com/gen) |

The API key is not optional. The facilitator rejects unauthenticated servers
on testnet as well as mainnet, so without it your routes never get as far as
offering a 402.

```bash
npm run dev
```

`GET /premium/report` now charges before it answers. A caller without
payment gets a 402 carrying the terms; one that pays gets the data, and the
transfer settles on Stellar before your handler returns. No subscription, no
card, no invoice, no human in the middle.

The generated server is one short file, because `x402Serve()` from the
[`nirium`](https://www.npmjs.com/package/nirium) SDK carries the facilitator
client, the scheme registration and the route shape.

**Usage telemetry (off by default):** `x402Serve()` sends Nirium nothing
unless you turn it on. If you set `NIRIUM_X402SERVE_TELEMETRY=true` in the
generated `.env`, it sends a small usage ping when the server starts and
again every 50 requests or 10 minutes: your `STELLAR_PAY_TO` address, the
network, the number of routes or requests, the SDK version, and a short hash
of your `X402_FACILITATOR_API_KEY` (the first 16 characters of its SHA-256,
never the key itself). The ping never blocks, delays or fails a charge, and
it does not authorize or gate anything. Leave the variable unset and nothing
is sent.

### Options of `nirium create`

| Option | Values | Default |
|---|---|---|
| `-n, --name <name>` | project directory name | `nirium-bot-v1` |
| `-t, --template <template>` | `ts` or `py` (`bot` only) | `ts` |

`nirium create bot` scaffolds a WebSocket listener for a server that speaks
`/ws/signals`. Nirium's hosted signal feed closed on 1 Dec 2026, so set
`NIRIUM_API_URL` in its `.env` to a server of your own.

## Pay an x402 endpoint from the terminal

```bash
NIRIUM_SECRET_KEY=S... nirium pay https://your-api.example.com/premium/report
```

Signs and settles a real x402 payment against any endpoint that returns a
402, then prints the response. No scaffolding involved. This hits a live
server directly, useful for testing a `nirium serve` instance or someone
else's paid API without writing a client.

Exits 0 only when the request after payment succeeds (`response.ok`); a
4xx or 5xx is printed and reported as a failure, in text and `--json`, and
exits 1. The response payload is still printed either way, so you can see
what the server said.

There is no `--secret` flag: a key passed as a command-line argument sits
in your shell history and in `ps`'s full command line for anyone else on
the machine to read. There are three safe ways to give
it the key: set `NIRIUM_SECRET_KEY`; run `nirium config set secretKey` with
no value (a terminal asks for the key without showing it, or you can pipe
it in through stdin) to save it once; or leave it unset and a terminal
prompts for it each time. `nirium config set secretKey S...` with the key
on the command line is refused and nothing is saved.

| Option | Purpose |
|---|---|
| `-n, --network <network>` | `stellar:testnet` (default) or `stellar:pubnet` |
| `--max-amount <usd>` | Refuse to pay more than this, e.g. `5` or `$0.50`. Rejects zero, negative and non-numeric values before any network call |
| `--json` | Machine-readable result: status, duration, payer, tx hash, response body |

`--max-amount` is compared in the units of whatever asset the server asks
for, not converted. `"$5"` is 5 dollars only when the payment is in a
dollar-pegged asset such as USDC, which is what Nirium's own endpoints
charge in.

The secret key never leaves your machine except as a signature: the CLI
signs locally and sends the signed payment, not the key itself. Missing a
secret key fails immediately with the three ways to supply one, before any
network call happens.

## Spin up a local x402 test server

```bash
FACILITATOR_API_KEY=<facilitator-key> nirium serve --pay-to G...
# or just `nirium serve --pay-to G...` in a terminal: it asks for the key with a hidden prompt
```

A one-command x402 server for testing `nirium pay` (or any x402 client)
against, without scaffolding a whole project. Same facilitator requirement
as `create x402`: get a free key at
[channels.openzeppelin.com/gen](https://channels.openzeppelin.com/gen).

| Option | Values | Default |
|---|---|---|
| `-P, --pay-to <address>` | Stellar `G...` address that receives payments | required |
| `-p, --price <price>` | e.g. `$0.02` | `$0.02` |
| `--port <port>` | port to listen on | `3000` |
| `-r, --route <route>` | path to protect | `/api/v1/data` |
| `-n, --network <network>` | `stellar:testnet` or `stellar:pubnet` | `stellar:testnet` |

There is no `--api-key` flag: a key passed as a command-line argument sits in
your shell history and in `ps`. The facilitator key comes from
`FACILITATOR_API_KEY`, from `nirium config set facilitatorApiKey` (hidden
prompt), or from a hidden prompt when `serve` runs in a terminal. `--pay-to`
can also come from `nirium config set payTo`.

## Check an agent

```bash
nirium status --url https://nirium-agent.fly.dev
```

Calls the `/health` endpoint of an agent and prints whether it is running
and for how long. It also prints a version and a network line, but they only
carry a value when the agent reports one: the Nirium testnet agent's
`/health` returns just `status`, `service` and `uptime` today, so those two
lines are omitted rather than shown as `undefined`. `--url` points to the
agent you want to check; it defaults to `https://nirium-agent.fly.dev`,
the Nirium testnet agent, so this works out of the box with no agent of
your own running anywhere.

Exits 0 only when `/health` answers 2xx; exits 1 if the agent is
unreachable, times out, or answers with anything else.

| Option | Purpose | Default |
|---|---|---|
| `-u, --url <url>` | Agent to check | `https://nirium-agent.fly.dev` |
| `--json` | The raw `/health` fields plus `ok` | off |
| `--timeout <ms>` | Give up after this many milliseconds instead of hanging | `5000` |

## Diagnose your x402 setup

```bash
nirium doctor --network testnet
```

Five checks against your actual environment before you find out the hard
way in production: `payTo` is a well-formed public key (not a secret key
pasted in the wrong field, a real mistake this catches), the facilitator
API key authenticates against `channels.openzeppelin.com`, the Soroban RPC
endpoint for your target network is reachable, `STELLAR_SECRET_KEY` (if
set) is validly formatted, and MPP config (if set) is internally
consistent. The MPP check only validates the values in your config: it pays
nothing and contacts no server. Reads from `.env` in the current directory by default.

| Option | Purpose |
|---|---|
| `-n, --network <network>` | `testnet` (default) or `pubnet` |
| `-c, --config <path>` | custom `.env`/config path |
| `--seller <url>` | validate a remote x402 seller without paying |
| `--json` | machine-readable report for CI |

Exits non-zero if any check fails, so it's usable as a CI gate ahead of a
deploy.

### Check a remote seller

```bash
nirium doctor --seller https://your-api.example.com/premium/report
nirium doctor --seller https://your-api.example.com/premium/report --json
```

`--seller` does not read `.env` and does not run the local checks above. It
also does not pay: the probe is a `GET` plus an `OPTIONS` preflight, and it
never sends `PAYMENT-SIGNATURE`.

Each line is pass or fail:

| Check | Pass means |
|---|---|
| `challenge` | HTTP 402 with a decodable `PAYMENT-REQUIRED` header (base64 JSON, or raw JSON) |
| `network` | every `accepts[]` entry has a well-formed network (`stellar:testnet`, `stellar:pubnet`, or another CAIP-2 id) |
| `asset` | present; on Stellar, the SAC contract id (`C...`), not a symbol like `USDC` |
| `amount` | a positive integer string in atomic units (`"1000000"`, not `"$0.02"`) |
| `payTo` | present; on Stellar, a valid `G...` public key. A secret (`S...`) fails |
| `resource-url` | `resource.url` is `https://`. `http://` fails even if you probed `http://127.0.0.1` |
| `cors-preflight` | `OPTIONS` from a random `*.invalid` origin returns 2xx and allows that origin |
| `cors-expose` | the 402 response exposes `PAYMENT-REQUIRED` and `PAYMENT-RESPONSE`. Headers listed only on the preflight do not count |
| `cors-allow` | `PAYMENT-SIGNATURE` is listed in `Access-Control-Allow-Headers` |

`--json` prints the same report (`ok`, `seller`, `network`, `checks`) for CI.

## Reporting: summaries and exports

```bash
nirium report summary [--from <date>] [--to <date>] [--network <testnet|mainnet>] [--check] [--json]
nirium report export anchors|payments|payroll [--from <date>] [--to <date>] [--limit <n>] [--csv out.csv] [--json]
```

Thin client for the Reporting node's `GET /api/reporting/summary` and
`GET /api/reporting/export` - an aggregation layer over what the
protocol has already anchored (x402/MPP receipts and IPFS anchors; the
`payroll` export keeps the history of Payouts, which was tested only with
the team's own funds and discontinued on 30 Nov 2026). **This is institutional-format output, not certified
regulatory reporting** - anything filed with an authority remains the
caller's own responsibility (the server's own disclaimer is reprinted in
both commands' output).

`report summary` prints payment receipts by gateway and anchor counts
for the period, plus the Payouts history block. `report export
<type>` pulls the underlying rows:

- Without `--csv`, rows print one per line on stdout. For `export
  anchors`, each line is the anchor's date and network, tab-separated.
  There is no CID: the public Reporting export doesn't return them (an
  anchor's CID belongs to whoever made it). If you anchored something,
  you already have its CID - check it with `nirium verify <cid>`.

  The row count and disclaimer print to **stderr**, not stdout.
- With `--csv <file>`, the server's CSV is written to that file instead
  (nothing on stdout but a confirmation).
- `--json` prints the full response (`type`, `period`, `rowCount`,
  `rows`, `disclaimer`) instead of one row per line; mutually exclusive
  with `--csv`.

| Option (both subcommands) | Purpose | Default |
|---|---|---|
| `--from <date>` / `--to <date>` | ISO date period | set by the node, currently from 2026-01-01 to now; the answer's `period` says which dates it used |
| `--network <testnet\|mainnet>` | restrict to one network | all |
| `-u, --url <url>` | agent URL | `https://nirium-agent.fly.dev` |
| `--json` | machine-readable full response | off |

| Option (`summary` only) | Purpose | Default |
|---|---|---|
| `--check` | download the three exports for the same period and compare them with the summary | off |

| Option (`export` only) | Purpose | Default |
|---|---|---|
| `--limit <n>` | max rows (server caps at 1000) | server default |
| `--csv <file>` | write the CSV export here instead of printing rows | off |

### Check that the summary and the exports agree

```bash
nirium report summary --check --network testnet --from 2026-10-21T12:00:00Z --to 2026-10-24T12:00:00Z
```

`--check` adds up the rows of `export payments`, `export payroll` and `export
anchors`, and compares them with the summary for the same period and network:

- **Payments:** how many, and the USDC, in total and for each gateway.
- **Payroll:** runs, recipients, and the total for each asset.
- **Anchors:** how many.

It prints each difference with both numbers. It exits `0` only if everything was
compared and agrees. With `--json`, the result is in `check`: `ok`, `differences` and
`notCompared`.

The server sends at most 1000 rows per export and doesn't say when it left some out. An
export with 1000 rows is reported as not compared, and the exit code is `1`: use a
shorter period.

A date with no time is midnight UTC, so `--from 2026-12-22 --to 2026-12-23` covers only
the 22nd.

What it does not check: both answers come from the same node, so a payment missing from
both is not noticed. It doesn't look at the ledger, match payments to receipts, or
compare the dates of the last payroll and the last anchor.

## Manage stored credentials

```bash
nirium config set secretKey        # hidden prompt; or pipe it: ... | nirium config set secretKey
nirium config set facilitatorApiKey  # same: never as an argument
nirium config set pqSeed             # same; `nirium pq keygen` creates one for you
nirium config list
nirium config get payTo
nirium config delete facilitatorApiKey
```

Stores `secretKey`, `payTo`, `network`, `facilitatorApiKey` and `pqSeed` in
`~/.niriumrc.json` (mode `600`) so `pay`, `serve`, and `doctor` don't need
them repeated on every invocation. Command-line flags and environment
variables still take priority when present. `list` and `get` mask secret
values in their output; the raw file is never printed.

## Links

- [nirium.xyz](https://nirium.xyz)
- [TypeScript SDK](https://www.npmjs.com/package/nirium) · [Python SDK](https://pypi.org/project/nirium/)
- [Source and examples on GitHub](https://github.com/nirium-protocol/nirium)

## License

Apache 2.0, Nirium Protocol. You can use, change and share this code and its docs. When you share them, changed or not, keep the license and the credit in [NOTICE](https://github.com/nirium-protocol/nirium/blob/main/NOTICE).
