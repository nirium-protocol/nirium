"""Expected asset and network (#527): the helper, and the rule through the real x402_fetch gate."""

from __future__ import annotations

import pytest
from stellar_sdk import Asset, Keypair, Network

from nirium import (
    USDC_PUBNET,
    USDC_TESTNET,
    X402PolicyError,
    find_unexpected_asset,
    with_expected_asset_check,
)
from test_x402_policy import URL, make_policy_agent, option  # noqa: F401  (pytest fixture)

# Issuers published by Circle: https://www.circle.com/multi-chain-usdc/stellar
ISSUER_TESTNET = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5"
ISSUER_PUBNET = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN"
# The contract of a token anyone can issue with the symbol USDC.
FAKE_USDC = Asset("USDC", Keypair.random().public_key).contract_id(Network.TESTNET_NETWORK_PASSPHRASE)


def allow(ctx):
    return {"decision": "ALLOW", "contextHash": ctx.contextHash}


def approve(_option):
    """The per-payment cap refuses anything but USDC unless this says yes."""
    return True


def test_defaults_are_the_contracts_of_the_issuers_circle_publishes():
    assert USDC_TESTNET == (
        "stellar:testnet", Asset("USDC", ISSUER_TESTNET).contract_id(Network.TESTNET_NETWORK_PASSPHRASE))
    assert USDC_PUBNET == (
        "stellar:pubnet", Asset("USDC", ISSUER_PUBNET).contract_id(Network.PUBLIC_NETWORK_PASSPHRASE))


def test_the_expected_asset_passes():
    assert find_unexpected_asset(*USDC_TESTNET) is None
    assert find_unexpected_asset(*USDC_PUBNET) is None


def test_another_contract_with_the_same_symbol_fails():
    assert find_unexpected_asset("stellar:testnet", FAKE_USDC) == "asset.unexpected"


def test_the_right_asset_on_the_wrong_network_fails():
    # Listed network, but the contract belongs to the other one.
    assert find_unexpected_asset("stellar:testnet", USDC_PUBNET[1]) == "asset.unexpected"
    # A network that is not on the list at all.
    assert find_unexpected_asset(*USDC_PUBNET, expected=[USDC_TESTNET]) == "network.unexpected"
    assert find_unexpected_asset(*USDC_TESTNET, expected=[USDC_PUBNET]) == "network.unexpected"
    assert find_unexpected_asset("eip155:8453", "0x0") == "network.unexpected"


def test_a_bad_list_is_refused():
    good = USDC_TESTNET[1]
    for network in ("testnet", "stellar:mainnet", "", None):
        with pytest.raises(ValueError, match="network must be one of"):
            with_expected_asset_check(allow, [(network, good)])
    for asset in ("USDC", f"USDC:{ISSUER_TESTNET}", ISSUER_TESTNET, good.lower(), None):
        with pytest.raises(ValueError, match="is not a contract address"):
            with_expected_asset_check(allow, [("stellar:testnet", asset)])
    for item in (good, None, ("stellar:testnet",)):
        with pytest.raises(ValueError, match="is not a .network, asset contract. pair"):
            with_expected_asset_check(allow, [item])
    with pytest.raises(ValueError, match="the list is empty"):
        with_expected_asset_check(allow, [])
    with pytest.raises(ValueError, match="policy must be a callable"):
        with_expected_asset_check(None)


@pytest.mark.parametrize("network, asset, expected, reason", [
    ("stellar:testnet", FAKE_USDC, None,
     f"asset.unexpected: {FAKE_USDC} is not an expected asset on stellar:testnet"),
    ("stellar:testnet", USDC_PUBNET[1], None,
     f"asset.unexpected: {USDC_PUBNET[1]} is not an expected asset on stellar:testnet"),
    ("stellar:pubnet", USDC_PUBNET[1], [USDC_TESTNET],
     "network.unexpected: stellar:pubnet is not an expected network"),
])
async def test_deny_before_signing_and_the_wrapped_policy_is_not_asked(
    make_policy_agent, network, asset, expected, reason  # noqa: F811
):
    asked, records = [], []

    def policy(ctx):
        asked.append(ctx)
        return allow(ctx)

    rule = with_expected_asset_check(policy) if expected is None else with_expected_asset_check(policy, expected)
    agent, session, signer_calls = make_policy_agent(
        policy=rule, accepts=[option(network, asset)], fail_signer=True,
        network=network, approve=approve, on_decision=records.append,
    )
    with pytest.raises(X402PolicyError) as exc_info:
        await agent.x402_fetch(URL)

    assert exc_info.value.outcome == "DENY"
    assert exc_info.value.signer_called is False
    assert exc_info.value.decision.reason == reason
    assert signer_calls == [] and asked == []
    assert len(session.requests) == 1  # no paid retry
    assert [r["outcome"] for r in records] == ["DENY"]  # init_x402(on_decision=...) still applies


async def test_without_the_rule_the_same_payment_is_signed(make_policy_agent):  # noqa: F811
    agent, _, signer_calls = make_policy_agent(
        policy=allow, accepts=[option(asset=FAKE_USDC)], approve=approve
    )
    await agent.x402_fetch(URL)
    assert len(signer_calls) == 1


@pytest.mark.parametrize("expected", [[USDC_TESTNET], [USDC_PUBNET, USDC_TESTNET]])
async def test_a_listed_pair_reaches_the_wrapped_policy(make_policy_agent, expected):  # noqa: F811
    async def policy(ctx):
        return allow(ctx)

    agent, _, signer_calls = make_policy_agent(
        policy=with_expected_asset_check(policy, expected), accepts=[option()]
    )
    await agent.x402_fetch(URL)
    assert len(signer_calls) == 1


async def test_object_policy_keeps_its_version_check_and_observer(make_policy_agent):  # noqa: F811
    class Engine:
        def __init__(self):
            self.outcomes = []

        def evaluate(self, ctx):
            return {**allow(ctx), "policyVersion": "v1"}

        def current_version(self, ctx):
            return "v2"  # the ALLOW is stale: the wrapper must not hide it

        def on_decision(self, record):
            self.outcomes.append(record["outcome"])

    engine = Engine()
    agent, _, signer_calls = make_policy_agent(
        policy=with_expected_asset_check(engine), accepts=[option()], fail_signer=True
    )
    with pytest.raises(X402PolicyError) as exc_info:
        await agent.x402_fetch(URL)
    assert exc_info.value.outcome == "STALE"
    assert engine.outcomes[-1] == "STALE"
    assert signer_calls == []
