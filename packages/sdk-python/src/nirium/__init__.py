"""Nirium — autonomous treasury and agentic-payments infrastructure for Stellar, x402 (MPP experimental), Python client."""

from typing import TYPE_CHECKING

from .client import (  # type: ignore
    Agent,
    WebSocketMaxRetriesExceeded,
    WebSocketStatus,
    X402NetworkMismatchError,
    X402SpendCapError,
    X402PolicyError,
    X402PolicyContext,
    X402PolicyDecision,
)
from .payee_lookalike import find_lookalike_payee, with_payee_lookalike_check
from .expected_asset import USDC_PUBNET, USDC_TESTNET, find_unexpected_asset, with_expected_asset_check
from .receipts import receipt_cid
from .audit import audit_content_sha256, attest_audit_record
from .pq import (
    PQ_ALG,
    PqKeyPair,
    pq_keygen,
    pq_key_id,
    attest_pq,
    verify_pq,
    pq_key_registration_operation,
    find_first_pq_key_registration,
    check_pq_key_registration,
)

if TYPE_CHECKING:
    from .langchain_tools import NiriumX402Tool, create_nirium_x402_tool

__version__ = "0.15.1"
__all__ = [
    "Agent",
    "WebSocketMaxRetriesExceeded",
    "WebSocketStatus",
    "X402NetworkMismatchError",
    "X402SpendCapError",
    "X402PolicyError",
    "X402PolicyContext",
    "X402PolicyDecision",
    "find_lookalike_payee",
    "with_payee_lookalike_check",
    "USDC_PUBNET",
    "USDC_TESTNET",
    "find_unexpected_asset",
    "with_expected_asset_check",
    "receipt_cid",
    "audit_content_sha256",
    "attest_audit_record",
    "PQ_ALG",
    "PqKeyPair",
    "pq_keygen",
    "pq_key_id",
    "attest_pq",
    "verify_pq",
    "pq_key_registration_operation",
    "find_first_pq_key_registration",
    "check_pq_key_registration",
    "NiriumX402Tool",
    "create_nirium_x402_tool",
]


def __getattr__(name: str):
    if name in {"NiriumX402Tool", "create_nirium_x402_tool"}:
        from .langchain_tools import NiriumX402Tool, create_nirium_x402_tool

        return {
            "NiriumX402Tool": NiriumX402Tool,
            "create_nirium_x402_tool": create_nirium_x402_tool,
        }[name]
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
