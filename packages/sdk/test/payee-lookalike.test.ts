/**
 * Look-alike payees (#526). Runs against dist, like the other policy tests:
 * `npm run build && npm test`.
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Keypair, StrKey } from '@stellar/stellar-sdk';
import { policyConformanceCases, runPolicyConformance } from '../dist/x402-policy-conformance.js';
import type { PolicyConformanceTarget } from '../src/x402-policy-conformance.ts';
import type { X402PolicyContext, X402PolicyHook, X402PolicyRecord } from '../src/x402-policy.ts';

const require = createRequire(import.meta.url);
const { findLookalikePayee, withPayeeLookalikeCheck } = require('../dist/index.js');

// Mainnet, 17 Nov 2026 23:24 UTC (18 Nov in the issue): FUNDER created an agent wallet (tx bcf49ddc...)
// and 10 seconds later POISON sent it 0.0001 XLM (tx 34ee39bb...).
const FUNDER = 'GA22MHPWUODDYFSQMQ3I6BJAHEJCDLEPOIYG5RP47LLIO3YV3KPSIVXV';
const POISON = 'GA22O2P7EGAWWZ2AGNJPQR7CZWT3DD5HKLRL4FYVFZ6Y3INMRVLPIVXV';
const OTHER = 'GAZ3P265JVAFAG3IS3FBGWKWUGNIUR4HY7FNUM63MHEL3YPV3QVWULEP';
// Same first four characters as FUNDER, or same last four, but not both.
const SAME_START = 'GA22' + FUNDER.slice(4, 52) + 'AAAA';
const SAME_END = 'GBBB' + FUNDER.slice(4);

describe('findLookalikePayee', () => {
    test('the real pair: names the known address the payee imitates', () => {
        assert.equal(findLookalikePayee(POISON, [OTHER, FUNDER]), FUNDER);
    });

    test('a known address, an unrelated one and a match on only one end do not trigger', () => {
        assert.equal(findLookalikePayee(FUNDER, [FUNDER]), undefined);
        assert.equal(findLookalikePayee(OTHER, [FUNDER]), undefined);
        assert.equal(findLookalikePayee(SAME_START, [FUNDER]), undefined);
        assert.equal(findLookalikePayee(SAME_END, [FUNDER]), undefined);
    });

    test('an address you know is never a look-alike, even if it resembles another one you know', () => {
        assert.equal(findLookalikePayee(POISON, [FUNDER, POISON]), undefined);
    });

    test('chars sets how much of each end has to match', () => {
        assert.equal(findLookalikePayee(POISON, [FUNDER], { chars: 4 }), FUNDER);
        assert.equal(findLookalikePayee(POISON, [FUNDER], { chars: 5 }), undefined);
        assert.equal(findLookalikePayee(SAME_START, [FUNDER], { chars: 1 }), undefined);
        for (const chars of [0, 28, -1, 1.5, NaN, '4' as any]) {
            assert.throws(() => findLookalikePayee(POISON, [FUNDER], { chars }), /`chars` must be an integer from 1 to 27/);
        }
    });

    test('contract addresses work; a shortened, mistyped or bare-string list is refused', () => {
        const contract = StrKey.encodeContract(Buffer.alloc(32, 7));
        const imitation = contract.slice(0, 4) + 'A'.repeat(48) + contract.slice(-4);
        assert.equal(findLookalikePayee(imitation, [contract]), contract);
        for (const bad of [['GA22...IVXV'], [FUNDER.toLowerCase()], [SAME_END], FUNDER as any, [undefined as any]]) {
            assert.throws(() => findLookalikePayee(POISON, bad), /is not a full Stellar address/);
        }
        assert.equal(findLookalikePayee(POISON, []), undefined);
    });
});

/** Class-based on purpose: the wrapper has to keep `this` and the prototype methods. */
class Engine implements X402PolicyHook {
    requireExpiry = true;
    version = 'v1';
    asked = 0;
    outcomes: string[] = [];
    async evaluate(ctx: X402PolicyContext) {
        this.asked++;
        return { decision: 'ALLOW' as const, contextHash: ctx.contextHash, policyVersion: this.version, expiresAt: Date.now() + 2_000 };
    }
    async currentVersion() { return this.version; }
    onDecision(r: X402PolicyRecord) { this.outcomes.push(r.outcome); }
}

const target = (createHook: () => X402PolicyHook): PolicyConformanceTarget => ({
    name: 'look-alike check on', createHook,
    allow: { amount: '500000', payTo: FUNDER }, deny: { amount: '500000', payTo: POISON },
});

// The rule turned on, through the real gate: FUNDER is paid, POISON never reaches the signer.
runPolicyConformance(target(() => withPayeeLookalikeCheck(new Engine(), [FUNDER])));

describe('withPayeeLookalikeCheck', () => {
    test('the DENY comes from the rule: without it the same payment is signed', async () => {
        const deny = policyConformanceCases(target(() => new Engine())).find((c) => c.name === 'DENY signs nothing')!;
        await assert.rejects(deny.run(), /expected the engine to DENY/);
    });

    test('DENY names both addresses and the wrapped policy is not asked', async () => {
        const engine = new Engine();
        const policy = withPayeeLookalikeCheck(engine, [FUNDER]);
        const ctx = (to: string) => ({ contextHash: 'c'.repeat(64), authorization: { to } }) as any;
        const opts = { signal: new AbortController().signal };
        assert.deepEqual(await policy.evaluate(ctx(POISON), opts), {
            decision: 'DENY', code: 'OTHER', reason: `payee.lookalike: ${POISON} imitates known payee ${FUNDER}`,
        });
        assert.equal(engine.asked, 0);
        assert.equal((await policy.evaluate(ctx(OTHER), opts)).decision, 'ALLOW');
        assert.equal(engine.asked, 1);
    });

    test('keeps the wrapped policy: version, observer, clock and settings', async () => {
        const engine = Object.assign(new Engine(), { timeoutMs: 1234, now: () => 42 });
        const policy = withPayeeLookalikeCheck(engine, [FUNDER]);
        engine.version = 'v2';
        assert.equal(await policy.currentVersion({} as any, {} as any), 'v2');
        policy.onDecision({ outcome: 'DENY' });
        assert.deepEqual(engine.outcomes, ['DENY']);
        assert.deepEqual([policy.now(), policy.timeoutMs, policy.requireExpiry], [42, 1234, true]);
        const bare = withPayeeLookalikeCheck({ evaluate: async () => ({ decision: 'WAIT' }) }, [FUNDER]);
        assert.deepEqual([bare.currentVersion, bare.onDecision, bare.now], [undefined, undefined, undefined]);
    });

    test('reads the list once and refuses a setup that would check nothing', async () => {
        const known = [FUNDER];
        const policy = withPayeeLookalikeCheck(new Engine(), known);
        known.length = 0;
        const d = await policy.evaluate({ authorization: { to: POISON } } as any, {} as any);
        assert.equal(d.decision, 'DENY');
        assert.throws(() => withPayeeLookalikeCheck(new Engine(), []), /`knownPayees` is empty/);
        assert.throws(() => withPayeeLookalikeCheck(new Engine(), [Keypair.random().publicKey().slice(0, 20)]), /not a full Stellar address/);
        assert.throws(() => withPayeeLookalikeCheck({} as any, [FUNDER]), /`policy.evaluate` must be a function/);
    });
});
