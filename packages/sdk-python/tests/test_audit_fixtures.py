"""The Python signing helpers against the repo's signed receipts, with no network (#525).

Two sources, both read from where the other packages test them, so they cannot drift:

- ``packages/cli/test/fixtures/verify``: what `nirium verify` accepts and refuses. Their seed is not
  published, so Python cannot sign them again. The stored signature must verify over the exact
  statement Python builds, with the key in the receipt.
- ``vectors/receipts``: signed by the TypeScript SDK with a test key whose seed is public on purpose.
  ed25519 is deterministic, so Python must produce the same signature, byte for byte.
"""

import base64
import hashlib
import json
from pathlib import Path

import pytest
from stellar_sdk import Keypair
from stellar_sdk.exceptions import BadSignatureError

from nirium import attest_audit_record, audit_content_sha256
from nirium.audit import audit_statement

REPO = Path(__file__).resolve().parents[3]
VERIFY = REPO / "packages" / "cli" / "test" / "fixtures" / "verify"
VECTORS = REPO / "vectors" / "receipts"

# Each of these two breaks the signature itself, so signing again must NOT give the stored one.
BROKEN_SIGNATURE = {"p14-record-changed-after-signing", "p15-signed-by-another-key"}
VECTOR_IDS = sorted(p.stem for p in VECTORS.glob("*.json"))


def fixture(name):
    return json.loads((VERIFY / f"{name}.json").read_text(encoding="utf-8"))


def vector(name):
    return json.loads((VECTORS / f"{name}.json").read_text(encoding="utf-8"))["doc"]


def content_of(doc):
    """What the caller passed when the receipt was anchored: its record, or only a hash."""
    return {"record": doc["record"]} if "record" in doc else {"hash": doc["content_sha256"]}


def signature_bytes(signature):
    return bytes.fromhex(signature) if len(signature) == 128 else base64.b64decode(signature)


def check_stored_signature(doc):
    statement = audit_statement(audit_content_sha256(**content_of(doc)))
    Keypair.from_public_key(doc["agent"]["key"]).verify(
        statement.encode("utf-8"), signature_bytes(doc["agent"]["signature"])
    )
    return statement


# --- packages/cli/test/fixtures/verify ------------------------------------------------------------

def test_record_fixture_has_the_content_sha256_python_computes():
    doc = fixture("record")
    assert audit_content_sha256(record=doc["record"]) == doc["content_sha256"]


def test_hash_only_fixture_has_the_sha256_of_its_evidence_file():
    digest = hashlib.sha256((VERIFY / "evidence.txt").read_bytes()).hexdigest()
    expected = fixture("hash-only-base64")["content_sha256"]
    assert audit_content_sha256(hash=digest) == expected
    assert audit_content_sha256(hash=f"sha-256:{digest.upper()}") == expected


@pytest.mark.parametrize("name", ["record", "hash-only-base64", "hash-only-hex", "mainnet-QmZDVSxE"])
def test_stored_signature_verifies_over_the_statement_python_builds(name):
    doc = fixture(name)
    assert check_stored_signature(doc) == doc["agent"]["statement"]


@pytest.mark.parametrize("name", ["record-tampered", "hash-only-tampered", "hash-only-other-key"])
def test_tampered_or_foreign_signature_does_not_verify(name):
    with pytest.raises(BadSignatureError):
        check_stored_signature(fixture(name))


# --- vectors/receipts -----------------------------------------------------------------------------

@pytest.fixture(scope="module")
def payer():
    return Keypair.from_raw_ed25519_seed(hashlib.sha256(b"nirium receipt vectors: payer").digest())


def test_the_vectors_are_there():
    assert BROKEN_SIGNATURE < set(VECTOR_IDS)


@pytest.mark.parametrize("name", [v for v in VECTOR_IDS if v not in BROKEN_SIGNATURE])
def test_python_produces_the_same_hash_and_signature_as_the_typescript_sdk(payer, name):
    doc = vector(name)
    assert audit_content_sha256(record=doc["record"]) == doc["content_sha256"]
    assert attest_audit_record(payer, record=doc["record"]) == {
        "key": doc["agent"]["key"],
        "signature": doc["agent"]["signature"],
    }


@pytest.mark.parametrize("name", sorted(BROKEN_SIGNATURE))
def test_a_vector_with_a_broken_signature_is_not_reproduced(payer, name):
    doc = vector(name)
    assert attest_audit_record(payer, record=doc["record"])["signature"] != doc["agent"]["signature"]
