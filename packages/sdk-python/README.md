# nirium

Signed receipts for what the ledger can't show, and x402 payments in USDC on Stellar, from Python. For apps, backends and AI agents. Non-custodial: your key signs on your side and never leaves your process.

- **Audit Trail:** sign a record (what a payment was for, why one was refused, a delivery, an approval) with your own Stellar key, anchor it and get a CID that anyone can check. You can add a post-quantum (ML-DSA-65) signature. See [Audit Trail](#audit-trail).
- **x402 payments:** pay for x402 APIs with `init_x402()` / `x402_fetch()`, or from any LangChain agent with `NiriumX402Tool`.

**Status:** x402 and Audit Trail run on Stellar mainnet; MPP Charge does not work in this version; Treasury and Payouts were tested only with the team's own funds and discontinued on 30 Nov 2026. Every claim, with its network, date and transaction hash: [EVIDENCE.md](https://github.com/nirium-protocol/nirium/blob/main/EVIDENCE.md).

> **What a receipt proves**
> A receipt proves the record has not changed since it was anchored and which key declared it. It does not prove the content is true. The time shown (`anchoredAt`) is the anchoring node's clock, not a ledger timestamp. A receipt is tamper-evident, not tamper-proof or immutable: anyone can check whether the data still matches its CID, but nothing prevents someone from changing a local copy.

## Install

```bash
pip install nirium
# Optional LangChain adapter
pip install 'nirium[langchain]'
```

## Quick Start

Your first signed receipt, on testnet, with no account and no API key:

```python
# receipt.py
import asyncio
from nirium import Agent
from stellar_sdk import Keypair

async def main():
    # A throwaway key is fine to try it. In production, load your own from the environment.
    signer = Keypair.random()
    agent = Agent(api_url="https://nirium-agent.fly.dev")   # testnet
    receipt = await agent.anchor_audit_record(
        record={"order": "A-12", "purpose": "October hosting", "approvedBy": "policy-v1"},
        signer=signer,
    )
    print(receipt["cid"])

asyncio.run(main())
```

```bash
python receipt.py                               # prints the CID
npx -y nirium-cli@latest verify <the CID>       # HASH: MATCH, SIGNATURE: VALID
```

Or paste the CID at [nirium.xyz/verify](https://nirium.xyz/verify). The record is public, so don't put personal data in it: anchor its hash instead, as below. For mainnet, use `https://nirium-agent-mainnet.fly.dev`.

## Audit Trail

Anchor evidence to IPFS and get back a CID - an integrity seal, not notarization.

```python
anchor = await agent.anchor_audit_record(
    hash="sha-256:9f86d081...",   # hash of your own file or event
    tag="invoice-batch-jul",
)
print(anchor["cid"])
```

Anchor a **hash** rather than the data itself: nobody can guarantee that something is deleted from IPFS (anyone with the CID may have kept a copy), so raw personal data could outlive any erasure request.

### Signed receipts: prove which key declared it

The CID proves the fact was not altered. Add `agent` and it also proves which key declared it, not who that key belongs to: your agent signs `nirium-audit-v1:<sha256>` with its own Stellar key, locally. Only the signature and the public key are sent; an invalid signature is rejected with `400` and nothing is anchored.

```python
import base64, hashlib, os
from stellar_sdk import Keypair

kp = Keypair.from_secret(os.environ["AGENT_SECRET"])
hash = hashlib.sha256(b"...your evidence...").hexdigest()   # 64-hex sha-256
signature = base64.b64encode(kp.sign(f"nirium-audit-v1:{hash}".encode())).decode()

anchor = await agent.anchor_audit_record(
    hash=hash,
    tag="invoice-batch-jul",
    agent={"key": kp.public_key, "signature": signature},
)
print(anchor["cid"], anchor["attestedBy"])
```

Or let the SDK sign: `signer=kp` does the same and raises if the node does not confirm the key in `attestedBy`. The full flow, sign, anchor and verify:

```python
import asyncio, os
from nirium import Agent
from stellar_sdk import Keypair

async def main():
    kp = Keypair.from_secret(os.environ["AGENT_SECRET"])   # signs here, never sent
    agent = Agent(api_url="https://nirium-agent.fly.dev")   # testnet, no API key needed
    anchor = await agent.anchor_audit_record(
        record={"order": "A-12", "amount": "0.05"}, signer=kp, signer_id="my-agent",
    )
    print(anchor["cid"], anchor["attestedBy"])

asyncio.run(main())
```

```bash
npx nirium-cli verify <cid> --require-signature --json   # "ok": true, "signatureStatus": "valid"
```

To sign in one place and anchor in another, `attest_audit_record(kp, record=...)` returns the `agent` block and `audit_content_sha256(record=...)` the hash it covers.

The signature proves that the holder of that key declared this exact content. It does not prove that the content is true, who is behind the key, or when it was signed; `signer_id` is a label the signature does not cover.

Put amounts in a `record` as strings (`"0.05"`), not floats, and the same for integers beyond 2^53 - 1: the node hashes the record the way JavaScript writes it, and JavaScript writes those differently, so the SDK refuses them.

### Post-quantum signature

A receipt is kept for years, and its ed25519 signature is what a large quantum computer could forge one day. You can add a second signature over the same statement with ML-DSA-65 (NIST FIPS 204). It protects the receipt only: the payment is still signed with your account's ed25519 key.

```bash
pip install "nirium[pq]"
```

```python
from nirium import pq_keygen, pq_key_registration_operation, check_pq_key_registration

pq = pq_keygen()        # keep pq.seed (32 bytes) secret: pq_keygen(seed) rebuilds the key
# once: add pq_key_registration_operation(pq.public_key) to a transaction your account signs and sends

anchor = await agent.anchor_audit_record(record={"order": "A-12"}, signer=kp, pq_signer=pq)
anchor["pqAttested"]    # True; the call raises if the node does not confirm it
await check_pq_key_registration(kp.public_key, pq.public_key)   # {"status": "first", ...}
```

The second signature counts only if your account registered the key (manage_data `nirium-pq-v1` = sha-256 of the key) before the receipt, and only the account's **first** registration counts: anyone holding the ed25519 key could add another one later. Register once and keep the seed. The same seed gives the same key as `nirium pq keygen` (CLI) and `pqKeygen` (TypeScript), and `npx nirium-cli verify <cid> --require-pq` checks both signatures and the registration.

### Keep your own copy

The receipt lives on IPFS only while someone pins it. `anchor_audit_record()` returns the exact `document` that was pinned (nodes deployed after 21 Nov 2026); save it, and `receipt_cid()` shows any time that your copy is the original. If IPFS ever loses it, add the same bytes again (`ipfs add --cid-version=0`) and you get the same CID.

```python
import json
from nirium import receipt_cid

anchor = await agent.anchor_audit_record(hash=hash, tag="invoice-batch-jul")
if "document" in anchor:
    data = json.dumps(anchor["document"], separators=(",", ":"), ensure_ascii=False).encode()
    open("receipt.json", "wb").write(data)          # exactly what was pinned
    assert receipt_cid(open("receipt.json", "rb").read()) == anchor["cid"]
```

### Verify any receipt, without trusting Nirium

```bash
npx nirium-cli verify <cid> --hash <64-hex-sha256>
```

`nirium verify` fetches the document from IPFS, recomputes the hash and checks the ed25519 signature against the declared Stellar key. You can also paste a CID at [nirium.xyz/verify](https://nirium.xyz/verify), with no account. More in [docs/verify-audit-cid.md](https://github.com/nirium-protocol/nirium/blob/main/docs/verify-audit-cid.md).

**What a receipt adds over the ledger:** a Stellar payment is already public, so a receipt that only repeats payer, payee and amount proves nothing new; link the transaction instead. Receipts are for what the ledger doesn't hold: policy decisions (including refused payments that were never signed), what a payment was for, off-chain records, and which key declared them. More in the [design FAQ](https://github.com/nirium-protocol/nirium/blob/main/docs/DESIGN-FAQ.md).

## Real-Time Signals (Resilient WebSocket)

The Python SDK includes a hardened, self-healing WebSocket signals client with exponential backoff, randomized jitter, configurable retry caps, automatic deduplication, and typed status/error channels.

> Nirium's hosted signal feed closed on 1 Dec 2026, so there is no Nirium stream to connect to. The client stays for servers of your own that speak the same protocol.

```python
from nirium import Agent, WebSocketMaxRetriesExceeded, WebSocketStatus

agent = Agent(api_url="http://localhost:3002", api_key="...", token="...")   # your own server

# 1. Listen for signals
@agent.on("signal")
async def on_signal(data):
    print(f"Signal received: {data['signal_type']} - {data['data']['details']}")

# 2. Monitor connection status (connecting, connected, reconnecting, disconnected, closed)
@agent.on("status")
def on_status(status: str):
    print(f"WS Status changed to: {status}")

# 3. Handle connection & transport errors
@agent.on("error")
def on_error(err: dict):
    print(f"WS Warning (attempt {err['attempt']}): {err['error']}")

async def start_stream():
    try:
        # Connect with exponential backoff, jitter, and retry limits
        await agent.subscribe(
            max_retries=10,        # Max reconnect attempts (raises WebSocketMaxRetriesExceeded if reached)
            initial_delay=1.0,     # Initial retry backoff in seconds
            max_delay=30.0,        # Max backoff cap in seconds
            backoff_factor=2.0,    # Exponential backoff multiplier
            jitter=0.2,            # Random jitter factor (+/-20%)
            dedupe_size=1000,      # Automatic deduplication buffer size
        )
    except WebSocketMaxRetriesExceeded as e:
        print(f"Fatal connection failure: {e}")

# Graceful shutdown when needed:
# await agent.close()
```

## Authentication

Receipts, reporting and x402 payments need no key. The routes marked "API key" in the [access table](#endpoint-access-model) do; get one at [nirium.xyz/keys](https://nirium.xyz/keys).

```python
agent = Agent(api_url="https://nirium-agent.fly.dev", api_key=os.environ["NIRIUM_API_KEY"])
```

## Payment Protocols

### x402 - Pay-Per-Request
```python
agent.init_x402(
    secret_key="S...",          # Stellar secret key
    network="stellar:testnet"
)

response = await agent.x402_fetch("https://nirium-agent.fly.dev/api/v1/premium/market")
```

**Spending limits (0.12.0).** `x402_fetch()` pays only what the 402 offers on the network you configured; it never falls back to another network (`X402NetworkMismatchError`). It pays USDC up to **$1** per request by default, like the TypeScript SDK. Anything above the cap, or in another asset, is refused before signing (`X402SpendCapError`) unless you raise the cap or decide case by case:

```python
agent.init_x402(secret_key="S...", network="stellar:pubnet", max_amount_per_payment="$5")

def approve(req):  # sync or async; receives url, network, asset, payTo, amount, reason
    return req["payTo"] in MY_TRUSTED_SELLERS

agent.init_x402(secret_key="S...", network="stellar:pubnet", approve=approve)
```

Why the default stays low: an agent pays whatever a server's 402 asks for, so a low cap limits the damage from a mispriced or malicious endpoint. `NiriumX402Tool` accepts the same `max_amount_per_payment` and `approve` options.

#### Pre-sign policy hook

Pass `policy` to `init_x402()` and every `x402_fetch()` asks your policy before anything is signed. The question is asked before signing, so the policy sees exactly what would be signed: amount, destination, asset, resource URL, and network.

The policy can be a simple callable (sync or async) or an object implementing `evaluate(ctx)`:

```python
import time
from nirium import Agent, X402PolicyError

async def policy(ctx):
    # ctx provides amount, asset, payee, resource, network, contextHash, etc.
    if int(ctx.amount) <= 1_000_000:  # 0.1 USDC
        return {
            "decision": "ALLOW",
            "contextHash": ctx.contextHash,
            "policyVersion": "v1",
            "expiresAt": (time.time() + 2) * 1000,
        }
    return {"decision": "DENY", "reason": "over limit"}

agent = Agent()
agent.init_x402(
    secret_key="S...",
    network="stellar:pubnet",
    policy=policy,
    current_version=lambda ctx: "v1",  # optional: source of current policy version
)

try:
    res = await agent.x402_fetch(url)
except X402PolicyError as e:
    print(e.outcome)  # 'DENY', 'WAIT', 'STALE', 'EXPIRED', 'TIMEOUT', 'ENGINE_ERROR', ...
```

Only an `ALLOW` reaches the signer. Everything else signs nothing: `DENY`, `WAIT`, an unhandled exception (fails closed), no answer before the deadline (`policy_timeout_ms`, default 5000 ms, never more than half the payment's `maxTimeoutSeconds`), a malformed answer, or an `ALLOW` past its `expiresAt`. Without `policy`, `x402_fetch()` behaves exactly as before.

**Stale ALLOW.** With `current_version` set, it is read after the `ALLOW` and right before signing, and the `ALLOW` signs only if its `policyVersion` matches. A rejected, empty or late read signs nothing. This check narrows the window to the step between the read and the signer call.

**Refuse a payee that looks like a known one.** Address poisoning: an attacker sends dust from an address with the same first and last characters as one your wallet already paid, and waits for it to be copied from the history. `with_payee_lookalike_check(policy, known_payees)` answers `DENY` before anything is signed when the payee has the same first and last 4 characters as a known one but is a different address. The reason starts with `payee.lookalike` and names the address it imitates.

```python
from nirium import find_lookalike_payee, with_payee_lookalike_check

agent.init_x402(
    secret_key="S...",
    policy=with_payee_lookalike_check(policy, ["GA22MHPW...", "GAZ3P265..."]),  # full addresses
)

find_lookalike_payee(pay_to, known_payees)           # the address it imitates, or None
find_lookalike_payee(pay_to, known_payees, chars=6)  # match 6 characters at each end
```

It runs before your policy and reads `known_payees` once; if your list grows, call `find_lookalike_payee` inside your own policy. It is not an allowlist: an address that resembles no known payee goes on to your policy, and a match on only one end does not count.

**Refuse an asset or network you did not expect.** Anyone can issue a token whose symbol is USDC, so check the contract address, not the name. `with_expected_asset_check(policy, expected)` answers `DENY` before anything is signed when the `(network, asset contract)` pair is not on your list: `asset.unexpected` for another contract, `network.unexpected` for a network with nothing on the list.

```python
from nirium import USDC_TESTNET, with_expected_asset_check

agent.init_x402(
    secret_key="S...",
    policy=with_expected_asset_check(policy, [USDC_TESTNET]),  # testnet USDC and nothing else
)
```

Without a list it accepts USDC on testnet **and** on mainnet. For another token add `("stellar:pubnet", "C...")`. `find_unexpected_asset(network, asset, expected)` is the check on its own. `x402_fetch` already refuses a network other than the one in `init_x402()`, and any asset but USDC unless `approve` says yes; this rule still applies after that yes.

**What this does not do.** It is a check on the agent side, not account-level enforcement: code in the same process that holds the raw secret key can still sign directly, and nothing on-chain enforces the policy. It does not solve pending-capacity reservation (concurrent requests that observe the same remaining capacity): two calls evaluated at the same time can each fit a limit that together they exceed, and an aggregate cap must be held by your policy store.

### LangChain tool - pay x402 from any agent

`NiriumX402Tool` is a LangChain `BaseTool` that wraps the same `init_x402` / `x402_fetch` client. A ReAct-style agent can pay a protected Stellar endpoint as a normal tool call. The Stellar secret is constructor/env configuration only: it never appears in the tool description, args schema, error text, or return value.

```python
import os
from langchain.agents import create_agent
from nirium import NiriumX402Tool

tool = NiriumX402Tool(
    secret_key=os.environ["STELLAR_SECRET_KEY"],  # or set the env var and omit this
    network="stellar:testnet",
)

agent = create_agent(model="gpt-4o-mini", tools=[tool])
result = agent.invoke({
    "messages": [{
        "role": "user",
        "content": "Fetch https://nirium-agent.fly.dev/api/v1/premium/market",
    }]
})
```

Environment variables: `STELLAR_SECRET_KEY` (or `STELLAR_TESTNET_SECRET_KEY`), optional `NIRIUM_X402_NETWORK` (default `stellar:testnet`).

Runnable example: [`examples/langchain-x402-agent`](../../examples/langchain-x402-agent).

### MPP Charge: does not work in this version

`init_mpp()` and `mpp_fetch()` in nirium 0.11.0 and later (this version included) cannot pay an MPP Charge server. `mpp_fetch()` raises `ValueError: This is not a valid account:` before sending anything, because it:

- reads the payment challenge from the JSON body of the `402`, but MPP sends it in the `WWW-Authenticate` header;
- builds a classic Stellar payment, where MPP Charge needs a Soroban SAC transfer;
- sends its proof in an `X-PAYMENT` header, where MPP uses `Authorization: Payment`.

This is not fixed in the version published today. Use x402 (`init_x402()` / `x402_fetch()`) for paid endpoints. The TypeScript package has an MPP Charge client (experimental, see its README): Nirium's hosted testnet `/api/v1/mpp/*` endpoint accepted its payments on 15 October 2026, in `pull` and `push` mode (mainnet not tested). That does not change this Python version, which still cannot pay.

### Endpoint Access Model

| Access | Endpoints |
|---|---|
| **Public** (no key) | `audit/log` and `audit/info` (receipts), `reporting/*`, `nodes`, `tickers`, `stats/global`, `loop/status`, `/health` |
| **Protected** (API key) | `market`, `loop/stop\|scan`, `subscriptions`, `webhooks` |
| **Closed** (`410`) | `execute`, `loop/start`, `signals/recent`, `skills`, `strategies`. The hosted `/ws/signals` stream closed on 1 Dec 2026 |
| **x402 Premium** | `/api/v1/premium/market` ($0.05 USDC), paid on both networks. `/premium/signals` and `/premium/execute` were closed on 1 Dec 2026 and answer `410` without charging. |
| **MPP Charge** | `/api/v1/mpp/market` (`/mpp/signals` closed on 1 Dec 2026; testnet verified with the TypeScript client on 15 Oct 2026, mainnet untested; `mpp_fetch()` does not work in this version) |

## Treasury and Payouts (discontinued)

Treasury and Payouts were tested only with the team's own funds and discontinued on 30 Nov 2026. The methods are still in this package, but the node no longer builds, signs or sends anything for them (it answers `410`).

## API Coverage

| Category | Methods |
|---|---|
| Health | `ping()`, `health()`, `system_health()` |
| Execution (closed with Treasury, 30 Nov 2026; deprecated, the node answers 410) | `execute()`, `execute_demo()` |
| Market | `get_tickers()`, `get_market()`, `get_stats()`, `get_loop_status()`, `start_loop()` (deprecated, 410), `stop_loop()`, `trigger_scan()` |
| Signals (the hosted signal feed closed on 1 Dec 2026) | `create_subscription()`, `get_subscriptions()`, `delete_subscription()`, `get_subscription_stats()`, `get_recent_signals()` (deprecated, 410) |
| Skills and strategies (closed with Treasury; the lists answer `410` since 24 Dec 2026) | `get_skills()`, `install_skill()`, `uninstall_skill()`, `get_skill_marketplace()`, `execute_skill_action()`, `get_strategies()` |
| Webhooks | `register_webhook()`, `get_webhooks()`, `delete_webhook()`, `test_webhook()` |
| Auth | `get_auth_token()`, `create_auth_key()`, `get_auth_keys()`, `revoke_auth_key()` |
| Revenue | `get_revenue()`, `get_info()` |
| Nodes | `get_nodes()` |
| Payouts (discontinued 30 Nov 2026; the first four are deprecated, 410) | `create_payout_run()`, `submit_payout()`, `onboard_payout_recipient()`, `submit_payout_onboard()`, `get_payout_runs()`, `get_payout_terms()`, `get_payout_info()` |
| Treasury (discontinued 30 Nov 2026; deploy, deposit and the rebalance methods are deprecated, 410) | `get_treasury_info()`, `get_treasury_vault()`, `get_treasury_vaults()`, `get_treasury_strategy_asset()`, `deploy_treasury_vault()`, `deposit_to_treasury_vault()`, `withdraw_from_treasury_vault()`, `set_treasury_rebalance_manager()`, `build_treasury_rebalance()`, `propose_treasury_rebalance()`, `execute_treasury_rebalance()`, `submit_treasury_tx()` |
| Audit Trail | `anchor_audit_record()`, `get_audit_info()`, `audit_content_sha256()`, `attest_audit_record()`, `receipt_cid()` |
| Post-quantum (`nirium[pq]`) | `pq_keygen()`, `attest_pq()`, `verify_pq()`, `pq_key_id()`, `pq_key_registration_operation()`, `check_pq_key_registration()`, `find_first_pq_key_registration()` |
| Reporting | `get_reporting_summary()`, `get_reporting_export()` |
| Admin | `configure_llm()` |
| WebSocket | `subscribe()`, `on()` decorator |
| x402 Payments | `init_x402()`, `x402_fetch()`; functions, not `Agent` methods: `with_payee_lookalike_check()`, `find_lookalike_payee()` |
| LangChain | `NiriumX402Tool`, `create_nirium_x402_tool()` |
| MPP Charge (does not work in this version, see above) | `init_mpp()`, `mpp_fetch()` |

## Requirements

- Python >= 3.10
- aiohttp >= 3.9.0
- websockets >= 13.0
- langchain-core >= 0.3.0 (only for `nirium[langchain]`)

## Links

- [Documentation](https://nirium.xyz/docs)
- [Build examples](https://nirium.xyz/build)
- [Verify a receipt](https://nirium.xyz/verify)
- [MCP Server Integration](https://github.com/nirium-protocol/nirium/tree/main/packages/mcp)
- [GitHub](https://github.com/nirium-protocol/nirium)

## License

Apache 2.0 - Nirium Protocol. You can use, change and share this code and its docs. When you share them, changed or not, keep the license and the credit in [NOTICE](https://github.com/nirium-protocol/nirium/blob/main/NOTICE).
