/**
 * Expected asset and network (#527). Runs against dist, like the other policy tests:
 * `npm run build && npm test`.
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import {
    Address, Asset, Keypair, Networks, authorizeEntry, hash, nativeToScVal, xdr,
} from '@stellar/stellar-sdk';
import { createPolicyGatedSigner } from '../dist/x402-policy.js';
import { policyConformanceCases, runPolicyConformance } from '../dist/x402-policy-conformance.js';
import type { PolicyConformanceTarget } from '../src/x402-policy-conformance.ts';
import type { X402PolicyContext, X402PolicyHook, X402PolicyRecord } from '../src/x402-policy.ts';

const require = createRequire(import.meta.url);
const { findUnexpectedAsset, withExpectedAssetCheck, USDC_TESTNET, USDC_PUBNET } = require('../dist/index.js');

// Issuers published by Circle: https://www.circle.com/multi-chain-usdc/stellar
const ISSUER_TESTNET = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';
const ISSUER_PUBNET = 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN';
/** The contract of a token anyone can issue with the symbol USDC. */
const FAKE_USDC = new Asset('USDC', Keypair.random().publicKey()).contractId(Networks.TESTNET);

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

describe('default contracts', () => {
    test('each one is the contract of the USDC issuer Circle publishes, on that network', () => {
        assert.deepEqual(USDC_TESTNET, { network: 'stellar:testnet', asset: new Asset('USDC', ISSUER_TESTNET).contractId(Networks.TESTNET) });
        assert.deepEqual(USDC_PUBNET, { network: 'stellar:pubnet', asset: new Asset('USDC', ISSUER_PUBNET).contractId(Networks.PUBLIC) });
        assert.ok(Object.isFrozen(USDC_TESTNET) && Object.isFrozen(USDC_PUBNET));
    });
});

describe('findUnexpectedAsset', () => {
    test('the expected asset passes, on each network of the default list', () => {
        assert.equal(findUnexpectedAsset(USDC_TESTNET), undefined);
        assert.equal(findUnexpectedAsset(USDC_PUBNET), undefined);
    });

    test('another contract with the same symbol is asset.unexpected', () => {
        assert.equal(findUnexpectedAsset({ network: 'stellar:testnet', asset: FAKE_USDC }), 'asset.unexpected');
    });

    test('the right asset on the wrong network fails', () => {
        // Listed network, but the contract belongs to the other one.
        assert.equal(findUnexpectedAsset({ ...USDC_PUBNET, network: 'stellar:testnet' }), 'asset.unexpected');
        // A network that is not on the list at all.
        assert.equal(findUnexpectedAsset(USDC_PUBNET, [USDC_TESTNET]), 'network.unexpected');
        assert.equal(findUnexpectedAsset(USDC_TESTNET, [USDC_PUBNET]), 'network.unexpected');
        assert.equal(findUnexpectedAsset({ network: 'eip155:8453', asset: '0x0' }), 'network.unexpected');
    });

    test('a list with an alias, a symbol, an issuer or nothing is refused', () => {
        for (const network of ['testnet', 'stellar:mainnet', '', undefined]) {
            assert.throws(() => findUnexpectedAsset(USDC_TESTNET, [{ ...USDC_TESTNET, network }]), /network must be one of/);
        }
        for (const asset of ['USDC', `USDC:${ISSUER_TESTNET}`, ISSUER_TESTNET, USDC_TESTNET.asset.toLowerCase(), undefined]) {
            assert.throws(() => findUnexpectedAsset(USDC_TESTNET, [{ ...USDC_TESTNET, asset }]), /is not a contract address/);
        }
        assert.throws(() => findUnexpectedAsset(USDC_TESTNET, [undefined]), /network must be one of/);
        assert.throws(() => findUnexpectedAsset(USDC_TESTNET, []), /the list is empty/);
    });
});

const target = (createHook: () => X402PolicyHook): PolicyConformanceTarget => ({
    name: 'expected asset check on', createHook,
    allow: { amount: '500000' }, deny: { amount: '500000', asset: FAKE_USDC },
});

// The rule turned on, through the real gate: testnet USDC is paid, the look-alike token never reaches the signer.
runPolicyConformance(target(() => withExpectedAssetCheck(new Engine())));

/** One payment through the real gate, with the bytes built for `network`. */
async function pay(policy: X402PolicyHook, { network, asset }: { network: string; asset: string }) {
    const payer = Keypair.random();
    const payTo = Keypair.random().publicKey();
    let signerCalls = 0;
    const gated = createPolicyGatedSigner({
        address: payer.publicKey(),
        signAuthEntry: async (preimageXdr: string) => {
            signerCalls++;
            const pre = xdr.HashIdPreimage.fromXdr(preimageXdr, 'base64');
            return { signedAuthEntry: Buffer.from(payer.sign(hash(pre.toXdr()))).toString('base64'), signerAddress: payer.publicKey() };
        },
    }, policy, () => ({
        url: 'https://api.example/paid', method: 'GET',
        requirements: { scheme: 'exact', network, asset, payTo, amount: '500000', maxTimeoutSeconds: 60 },
    }));
    const entry = new xdr.SorobanAuthorizationEntry({
        credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(new xdr.SorobanAddressCredentials({
            address: new Address(payer.publicKey()).toScAddress(), nonce: 1n,
            signatureExpirationLedger: 0, signature: xdr.ScVal.scvVoid(),
        })),
        rootInvocation: new xdr.SorobanAuthorizedInvocation({
            function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(new xdr.InvokeContractArgs({
                contractAddress: new Address(asset).toScAddress(), functionName: 'transfer',
                args: [
                    nativeToScVal(payer.publicKey(), { type: 'address' }),
                    nativeToScVal(payTo, { type: 'address' }),
                    nativeToScVal('500000', { type: 'i128' }),
                ],
            })),
            subInvocations: [],
        }),
    });
    const error: any = await authorizeEntry(entry, async (preimage: any) => {
        const { signedAuthEntry } = await gated.signAuthEntry(preimage.toXdr('base64'), { address: payer.publicKey() });
        return Buffer.from(signedAuthEntry, 'base64');
    }, 1_000_000, network === 'stellar:pubnet' ? Networks.PUBLIC : Networks.TESTNET).then(() => undefined, (e) => e);
    return { signerCalls, outcome: error?.outcome, message: error?.message, decision: error?.decision };
}

describe('withExpectedAssetCheck', () => {
    test('the DENY comes from the rule: without it the same payment is signed', async () => {
        const deny = policyConformanceCases(target(() => new Engine())).find((c) => c.name === 'DENY signs nothing')!;
        await assert.rejects(deny.run(), /expected the engine to DENY/);
    });

    test('mainnet USDC, for an agent kept on testnet: network.unexpected, not signed, policy not asked', async () => {
        const engine = new Engine();
        const r = await pay(withExpectedAssetCheck(engine, [USDC_TESTNET]), USDC_PUBNET);
        assert.deepEqual(r.decision, { decision: 'DENY', code: 'OTHER', reason: 'network.unexpected: stellar:pubnet is not an expected network' });
        assert.deepEqual([r.outcome, r.signerCalls, engine.asked], ['DENY', 0, 0]);
        assert.deepEqual(engine.outcomes, ['DENY']);
        // Same payment, with mainnet on the list.
        const ok = await pay(withExpectedAssetCheck(engine, [USDC_PUBNET]), USDC_PUBNET);
        assert.deepEqual([ok.message, ok.signerCalls, engine.asked], [undefined, 1, 1]);
    });

    test('another USDC: asset.unexpected with code ASSET_NOT_ALLOWED; a token you list is paid', async () => {
        const engine = new Engine();
        const fake = { network: 'stellar:testnet', asset: FAKE_USDC };
        const r = await pay(withExpectedAssetCheck(engine), fake);
        assert.deepEqual(r.decision, {
            decision: 'DENY', code: 'ASSET_NOT_ALLOWED', reason: `asset.unexpected: ${FAKE_USDC} is not an expected asset on stellar:testnet`,
        });
        assert.deepEqual([r.outcome, r.signerCalls, engine.asked], ['DENY', 0, 0]);
        assert.equal((await pay(withExpectedAssetCheck(engine, [USDC_TESTNET, fake]), fake)).signerCalls, 1);
    });

    test('keeps the wrapped policy: version, observer, clock and settings', async () => {
        const engine = Object.assign(new Engine(), { timeoutMs: 1234, now: () => 42 });
        const policy = withExpectedAssetCheck(engine);
        engine.version = 'v2';
        assert.equal(await policy.currentVersion({} as any, {} as any), 'v2');
        policy.onDecision({ outcome: 'DENY' });
        assert.deepEqual(engine.outcomes, ['DENY']);
        assert.deepEqual([policy.now(), policy.timeoutMs, policy.requireExpiry], [42, 1234, true]);
        const bare = withExpectedAssetCheck({ evaluate: async () => ({ decision: 'WAIT' }) });
        assert.deepEqual([bare.currentVersion, bare.onDecision, bare.now], [undefined, undefined, undefined]);
    });

    test('reads the list once and refuses a bad setup when it is wrapped', async () => {
        const list = [{ ...USDC_TESTNET }];
        const policy = withExpectedAssetCheck(new Engine(), list);
        list[0].asset = FAKE_USDC;
        list.push({ ...USDC_PUBNET });
        assert.equal((await pay(policy, USDC_TESTNET)).signerCalls, 1);
        assert.equal((await pay(policy, USDC_PUBNET)).outcome, 'DENY');
        assert.throws(() => withExpectedAssetCheck(new Engine(), []), /the list is empty/);
        assert.throws(() => withExpectedAssetCheck(new Engine(), [{ network: 'testnet', asset: USDC_TESTNET.asset }]), /network must be one of/);
        assert.throws(() => withExpectedAssetCheck({} as any), /`policy.evaluate` must be a function/);
    });
});
