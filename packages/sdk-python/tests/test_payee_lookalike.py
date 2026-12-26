"""Look-alike payees (#526): the helper, and the rule through the real x402_fetch gate."""

from __future__ import annotations

import pytest
from stellar_sdk import StrKey

from nirium import X402PolicyError, find_lookalike_payee, with_payee_lookalike_check
from test_x402_policy import URL, make_policy_agent, option  # noqa: F401  (pytest fixture)

# Mainnet, 17 Nov 2026 23:24 UTC (18 Nov in the issue): FUNDER created an agent wallet (tx bcf49ddc...)
# and 10 seconds later POISON sent it 0.0001 XLM (tx 34ee39bb...).
FUNDER = "GA22MHPWUODDYFSQMQ3I6BJAHEJCDLEPOIYG5RP47LLIO3YV3KPSIVXV"
POISON = "GA22O2P7EGAWWZ2AGNJPQR7CZWT3DD5HKLRL4FYVFZ6Y3INMRVLPIVXV"
OTHER = "GAZ3P265JVAFAG3IS3FBGWKWUGNIUR4HY7FNUM63MHEL3YPV3QVWULEP"
# Same first four characters as FUNDER, or same last four, but not both.
SAME_START = "GA22" + FUNDER[4:52] + "AAAA"
SAME_END = "GBBB" + FUNDER[4:]


def pay_to(address):
    return [{**option(), "payTo": address}]


def allow(ctx):
    return {"decision": "ALLOW", "contextHash": ctx.contextHash}


def test_real_pair_names_the_imitated_address():
    assert find_lookalike_payee(POISON, [OTHER, FUNDER]) == FUNDER


@pytest.mark.parametrize("address", [FUNDER, OTHER, SAME_START, SAME_END])
def test_known_unrelated_and_one_end_only_do_not_trigger(address):
    assert find_lookalike_payee(address, [FUNDER]) is None


def test_a_known_address_is_never_a_lookalike():
    assert find_lookalike_payee(POISON, [FUNDER, POISON]) is None


def test_chars_is_configurable_and_validated():
    assert find_lookalike_payee(POISON, [FUNDER], chars=5) is None
    assert find_lookalike_payee(SAME_START, [FUNDER], chars=1) is None
    for chars in (0, 28, -1, 1.5, "4", True):
        with pytest.raises(ValueError, match="chars must be an integer from 1 to 27"):
            find_lookalike_payee(POISON, [FUNDER], chars=chars)


def test_contract_addresses_work_and_bad_lists_are_refused():
    contract = StrKey.encode_contract(bytes([7]) * 32)
    assert find_lookalike_payee(contract[:4] + "A" * 48 + contract[-4:], [contract]) == contract
    for bad in (["GA22...IVXV"], [FUNDER.lower()], [SAME_END], FUNDER, [None]):
        with pytest.raises(ValueError, match="is not a full Stellar address"):
            find_lookalike_payee(POISON, bad)
    assert find_lookalike_payee(POISON, []) is None


async def test_deny_before_signing_and_the_wrapped_policy_is_not_asked(make_policy_agent):  # noqa: F811
    asked, records = [], []

    def policy(ctx):
        asked.append(ctx)
        return allow(ctx)

    agent, session, signer_calls = make_policy_agent(
        policy=with_payee_lookalike_check(policy, [FUNDER]),
        accepts=pay_to(POISON), fail_signer=True, on_decision=records.append,
    )
    with pytest.raises(X402PolicyError) as exc_info:
        await agent.x402_fetch(URL)

    assert exc_info.value.outcome == "DENY"
    assert exc_info.value.signer_called is False
    assert exc_info.value.decision.reason == f"payee.lookalike: {POISON} imitates known payee {FUNDER}"
    assert signer_calls == [] and asked == []
    assert len(session.requests) == 1  # no paid retry
    assert [r["outcome"] for r in records] == ["DENY"]  # init_x402(on_decision=...) still applies


async def test_without_the_rule_the_same_payment_is_signed(make_policy_agent):  # noqa: F811
    agent, _, signer_calls = make_policy_agent(policy=allow, accepts=pay_to(POISON))
    await agent.x402_fetch(URL)
    assert len(signer_calls) == 1


@pytest.mark.parametrize("payee", [FUNDER, OTHER])
async def test_other_payees_reach_the_wrapped_policy(make_policy_agent, payee):  # noqa: F811
    async def policy(ctx):
        return allow(ctx)

    agent, _, signer_calls = make_policy_agent(
        policy=with_payee_lookalike_check(policy, [FUNDER]), accepts=pay_to(payee)
    )
    await agent.x402_fetch(URL)
    assert len(signer_calls) == 1


async def test_object_policy_keeps_its_version_check_and_observer(make_policy_agent):  # noqa: F811
    class Engine:
        def __init__(self):
            self.version = "v1"
            self.outcomes = []

        def evaluate(self, ctx):
            return {**allow(ctx), "policyVersion": "v1"}

        def current_version(self, ctx):
            return self.version

        def on_decision(self, record):
            self.outcomes.append(record["outcome"])

    engine = Engine()
    engine.version = "v2"  # the ALLOW is stale: the wrapper must not hide it
    agent, _, signer_calls = make_policy_agent(
        policy=with_payee_lookalike_check(engine, [FUNDER]), accepts=pay_to(FUNDER), fail_signer=True
    )
    with pytest.raises(X402PolicyError) as exc_info:
        await agent.x402_fetch(URL)
    assert exc_info.value.outcome == "STALE"
    assert engine.outcomes[-1] == "STALE"
    assert signer_calls == []


def test_refuses_a_setup_that_would_check_nothing():
    with pytest.raises(ValueError, match="known_payees is empty"):
        with_payee_lookalike_check(allow, [])
    with pytest.raises(ValueError, match="not a full Stellar address"):
        with_payee_lookalike_check(allow, ["GA22...IVXV"])
    with pytest.raises(ValueError, match="policy must be a callable"):
        with_payee_lookalike_check(None, [FUNDER])
