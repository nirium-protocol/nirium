import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Keypair } from '@stellar/stellar-sdk';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createNiriumMcpServer } from '../src/index.js';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const SEED = 'cd'.repeat(32);
const RECORD = { order: 'A-12', amount: '0.05', asset: 'USDC', approvedBy: 'policy-v1' };

async function connect(stellarKey: string, pqSeed: string, reply: (body: any) => unknown) {
    const bodies: any[] = [];
    const fetchFn: typeof fetch = async (_input, init) => {
        const body = JSON.parse(String(init?.body ?? '{}'));
        bodies.push(body);
        return new Response(JSON.stringify(reply(body)), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    const server = createNiriumMcpServer({ apiUrl: 'http://agent.test', stellarKey, pqSeed, fetchFn });
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test', version: '1.0.0' });
    await Promise.all([server.connect(a), client.connect(b)]);
    return { client, bodies };
}

// Like the real node: verify ML-DSA-65 over the same statement, then confirm pqAttested.
const node = (b: any) => {
    const contentSha = sha(JSON.stringify(b.record));
    const ok = b.pq && ml_dsa65.verify(Buffer.from(b.pq.signature, 'base64'),
        Buffer.from(`nirium-audit-v1:${contentSha}`, 'utf8'), Buffer.from(b.pq.key, 'base64'));
    return { cid: 'QmPq', attestedBy: b.agent?.key, ...(ok ? { pqAttested: true } : {}) };
};

test('pq: true adds an ML-DSA-65 signature over the same statement, from NIRIUM_PQ_SEED', async () => {
    const kp = Keypair.random();
    const { client, bodies } = await connect(kp.secret(), SEED, node);
    const res: any = await client.callTool({ name: 'anchor_audit_record', arguments: { record: RECORD, sign: true, pq: true } });
    assert.notEqual(res.isError, true, String(res.content?.[0]?.text));
    const sent = bodies[0];
    assert.equal(sent.pq.alg, 'ml-dsa-65');
    const expectedKey = Buffer.from(ml_dsa65.keygen(new Uint8Array(Buffer.from(SEED, 'hex'))).publicKey).toString('base64');
    assert.equal(sent.pq.key, expectedKey);
    assert.equal(JSON.stringify(sent).includes(SEED), false, 'the seed is never sent');
    assert.equal(JSON.parse(res.content[0].text).pqAttested, true);
    await client.close();
});

test('pq: true without sign: true anchors nothing', async () => {
    const kp = Keypair.random();
    const { client, bodies } = await connect(kp.secret(), SEED, node);
    const res: any = await client.callTool({ name: 'anchor_audit_record', arguments: { record: RECORD, pq: true } });
    assert.equal(res.isError, true);
    assert.match(String(res.content[0].text), /needs `sign: true`/);
    assert.equal(bodies.length, 0);
    await client.close();
});

test('pq: true without NIRIUM_PQ_SEED anchors nothing', async () => {
    const kp = Keypair.random();
    const { client, bodies } = await connect(kp.secret(), '', node);
    const res: any = await client.callTool({ name: 'anchor_audit_record', arguments: { record: RECORD, sign: true, pq: true } });
    assert.equal(res.isError, true);
    assert.match(String(res.content[0].text), /NIRIUM_PQ_SEED/);
    assert.equal(bodies.length, 0);
    await client.close();
});

test('if the node does not confirm pqAttested, the tool reports an error', async () => {
    const kp = Keypair.random();
    const { client } = await connect(kp.secret(), SEED, (b) => ({ cid: 'QmNoPq', attestedBy: b.agent?.key }));
    const res: any = await client.callTool({ name: 'anchor_audit_record', arguments: { record: RECORD, sign: true, pq: true } });
    assert.equal(res.isError, true);
    assert.match(String(res.content[0].text), /did not confirm the post-quantum signature/);
    await client.close();
});

test('without pq the request carries no pq block, even with NIRIUM_PQ_SEED set', async () => {
    const kp = Keypair.random();
    const { client, bodies } = await connect(kp.secret(), SEED, node);
    await client.callTool({ name: 'anchor_audit_record', arguments: { record: RECORD, sign: true } });
    assert.equal(bodies[0].pq, undefined);
    await client.close();
});
