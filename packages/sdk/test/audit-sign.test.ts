/**
 * Signed anchors, offline. Runs the built package (run `npm run build` first).
 * The node verifies `nirium-audit-v1:<content_sha256>`, where content_sha256 is the
 * normalized hash or sha-256 of JSON.stringify(record).
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';

const require = createRequire(import.meta.url);
const { Agent, attestAuditRecord, auditContentSha256 } = require('../dist/index.js');
const { Keypair } = require('@stellar/stellar-sdk');
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const RECORD = { order: 'A-12', amount: '0.05', asset: 'USDC', approvedBy: 'policy-v1' };

function stubFetch(reply: (body: any) => Record<string, unknown>) {
    const bodies: any[] = [];
    globalThis.fetch = (async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body));
        bodies.push(body);
        return new Response(JSON.stringify(reply(body)), { status: 201, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    return bodies;
}
const agent = () => new Agent({ apiKey: 'test-placeholder', baseUrl: 'https://backend.invalid' });

test('auditContentSha256 matches the node rule', () => {
    assert.equal(auditContentSha256({ hash: 'sha-256:' + 'AB'.repeat(32) }), 'ab'.repeat(32));
    assert.equal(auditContentSha256({ record: RECORD }), sha(JSON.stringify(RECORD)));
});

test('attestAuditRecord signs the statement with a stellar-sdk Keypair', () => {
    const kp = Keypair.random();
    const att = attestAuditRecord({ record: RECORD }, kp, 'my-agent');
    assert.equal(att.key, kp.publicKey());
    assert.equal(att.id, 'my-agent');
    const msg = Buffer.from(`nirium-audit-v1:${sha(JSON.stringify(RECORD))}`, 'utf8');
    assert.ok(kp.verify(msg, Buffer.from(att.signature, 'base64')));
});

test('signer: sends only the key and signature, never the signer object', async () => {
    const kp = Keypair.random();
    const bodies = stubFetch((b) => ({ cid: 'QmS', content_sha256: sha(JSON.stringify(b.record)), attestedBy: b.agent.key }));
    const out = await agent().anchorAuditRecord({ record: RECORD, signer: kp, signerId: 'my-agent', tag: 't' });
    assert.equal(out.cid, 'QmS');
    assert.equal(bodies[0].signer, undefined);
    assert.equal(bodies[0].signerId, undefined);
    assert.equal(JSON.stringify(bodies[0]).includes(kp.secret()), false);
    assert.equal(bodies[0].agent.key, kp.publicKey());
    const msg = Buffer.from(`nirium-audit-v1:${sha(JSON.stringify(RECORD))}`, 'utf8');
    assert.ok(kp.verify(msg, Buffer.from(bodies[0].agent.signature, 'base64')));
});

test('signer: throws if the node does not confirm the key', async () => {
    const kp = Keypair.random();
    stubFetch(() => ({ cid: 'QmNo' }));
    await assert.rejects(() => agent().anchorAuditRecord({ record: RECORD, signer: kp }), /did not confirm/);
});

test('without signer the request is unchanged', async () => {
    const bodies = stubFetch(() => ({ cid: 'QmP' }));
    await agent().anchorAuditRecord({ record: RECORD });
    assert.equal(bodies[0].agent, undefined);
});
