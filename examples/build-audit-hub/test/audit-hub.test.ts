// Offline: the two commands and nirium-cli run for real against a local server
// that plays both the Audit Trail node and the IPFS gateway.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test, type TestContext } from 'node:test';
import { Keypair } from '@stellar/stellar-sdk';
import { receiptCid } from 'nirium';

const example = join(import.meta.dirname, '..');

/** A copy of the sample without receipts, a new key and its own server, so the tests can run at the same time. */
async function setup(t: TestContext) {
  const key = Keypair.random();
  const pinned = new Map<string, string>();
  const node = { requests: [] as Array<Record<string, any>>, acceptOnly: Infinity };

  const server = createServer((req, res) => {
    if (req.method === 'GET') {
      const document = pinned.get(req.url!.replace('/ipfs/', ''));
      res.writeHead(document ? 200 : 404).end(document);
      return;
    }
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      res.setHeader('content-type', 'application/json');
      if (node.requests.length >= node.acceptOnly) return void res.writeHead(429).end('{"error":"Too many requests"}');
      const body = JSON.parse(raw);
      node.requests.push(body);
      const document = { content_sha256: body.hash, agent: body.agent, anchoredAt: new Date().toISOString() };
      const cid = receiptCid(document);
      pinned.set(cid, JSON.stringify(document));
      res.end(JSON.stringify({ cid, content_sha256: body.hash, attestedBy: body.agent.key, anchoredAt: document.anchoredAt, document }));
    });
  });
  await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done); });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const folder = mkdtempSync(join(tmpdir(), 'audit-hub-'));
  cpSync(join(example, 'sample-docs'), folder, { recursive: true });
  rmSync(join(folder, 'receipts.json'), { force: true });
  t.after(() => {
    server.close();
    rmSync(folder, { recursive: true, force: true });
  });

  const run = (command: 'anchor' | 'verify', ...args: string[]) => new Promise<{ code: number; out: string }>((done) => {
    const env = { ...process.env, AGENT_SECRET: key.secret(), NIRIUM_API_URL: url, NIRIUM_GATEWAY: url };
    execFile(process.execPath, ['--import', 'tsx', `src/${command}.ts`, folder, ...args], { cwd: example, env },
      (error, stdout, stderr) => done({ code: error ? Number(error.code) : 0, out: stdout + stderr }));
  });
  return { key, pinned, node, folder, run };
}

const verdicts = (out: string) => out.split('\n').filter((l) => /^(PASS|FAIL) /.test(l)).map((l) => l.split('  ').slice(0, 2).join(' '));

describe('audit hub', { concurrency: true }, () => {
  test('one receipt per file, and only the hash and the signature leave the machine', async (t) => {
    const { key, node, run } = await setup(t);
    const anchored = await run('anchor');
    assert.equal(anchored.code, 0, anchored.out);
    assert.equal(node.requests.length, 4);
    for (const body of node.requests) assert.deepEqual(Object.keys(body).sort(), ['agent', 'hash']);

    const checked = await run('verify', '--signer', key.publicKey());
    assert.equal(checked.code, 0, checked.out);
    assert.deepEqual(verdicts(checked.out), [
      'PASS delivery-note.txt', 'PASS invoices/INV-001.csv', 'PASS invoices/INV-002.csv', 'PASS service-agreement.md',
    ]);
  });

  test('one changed byte fails that file only, and anchoring again does not hide it', async (t) => {
    const { node, folder, run } = await setup(t);
    await run('anchor');
    const file = join(folder, 'invoices/INV-002.csv');
    const bytes = readFileSync(file);
    bytes[bytes.length - 2]! ^= 1;
    writeFileSync(file, bytes);

    const again = await run('anchor');
    assert.equal(again.code, 0, again.out);
    assert.equal(node.requests.length, 4);

    const checked = await run('verify');
    assert.equal(checked.code, 1);
    assert.deepEqual(verdicts(checked.out), [
      'PASS delivery-note.txt', 'PASS invoices/INV-001.csv', 'FAIL invoices/INV-002.csv', 'PASS service-agreement.md',
    ]);
    assert.match(checked.out, /INV-002\.csv  the file changed/);
  });

  test('a deleted file, an added file and an unexpected signer fail', async (t) => {
    const { key, folder, run } = await setup(t);
    await run('anchor');
    rmSync(join(folder, 'delivery-note.txt'));
    writeFileSync(join(folder, 'constructor'), 'added later');
    const checked = await run('verify');
    assert.equal(checked.code, 1);
    assert.match(checked.out, /FAIL  delivery-note\.txt  the file is missing/);
    assert.match(checked.out, /FAIL  constructor  no receipt/);
    assert.match(checked.out, /3 passed, 2 failed/);

    const other = await run('verify', '--signer', Keypair.random().publicKey());
    assert.match(other.out, /0 passed, 5 failed/);
    assert.match(other.out, new RegExp(`signed by ${key.publicKey()}, not by`));
  });

  test('a receipt that cannot be fetched fails as not checked, not as a changed file', async (t) => {
    const { pinned, run } = await setup(t);
    await run('anchor');
    pinned.clear();
    const checked = await run('verify');
    assert.equal(checked.code, 1);
    assert.match(checked.out, /could not check/);
    assert.doesNotMatch(checked.out, /the file changed/);
  });

  test('a run stopped by the rate limit continues where it stopped', async (t) => {
    const { node, run } = await setup(t);
    node.acceptOnly = 2;
    const stopped = await run('anchor');
    assert.equal(stopped.code, 1);
    assert.match(stopped.out, /Too many requests/);
    node.acceptOnly = Infinity;
    const resumed = await run('anchor');
    assert.equal(resumed.code, 0, resumed.out);
    assert.equal(node.requests.length, 4);
    assert.equal((resumed.out.match(/^KEPT/gm) ?? []).length, 2);
  });
});
