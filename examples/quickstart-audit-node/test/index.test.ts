import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { anchorFile, hashFile, niriumAnchorer } from "../src/anchor.js";

/**
 * Replaces only the network call (global fetch) and answers like the Audit
 * Trail node. The SDK, the signing and the file hashing all run for real.
 */
function mockNode(opts: { anchorOtherHash?: boolean } = {}) {
  const calls: { url: string; body: { hash: string; agent: { key: string; signature: string } } }[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}"));
    calls.push({ url: String(url), body });
    const anchored = opts.anchorOtherHash ? "0".repeat(64) : body.hash;
    const cid = "Qm" + createHash("sha256").update(anchored).digest("hex").slice(0, 44);
    return new Response(
      JSON.stringify({
        cid,
        content_sha256: anchored,
        anchoredAt: "2026-11-19T06:00:00.000Z",
        attestedBy: body.agent?.key,
      }),
      { status: 200 },
    );
  }) as typeof fetch;
  return { calls, restore: () => (globalThis.fetch = real) };
}

function tempFile(content: string): string {
  const path = join(mkdtempSync(join(tmpdir(), "quickstart-")), "file.txt");
  writeFileSync(path, content);
  return path;
}

test("anchors the file's real sha-256, signed by the key", async () => {
  const path = tempFile("hello audit trail\n");
  const signer = Keypair.random();
  const node = mockNode();
  try {
    const receipt = await anchorFile(path, signer, niriumAnchorer("https://node.example"));

    const expected = createHash("sha256").update("hello audit trail\n").digest("hex");
    assert.equal(receipt.hash, expected);
    assert.equal(node.calls.length, 1);
    assert.equal(node.calls[0].body.hash, expected);
    assert.equal(node.calls[0].body.agent.key, signer.publicKey());
    const statement = Buffer.from(`nirium-audit-v1:${expected}`, "utf8");
    const signature = Buffer.from(node.calls[0].body.agent.signature, "base64");
    assert.ok(signer.verify(statement, signature));
    assert.equal(receipt.attestedBy, signer.publicKey());
  } finally {
    node.restore();
  }
});

test("changing one byte changes the anchored hash", async () => {
  const a = tempFile("hello audit trail\n");
  const b = tempFile("hello audit trail!\n");
  assert.notEqual(hashFile(a), hashFile(b));

  const node = mockNode();
  try {
    const anchorer = niriumAnchorer("https://node.example");
    const first = await anchorFile(a, Keypair.random(), anchorer);
    const second = await anchorFile(b, Keypair.random(), anchorer);
    assert.notEqual(first.hash, second.hash);
    assert.notEqual(first.cid, second.cid);
  } finally {
    node.restore();
  }
});

test("fails when the node anchors a different hash", async () => {
  const path = tempFile("hello audit trail\n");
  const node = mockNode({ anchorOtherHash: true });
  try {
    await assert.rejects(
      anchorFile(path, Keypair.random(), niriumAnchorer("https://node.example")),
      /node anchored/,
    );
  } finally {
    node.restore();
  }
});
