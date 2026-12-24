"""Sign an Audit Trail receipt: the content hash and the ed25519 attestation the node checks.

The node signs and checks the statement ``nirium-audit-v1:<content_sha256>``, where
``content_sha256`` is the ``hash`` you anchor (``sha-256:`` prefix optional, lowercased) or, for a
``record``, sha-256 of the record as JavaScript's ``JSON.stringify`` writes it. Same rules as the
TypeScript SDK's ``auditContentSha256()`` and ``attestAuditRecord()``.

What the signature proves: whoever holds that Stellar key declared this exact content.
What it does not prove: that the content is true, who the person or company behind the key is, or
when it was signed. It is not notarization.
"""

from __future__ import annotations

import base64
import hashlib
import json
import re
from typing import Any, Dict, Optional

_HEX64 = re.compile(r"^[0-9a-f]{64}$")
_JS_MAX_SAFE_INTEGER = 2**53 - 1


def _check_json_like_js(value: Any, path: str = "record") -> None:
    """Python and JavaScript write some floats differently (1.0 vs 1, 1e-05 vs 0.00001).

    A hash that differs from the node's means a signature the node rejects, so floats are refused:
    put amounts in the record as strings ("0.05"), as the examples do. Integers beyond 2**53 - 1 are
    refused for the same reason: the node reads 9007199254740993 as 9007199254740992.
    """
    if isinstance(value, bool) or value is None or isinstance(value, str):
        return
    if isinstance(value, int):
        if abs(value) > _JS_MAX_SAFE_INTEGER:
            raise ValueError(
                f"{path} holds the integer {value}, beyond 2**53 - 1: write it as a string, "
                "so the hash here matches the node's (JavaScript rounds integers that large)"
            )
        return
    if isinstance(value, float):
        raise ValueError(
            f"{path} holds the float {value!r}: write numbers as strings (\"0.05\") or integers, "
            "so the hash here matches the node's (JavaScript writes some floats differently)"
        )
    if isinstance(value, dict):
        for k, v in value.items():
            if not isinstance(k, str):
                raise ValueError(f"{path} has a non-string key {k!r}")
            _check_json_like_js(v, f"{path}.{k}")
        return
    if isinstance(value, (list, tuple)):
        for i, v in enumerate(value):
            _check_json_like_js(v, f"{path}[{i}]")
        return
    raise ValueError(f"{path} holds a {type(value).__name__}, which is not JSON")


def _is_array_index(key: str) -> bool:
    # JavaScript lists "array index" keys first, ascending: canonical integers 0 .. 2**32 - 2.
    return key.isdigit() and (key == "0" or not key.startswith("0")) and int(key) <= 2**32 - 2 and key.isascii()


def _js_key_order(value: Any) -> Any:
    """Reorder dict keys the way a JavaScript object keeps them, so JSON.stringify and this agree."""
    if isinstance(value, dict):
        idx = sorted((k for k in value if _is_array_index(k)), key=int)
        rest = [k for k in value if not _is_array_index(k)]
        return {k: _js_key_order(value[k]) for k in idx + rest}
    if isinstance(value, (list, tuple)):
        return [_js_key_order(v) for v in value]
    return value


def audit_content_sha256(hash: Optional[str] = None, record: Optional[Dict[str, Any]] = None) -> str:
    """The ``content_sha256`` the node computes for this anchor (hex, 64 chars).

    With ``hash``, that hash without its ``sha-256:`` prefix, lowercased. With ``record``, sha-256 of
    the record as ``JSON.stringify`` writes it. Raises ``ValueError`` for a number JavaScript would
    write differently (any float, or an integer beyond 2**53 - 1): pass it as a string.
    """
    if isinstance(hash, str):
        h = re.sub(r"^sha-?256:", "", hash, flags=re.IGNORECASE).lower()
        if not _HEX64.match(h):
            raise ValueError("hash must be 64 hex chars (sha-256), optionally prefixed with 'sha-256:'")
        return h
    if isinstance(record, dict):
        _check_json_like_js(record)
        text = json.dumps(_js_key_order(record), separators=(",", ":"), ensure_ascii=False, allow_nan=False)
        return hashlib.sha256(text.encode("utf-8")).hexdigest()
    raise ValueError("audit_content_sha256: provide `hash` or `record`")


def audit_statement(content_sha256: str) -> str:
    if not isinstance(content_sha256, str) or not _HEX64.match(content_sha256.lower()):
        raise ValueError("content_sha256 must be 64 hex chars")
    return "nirium-audit-v1:" + content_sha256.lower()


def attest_audit_record(
    signer: Any,
    hash: Optional[str] = None,
    record: Optional[Dict[str, Any]] = None,
    agent_id: Optional[str] = None,
) -> Dict[str, str]:
    """Sign ``nirium-audit-v1:<content_sha256>`` with a ``stellar_sdk.Keypair`` (ed25519).

    Returns the ``agent`` block for ``anchor_audit_record``. Only the public key and the signature
    leave this process.

    The signature proves that the holder of this key declared this exact content: change one byte and
    it no longer verifies. It does not prove that the content is true, who is behind the key, or when
    it was signed, and ``agent_id`` is a label outside the signed statement, so nothing vouches for it.
    """
    statement = audit_statement(audit_content_sha256(hash=hash, record=record))
    signature = base64.b64encode(bytes(signer.sign(statement.encode("utf-8")))).decode("ascii")
    agent: Dict[str, str] = {"key": signer.public_key, "signature": signature}
    if agent_id:
        if len(agent_id) > 64:
            raise ValueError("agent_id is at most 64 characters")
        agent["id"] = agent_id
    return agent
