"""Expected asset and network before signing (#527).

The seller's 402 names the asset contract and the network. Anyone can issue a token whose symbol is
USDC, so only the contract address on a given network says which token it is. Same rules as the
TypeScript SDK's ``findUnexpectedAsset()`` and ``withExpectedAssetCheck()``.
"""

from __future__ import annotations

from typing import Any, Iterable, List, Optional, Tuple

from stellar_sdk import StrKey

from .client import _X402_NETWORKS, _X402_USDC_SAC

ExpectedAsset = Tuple[str, str]
"""``(network, asset contract)``, for example ``("stellar:testnet", "C...")``."""

# The addresses are the ones the per-payment cap already uses (client.py). Sources:
# Contracts: https://developers.stellar.org/docs/build/agentic-payments/x402 ("Supported Assets").
# Issuers: https://www.circle.com/multi-chain-usdc/stellar (GBBD47IF...LLFLA5 on testnet,
# GA5ZSEJY...K4KZVN on mainnet). tests/test_expected_asset.py derives each contract from its issuer.
USDC_TESTNET: ExpectedAsset = ("stellar:testnet", _X402_USDC_SAC["stellar:testnet"])
USDC_PUBNET: ExpectedAsset = ("stellar:pubnet", _X402_USDC_SAC["stellar:pubnet"])

_DEFAULT_EXPECTED = (USDC_TESTNET, USDC_PUBNET)


def _read_expected(expected: Iterable[ExpectedAsset]) -> List[ExpectedAsset]:
    pairs: List[ExpectedAsset] = []
    for item in expected:
        if not isinstance(item, (tuple, list)) or len(item) != 2:
            raise ValueError(f"expected asset check: {item!r} is not a (network, asset contract) pair")
        network, asset = item
        # An alias ("testnet") or a symbol ("USDC") would never match, and every payment would be refused.
        if network not in _X402_NETWORKS:
            raise ValueError(f"expected asset check: network must be one of {', '.join(_X402_NETWORKS)}, got {network!r}")
        if not isinstance(asset, str) or not StrKey.is_valid_contract(asset):
            raise ValueError(f"expected asset check: {asset!r} is not a contract address (C...)")
        pairs.append((network, asset))
    if not pairs:
        raise ValueError("expected asset check: the list is empty, so every payment would be refused")
    return pairs


def _reason_for(network: str, asset: str, expected: List[ExpectedAsset]) -> Optional[str]:
    if (network, asset) in expected:
        return None
    if any(network == n for n, _ in expected):
        return "asset.unexpected"
    return "network.unexpected"


def find_unexpected_asset(
    network: str, asset: str, expected: Iterable[ExpectedAsset] = _DEFAULT_EXPECTED
) -> Optional[str]:
    """Say why a payment's asset is not on the list, or return None when the pair is listed.

    ``network.unexpected``: the list has nothing on that network. ``asset.unexpected``: it does, but not
    this contract. Default list: USDC on testnet and on mainnet.
    """
    return _reason_for(network, asset, _read_expected(expected))


class _ExpectedAssetCheck:
    def __init__(self, policy: Any, expected: List[ExpectedAsset]):
        self._policy = policy
        self._expected = expected

    def evaluate(self, ctx: Any) -> Any:
        network = ctx["network"]
        asset = ctx["authorization"]["contractId"]  # decoded from the bytes to sign
        why = _reason_for(network, asset, self._expected)
        if why == "network.unexpected":
            return {"decision": "DENY", "reason": f"{why}: {network} is not an expected network"}
        if why is not None:
            return {"decision": "DENY", "reason": f"{why}: {asset} is not an expected asset on {network}"}
        evaluate = getattr(self._policy, "evaluate", self._policy)
        return evaluate(ctx)  # may be awaitable: x402_fetch awaits it under the policy deadline

    def __getattr__(self, name: str) -> Any:
        # current_version, on_decision, timeout_ms... stay the ones of the wrapped policy, and stay
        # absent when it has none, so the init_x402() arguments still apply.
        if name.startswith("_"):
            raise AttributeError(name)
        return getattr(self._policy, name)


def with_expected_asset_check(
    policy: Any, expected: Iterable[ExpectedAsset] = _DEFAULT_EXPECTED
) -> Any:
    """Wrap a policy so that a payment in an asset or network you did not list is refused before signing.

    The answer is DENY with a reason that starts with ``asset.unexpected`` or ``network.unexpected``. A
    listed pair goes to ``policy`` (a callable or an object with ``evaluate``) unchanged. It runs before
    ``policy``, so an engine that reserves budget when it answers does not reserve any for a payment
    refused here.

    The default list accepts USDC on both networks. To keep an agent on one, pass only that pair:
    ``with_expected_asset_check(policy, [USDC_TESTNET])``. The list is read once, here.
    """
    if not callable(policy) and not callable(getattr(policy, "evaluate", None)):
        raise ValueError("with_expected_asset_check: policy must be a callable or an object with an evaluate method")
    return _ExpectedAssetCheck(policy, _read_expected(expected))
