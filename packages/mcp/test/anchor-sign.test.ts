import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Keypair } from '@stellar/stellar-sdk';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createNiriumMcpServer } from '../src/index.js';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

async function connect(stellarKey: string, reply: (body: any) => unknown) {
    const bodies: any[] = [];
    const fetchFn: typeof fetch = async (_input, init) => {
        const body = JSON.parse(String(init?.body ?? '{}'));
        bodies.push(body);
        return new Response(JSON.stringify(reply(body)), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    const server = createNiriumMcpServer({ apiUrl: 'http://agent.test', stellarKey, fetchFn });
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test', version: '1.0.0' });
    await Promise.all([server.connect(a), client.connect(b)]);
    return { client, bodies };
}

const RECORD = { order: 'A-12', amount: '0.05', asset: 'USDC', approvedBy: 'policy-v1' };

test('sign: true signs nirium-audit-v1:<sha256(JSON.stringify(record))> with STELLAR_SECRET_KEY', async () => {
    const kp = Keypair.random();
    const { client, bodies } = await connect(kp.secret(), (b) => ({ cid: 'QmSigned', attestedBy: b.agent?.key }));
    const res: any = await client.callTool({ name: 'anchor_audit_record', arguments: { record: RECORD, sign: true, agentId: 'my-agent' } });
    assert.notEqual(res.isError, true, String(res.content?.[0]?.text));
    const sent = bodies[0];
    assert.equal(sent.sign, undefined);
    assert.equal(sent.agentId, undefined);
    assert.equal(sent.agent.key, kp.publicKey());
    assert.equal(sent.agent.id, 'my-agent');
    const msg = Buffer.from(`nirium-audit-v1:${sha(JSON.stringify(RECORD))}`, 'utf8');
    assert.ok(kp.verify(msg, Buffer.from(sent.agent.signature, 'base64')));
    await client.close();
});

test('sign: true with a hash signs the normalized hash', async () => {
    const kp = Keypair.random();
    const { client, bodies } = await connect(kp.secret(), (b) => ({ cid: 'QmH', attestedBy: b.agent?.key }));
    const h = 'AB'.repeat(32);
    await client.callTool({ name: 'anchor_audit_record', arguments: { hash: `sha-256:${h}`, sign: true } });
    const msg = Buffer.from(`nirium-audit-v1:${h.toLowerCase()}`, 'utf8');
    assert.ok(kp.verify(msg, Buffer.from(bodies[0].agent.signature, 'base64')));
    await client.close();
});

test('without sign the request carries no agent, as before', async () => {
    const kp = Keypair.random();
    const { client, bodies } = await connect(kp.secret(), () => ({ cid: 'QmPlain' }));
    const res: any = await client.callTool({ name: 'anchor_audit_record', arguments: { record: RECORD } });
    assert.notEqual(res.isError, true);
    assert.equal(bodies[0].agent, undefined);
    await client.close();
});

test('sign: true without STELLAR_SECRET_KEY anchors nothing', async () => {
    const { client, bodies } = await connect('', () => ({ cid: 'QmX' }));
    const res: any = await client.callTool({ name: 'anchor_audit_record', arguments: { record: RECORD, sign: true } });
    assert.equal(res.isError, true);
    assert.match(String(res.content[0].text), /STELLAR_SECRET_KEY/);
    assert.equal(bodies.length, 0);
    await client.close();
});

test('if the node does not confirm the signing key, the tool reports an error', async () => {
    const kp = Keypair.random();
    const { client } = await connect(kp.secret(), () => ({ cid: 'QmNoAttest' }));
    const res: any = await client.callTool({ name: 'anchor_audit_record', arguments: { record: RECORD, sign: true } });
    assert.equal(res.isError, true);
    assert.match(String(res.content[0].text), /did not confirm/);
    await client.close();
});
