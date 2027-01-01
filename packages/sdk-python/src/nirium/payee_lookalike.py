"""Look-alike payees before signing (#526).

Address poisoning: an attacker sends dust from an address with the same first and last characters as
one the wallet already paid, and waits for it to be copied from the history as the next destination.

This is not an allowlist: an address that resembles no known payee passes. Same rules as the
TypeScript SDK's ``findLookalikePayee()`` and ``withPayeeLookalikeCheck()``.
"""

from __future__ import annotations

from typing import Any, Iterable, List, Optional

from stellar_sdk import StrKey

_DEFAULT_CHARS = 4
# A G... or C... address has 56 characters: from 28 on, both ends cover all of it and only the same
# address could match, so the check would never fire.
_MAX_CHARS = 27


def _is_stellar_address(value: Any) -> bool:
    return isinstance(value, str) and (
        StrKey.is_valid_ed25519_public_key(value)
        or StrKey.is_valid_contract(value)
        or StrKey.is_valid_med25519_public_key(value)
    )


def _read_known(known_payees: Iterable[str], chars: int) -> List[str]:
    if isinstance(chars, bool) or not isinstance(chars, int) or not 1 <= chars <= _MAX_CHARS:
        raise ValueError(f"payee look-alike check: chars must be an integer from 1 to {_MAX_CHARS}, got {chars!r}")
    known = list(known_payees)
    for address in known:
        # A shortened or mistyped address would never match anything, silently.
        if not _is_stellar_address(address):
            raise ValueError(f"payee look-alike check: {address!r} is not a full Stellar address")
    return known


def _lookalike_of(pay_to: str, known: List[str], chars: int) -> Optional[str]:
    if pay_to in known:
        return None
    for address in known:
        if address[:chars] == pay_to[:chars] and address[-chars:] == pay_to[-chars:]:
            return address
    return None


def find_lookalike_payee(
    pay_to: str, known_payees: Iterable[str], chars: int = _DEFAULT_CHARS
) -> Optional[str]:
    """Return the known payee that ``pay_to`` imitates, or None.

    An address imitates another when the first and last ``chars`` characters match and the address is
    different. None means ``pay_to`` is itself a known payee or resembles none of them; it does not
    mean the address is trusted.
    """
    return _lookalike_of(pay_to, _read_known(known_payees, chars), chars)


class _PayeeLookalikeCheck:
    def __init__(self, policy: Any, known: List[str], chars: int):
        self._policy = policy
        self._known = known
        self._chars = chars

    def evaluate(self, ctx: Any) -> Any:
        pay_to = ctx["authorization"]["to"]
        imitated = _lookalike_of(pay_to, self._known, self._chars)
        if imitated is not None:
            return {
                "decision": "DENY",
                "reason": f"payee.lookalike: {pay_to} imitates known payee {imitated}",
            }
        evaluate = getattr(self._policy, "evaluate", self._policy)
        return evaluate(ctx)  # may be awaitable: x402_fetch awaits it under the policy deadline

    def __getattr__(self, name: str) -> Any:
        # current_version, on_decision, timeout_ms... stay the ones of the wrapped policy, and stay
        # absent when it has none, so the init_x402() arguments still apply.
        if name.startswith("_"):
            raise AttributeError(name)
        return getattr(self._policy, name)


def with_payee_lookalike_check(
    policy: Any, known_payees: Iterable[str], chars: int = _DEFAULT_CHARS
) -> Any:
    """Wrap a policy so that a payment to a look-alike of a known payee is refused before signing.

    The answer is DENY with a reason that starts with ``payee.lookalike`` and names the address it
    imitates. Any other payment goes to ``policy`` (a callable or an object with ``evaluate``)
    unchanged. It runs before ``policy``, so an engine that reserves budget when it answers does not
    reserve any for a payment refused here.

    ``known_payees`` is read once, here. For a list that grows, call ``find_lookalike_payee`` inside
    your own policy.
    """
    if not callable(policy) and not callable(getattr(policy, "evaluate", None)):
        raise ValueError("with_payee_lookalike_check: policy must be a callable or an object with an evaluate method")
    known = _read_known(known_payees, chars)
    if not known:
        raise ValueError("with_payee_lookalike_check: known_payees is empty, so nothing would be checked")
    return _PayeeLookalikeCheck(policy, known, chars)
