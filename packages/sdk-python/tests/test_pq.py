"""Post-quantum receipts and the content hash: parity with the TypeScript SDK and the node.

The record hashes below come from Node's JSON.stringify (the node's own rule), so a mismatch here
means a signature the node would reject. The pq fixture is a real Stellar mainnet receipt
(QmS3gaAi..., 4 Dec 2026), the same one the chain packages test against.
"""

import base64
import json
from pathlib import Path

import pytest
from aiohttp import web
from stellar_sdk import Keypair

from nirium import (
    Agent,
    attest_audit_record,
    attest_pq,
    audit_content_sha256,
    check_pq_key_registration,
    pq_key_id,
    pq_key_registration_operation,
    pq_keygen,
    verify_pq,
)

FIXTURE = Path(__file__).resolve().parent / "fixtures" / "stellar-mainnet-pq-QmS3gaAi.json"
SEED = "ab" * 32
SHA = "c" * 64


# --- content hash: same as JSON.stringify -----------------------------------------------------

@pytest.mark.parametrize(
    "record,expected",
    [
        ({"order": "A-12", "amount": "0.05", "asset": "USDC", "approvedBy": "policy-v1"},
         "7396b97fca7f790b44f92e3f3aca7c9f5b1f5d9e54e044b198ae169c8fc9e6ce"),
        # JavaScript puts integer-like keys first, ascending; "01" is not one.
        ({"b": 1, "2": 2, "a": {"10": "x", "9": "y", "z": [1, "ñ", {"0": True}]}, "01": "keep", "n": None},
         "d656f99b116f533581ad2fc3a4cebf6d802fe9d4380bf6dc17c3d4e7f5c0fabc"),
        ({"emoji": "payé 🚀", "ctl": "a\nb\t\u0001\u001f", "q": "\"/\\", "big": 9007199254740991, "neg": -3},
         "1f33fa344d11a29bd66e496cefe2a3cd9ae458d536d9b1e726428280202a3a1b"),
    ],
)
def test_record_hash_matches_json_stringify(record, expected):
    assert audit_content_sha256(record=record) == expected


def test_hash_is_normalized_like_the_node():
    assert audit_content_sha256(hash="sha-256:" + "AB" * 32) == "ab" * 32


def test_floats_are_refused_because_javascript_writes_some_differently():
    with pytest.raises(ValueError, match="float"):
        audit_content_sha256(record={"amount": 1.0})


@pytest.mark.parametrize("n", [2**53, -(2**53), 12345678901234567890, 10**21])
def test_integers_javascript_would_round_are_refused(n):
    with pytest.raises(ValueError, match=r"record\.items\[0\]\.n holds the integer"):
        audit_content_sha256(record={"items": [{"n": n}]})


def test_the_largest_safe_integers_are_accepted():
    # sha-256 of {"max":9007199254740991,"min":-9007199254740991}, from Node's JSON.stringify
    assert audit_content_sha256(record={"max": 2**53 - 1, "min": -(2**53 - 1)}) == "63546eb60913dcb1cdd5118f7bf4885beed344af930c8a9d5f38fad243fd4819"


# --- ed25519 attestation ------------------------------------------------------------------------

def test_attest_audit_record_signs_the_statement_the_node_checks():
    kp = Keypair.random()
    rec = {"order": "A-12"}
    agent = attest_audit_record(kp, record=rec, agent_id="my-agent")
    statement = ("nirium-audit-v1:" + audit_content_sha256(record=rec)).encode()
    kp.verify(statement, base64.b64decode(agent["signature"]))  # raises if invalid
    assert agent["key"] == kp.public_key and agent["id"] == "my-agent"


# --- ML-DSA-65 ------------------------------------------------------------------------------------

def test_same_seed_same_key_sizes_match_fips_204():
    a, b = pq_keygen(SEED), pq_keygen(bytes.fromhex(SEED))
    assert a.public_key == b.public_key and len(a.public_key) == 1952
    assert len(base64.b64decode(attest_pq(SHA, a)["signature"])) == 3309


def test_a_fresh_signature_verifies_and_tampering_fails():
    k = pq_keygen()
    pq = attest_pq(SHA, k)
    assert verify_pq(pq, SHA) == {"ok": True}
    assert verify_pq(pq, "1" * 64)["ok"] is False
    sig = bytearray(base64.b64decode(pq["signature"]))
    sig[100] ^= 1
    assert verify_pq({**pq, "signature": base64.b64encode(bytes(sig)).decode()}, SHA)["ok"] is False
    other = pq_keygen()
    assert verify_pq({**pq, "key": base64.b64encode(other.public_key).decode()}, SHA)["ok"] is False


def test_malformed_blocks_get_a_reason_never_an_exception():
    assert verify_pq(None, SHA)["ok"] is False
    assert verify_pq({"alg": "ml-dsa-44", "key": "AA==", "signature": "AA=="}, SHA)["ok"] is False
    assert "1952 bytes" in verify_pq({"alg": "ml-dsa-65", "key": "AA==", "signature": "AA=="}, SHA)["error"]
    assert "base64" in verify_pq({"alg": "ml-dsa-65", "key": "not base64!", "signature": "AA=="}, SHA)["error"]


def test_base64_padding_is_read_like_the_node_and_the_typescript_sdk():
    pq = attest_pq(SHA, pq_keygen(SEED))
    assert pq["key"].endswith("=")
    assert verify_pq({**pq, "key": pq["key"].rstrip("=")}, SHA) == {"ok": True}
    assert verify_pq({**pq, "signature": pq["signature"] + "="}, SHA) == {"ok": True}
    for bad in (pq["key"] + "\n", pq["key"].rstrip("=") + "\n", "=", "", [pq["key"]], 7, None):
        assert verify_pq({**pq, "key": bad}, SHA)["ok"] is False


def test_a_real_stellar_mainnet_receipt_verifies_here():
    f = json.loads(FIXTURE.read_text(encoding="utf-8"))
    assert verify_pq(f["pq"], f["content_sha256"]) == {"ok": True}
    # The key id the mainnet account registered (manage_data nirium-pq-v1) on 4 Dec 2026.
    assert pq_key_id(f["pq"]["key"]) == "67b0250704a5f9127f2aa9724eecff3b9ff93dd7915db3210a249542fc9a14b1"


def test_registration_operation_is_manage_data_with_the_key_id():
    k = pq_keygen(SEED)
    op = pq_key_registration_operation(k.public_key)
    assert op.data_name == "nirium-pq-v1"
    assert op.data_value == bytes.fromhex(pq_key_id(k.public_key))


# --- first-key rule against a fake Horizon --------------------------------------------------------

async def _horizon(records, body=None):
    app = web.Application()

    async def ops(request):
        if request.match_info["account"] == "G" + "A" * 55:
            return web.json_response({"status": 404}, status=404)
        return web.json_response(body or {"_embedded": {"records": records}, "_links": {}})

    app.router.add_get("/accounts/{account}/operations", ops)
    runner = web.AppRunner(app)
    await runner.setup()
    site = web.TCPSite(runner, "127.0.0.1", 0)
    await site.start()
    port = site._server.sockets[0].getsockname()[1]
    return runner, f"http://127.0.0.1:{port}"


def _op(account, key_id_hex, **kw):
    return {"type": "manage_data", "name": "nirium-pq-v1", "value": base64.b64encode(bytes.fromhex(key_id_hex)).decode(),
            "transaction_successful": True, "source_account": account, "transaction_hash": "e" * 64,
            "created_at": "2026-12-08T00:00:00Z", **kw}


async def test_first_key_rule():
    k, acct = pq_keygen(SEED), Keypair.random().public_key
    other = "ff" * 32
    runner, url = await _horizon([
        _op(acct, other, transaction_successful=False),     # failed tx: skipped
        _op(Keypair.random().public_key, other),            # another account: skipped
        _op(acct, pq_key_id(k.public_key)),                 # the first real one
        _op(acct, other),                                   # later: does not count
    ])
    try:
        r = await check_pq_key_registration(acct, k.public_key, horizon_url=url)
        assert r["status"] == "first"
        r2 = await check_pq_key_registration(acct, pq_keygen().public_key, horizon_url=url)
        assert r2["status"] == "not-first"
        r3 = await check_pq_key_registration("G" + "A" * 55, k.public_key, horizon_url=url)
        assert r3["status"] == "not-registered"
    finally:
        await runner.cleanup()


async def test_an_incomplete_answer_raises_instead_of_saying_not_registered():
    acct, k = Keypair.random().public_key, pq_keygen(SEED)
    full_page = {"_embedded": {"records": [{"type": "payment"}] * 200}, "_links": {}}
    for body in ({"status": 200}, {"_embedded": {"records": {}}}, [1], full_page):
        runner, url = await _horizon([], body)
        try:
            with pytest.raises(RuntimeError, match="without a list of operations|longer than"):
                await check_pq_key_registration(acct, k.public_key, horizon_url=url)
        finally:
            await runner.cleanup()


# --- anchor_audit_record(signer, pq_signer) ---------------------------------------------------------

async def test_anchor_signs_both_and_requires_the_node_to_confirm(monkeypatch):
    kp, pq = Keypair.random(), pq_keygen(SEED)
    sent = {}

    async def fake_post(self, path, payload=None, extra_headers=None):
        sent.update(payload)
        return {"cid": "QmPq", "attestedBy": payload["agent"]["key"], "pqAttested": True}

    monkeypatch.setattr(Agent, "_post", fake_post)
    agent = Agent(api_url="http://agent.test")
    out = await agent.anchor_audit_record(record={"order": "A-12"}, signer=kp, signer_id="py", pq_signer=pq)
    assert out["pqAttested"] is True
    assert sent["agent"]["key"] == kp.public_key and sent["pq"]["alg"] == "ml-dsa-65"
    assert verify_pq(sent["pq"], audit_content_sha256(record={"order": "A-12"})) == {"ok": True}
    assert SEED not in json.dumps(sent)


async def test_anchor_fails_without_pq_attested(monkeypatch):
    async def fake_post(self, path, payload=None, extra_headers=None):
        return {"cid": "QmX", "attestedBy": payload["agent"]["key"]}

    monkeypatch.setattr(Agent, "_post", fake_post)
    agent = Agent(api_url="http://agent.test")
    with pytest.raises(RuntimeError, match="post-quantum"):
        await agent.anchor_audit_record(hash=SHA, signer=Keypair.random(), pq_signer=pq_keygen())


async def test_pq_without_an_ed25519_signature_sends_nothing(monkeypatch):
    called = False

    async def fake_post(self, path, payload=None, extra_headers=None):
        nonlocal called
        called = True
        return {}

    monkeypatch.setattr(Agent, "_post", fake_post)
    agent = Agent(api_url="http://agent.test")
    with pytest.raises(ValueError, match="ed25519"):
        await agent.anchor_audit_record(hash=SHA, pq_signer=pq_keygen())
    assert called is False
