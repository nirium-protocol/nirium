"""Post-quantum signature for Audit Trail receipts (ML-DSA-65, NIST FIPS 204).

A receipt is kept for years, and its ed25519 signature is what a large quantum computer could
forge one day. ``attest_pq`` adds a second signature, ML-DSA-65 (pure, empty context), over the
same ``nirium-audit-v1:<content_sha256>`` statement. Same format as the TypeScript SDK (``nirium``
on npm), the CLI and the chain packages: one key and one statement work everywhere.

The signature only says something about the signer if the signer's own Stellar account registered
sha-256 of the key (``manage_data nirium-pq-v1``) before the receipt, and only the account's FIRST
registration counts. It protects the receipt, not the payment.

Needs ``pip install "nirium[pq]"`` (``cryptography`` 51 or newer, whose wheels ship ML-DSA).
"""

from __future__ import annotations

import base64
import hashlib
import os
import re
from dataclasses import dataclass, field
from typing import Any, Dict, Optional, Union

from .audit import audit_statement

PQ_ALG = "ml-dsa-65"
PQ_REGISTRATION_KEY = "nirium-pq-v1"
PQ_PUBLIC_KEY_BYTES = 1952
PQ_SIGNATURE_BYTES = 3309
SEED_BYTES = 32
_B64 = re.compile(r"^[A-Za-z0-9+/]+={0,2}$")
_G_ADDRESS = re.compile(r"^G[A-Z2-7]{55}$")


def _mldsa():
    try:
        from cryptography.hazmat.primitives.asymmetric import mldsa  # type: ignore
    except ImportError as e:  # pragma: no cover - depends on the environment
        raise ImportError('post-quantum signatures need the extra: pip install "nirium[pq]"') from e
    if not hasattr(mldsa, "MLDSA65PrivateKey"):  # pragma: no cover
        raise ImportError('this cryptography build has no ML-DSA-65: pip install -U "nirium[pq]"')
    return mldsa


def _to_bytes(v: Union[bytes, bytearray, str], label: str) -> bytes:
    if isinstance(v, (bytes, bytearray)):
        return bytes(v)
    # The node, the CLI and the TypeScript SDK read base64 with or without its padding: same verdict here.
    if isinstance(v, str) and _B64.fullmatch(v):
        data = v.rstrip("=")
        return base64.b64decode(data + "=" * (-len(data) % 4))
    raise ValueError(f"{label} must be bytes or base64")


@dataclass(frozen=True)
class PqKeyPair:
    """An ML-DSA-65 key pair. ``seed`` (32 bytes) rebuilds it: keep only the seed, and keep it secret."""

    seed: bytes = field(repr=False)
    public_key: bytes

    def sign(self, message: bytes) -> bytes:
        key = _mldsa().MLDSA65PrivateKey.from_seed_bytes(self.seed)
        return key.sign(message)


def pq_keygen(seed: Optional[Union[bytes, str]] = None) -> PqKeyPair:
    """New ML-DSA-65 key pair, or the one a 32-byte seed (bytes or 64 hex) rebuilds.

    The same seed gives the same key as ``nirium pq keygen`` (CLI) and ``pqKeygen`` (TypeScript).
    """
    if seed is None:
        s = os.urandom(SEED_BYTES)
    elif isinstance(seed, str):
        if not re.fullmatch(r"[0-9a-fA-F]{64}", seed):
            raise ValueError("seed must be 32 bytes or 64 hex chars")
        s = bytes.fromhex(seed)
    else:
        s = bytes(seed)
    if len(s) != SEED_BYTES:
        raise ValueError("seed must be 32 bytes")
    key = _mldsa().MLDSA65PrivateKey.from_seed_bytes(s)
    return PqKeyPair(seed=s, public_key=key.public_key().public_bytes_raw())


def pq_key_id(public_key: Union[bytes, str]) -> str:
    """sha-256 (hex) of the raw ML-DSA-65 public key: the value registered on the account."""
    return hashlib.sha256(_to_bytes(public_key, "public_key")).hexdigest()


def attest_pq(content_sha256: str, keys: PqKeyPair) -> Dict[str, str]:
    """The ``pq`` block: ML-DSA-65 over ``nirium-audit-v1:<content_sha256>``."""
    signature = keys.sign(audit_statement(content_sha256).encode("utf-8"))
    return {
        "alg": PQ_ALG,
        "key": base64.b64encode(keys.public_key).decode("ascii"),
        "signature": base64.b64encode(signature).decode("ascii"),
    }


def verify_pq(pq: Any, content_sha256: str) -> Dict[str, Any]:
    """Checks only the ML-DSA-65 signature of a ``pq`` block. Returns ``{"ok": True}`` or
    ``{"ok": False, "error": "..."}``; never raises for a bad block. It does not say whose key it is:
    use ``check_pq_key_registration`` for that."""
    if not isinstance(pq, dict):
        return {"ok": False, "error": "`pq` must be an object {alg, key, signature}"}
    if pq.get("alg") != PQ_ALG:
        return {"ok": False, "error": f'pq.alg must be "{PQ_ALG}"'}
    try:
        pk = _to_bytes(pq.get("key"), "pq.key")
        sig = _to_bytes(pq.get("signature"), "pq.signature")
        statement = audit_statement(content_sha256)
    except ValueError as e:
        return {"ok": False, "error": str(e)}
    if len(pk) != PQ_PUBLIC_KEY_BYTES:
        return {"ok": False, "error": f"pq.key must be {PQ_PUBLIC_KEY_BYTES} bytes, got {len(pk)}"}
    if len(sig) != PQ_SIGNATURE_BYTES:
        return {"ok": False, "error": f"pq.signature must be {PQ_SIGNATURE_BYTES} bytes, got {len(sig)}"}
    mldsa = _mldsa()
    try:
        mldsa.MLDSA65PublicKey.from_public_bytes(pk).verify(sig, statement.encode("utf-8"))
        return {"ok": True}
    except Exception:
        return {"ok": False, "error": f'pq.signature does not verify over "{statement}"'}


def pq_key_registration_operation(public_key: Union[bytes, str]):
    """The ``manage_data`` operation that registers the key on the payer's own account.

    Add it to a transaction the account signs and pays for, once: only the first key an account
    registers counts. The entry locks one base reserve of the account's XLM until removed.
    """
    from stellar_sdk import ManageData  # type: ignore

    return ManageData(data_name=PQ_REGISTRATION_KEY, data_value=bytes.fromhex(pq_key_id(public_key)))


async def find_first_pq_key_registration(
    account: str,
    horizon_url: str = "https://horizon.stellar.org",
    max_pages: int = 25,
) -> Optional[Dict[str, str]]:
    """The account's first successful ``nirium-pq-v1`` registration, made by the account itself.

    ``{"account", "keyId", "txHash", "registeredAt"}`` or None. Raises if Horizon fails or the history
    is longer than ``max_pages`` pages of 200 operations, because then it cannot tell which was first.
    """
    import aiohttp  # type: ignore

    if not _G_ADDRESS.match(account or ""):
        raise ValueError("account must be a G... address")
    base = horizon_url.rstrip("/")
    url: Optional[str] = f"{base}/accounts/{account}/operations?order=asc&limit=200"
    async with aiohttp.ClientSession() as session:
        for _ in range(max_pages):
            if not url:  # a full page with no next one: the rest was not read
                break
            async with session.get(url) as resp:
                if resp.status == 404:
                    return None
                if resp.status >= 400:
                    raise RuntimeError(f"Horizon {resp.status} for {url}")
                body = await resp.json()
            embedded = body.get("_embedded") if isinstance(body, dict) else None
            records = embedded.get("records") if isinstance(embedded, dict) else None
            # Without the list nothing was read, which is not the same as "not registered".
            if not isinstance(records, list):
                raise RuntimeError(f"Horizon answered without a list of operations for {url}")
            for op in records:
                if (
                    op.get("type") == "manage_data"
                    and op.get("name") == PQ_REGISTRATION_KEY
                    and isinstance(op.get("value"), str)
                    and op.get("value") != ""
                    and op.get("transaction_successful") is not False
                    and op.get("source_account") == account
                ):
                    return {
                        "account": account,
                        "keyId": base64.b64decode(op["value"]).hex(),
                        "txHash": op.get("transaction_hash"),
                        "registeredAt": op.get("created_at"),
                    }
            if len(records) < 200:
                return None
            url = ((body.get("_links") or {}).get("next") or {}).get("href")
    raise RuntimeError(f"history of {account} is longer than {max_pages} pages; cannot tell which key was first")


async def check_pq_key_registration(
    account: str,
    public_key: Union[bytes, str],
    horizon_url: str = "https://horizon.stellar.org",
) -> Dict[str, Any]:
    """``{"status": "first" | "not-first" | "not-registered", "first": registration or None}``."""
    first = await find_first_pq_key_registration(account, horizon_url=horizon_url)
    if not first:
        return {"status": "not-registered", "first": None}
    return {"status": "first" if first["keyId"] == pq_key_id(public_key) else "not-first", "first": first}
