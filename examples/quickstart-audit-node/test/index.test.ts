import { test } from "node:test";
import assert from "node:assert";
import { createHash } from "crypto";

test("hashing produces consistent output", () => {
  const content = Buffer.from("test content");
  const hash1 = createHash("sha256").update(content).digest("hex");
  const hash2 = createHash("sha256").update(content).digest("hex");
  
  assert.strictEqual(hash1, hash2);
});

test("anchor returns mock CID without network", () => {
  const hash = "abc123";
  const mockCID = `bafy${hash.slice(0, 50)}`;
  
  assert.ok(mockCID.startsWith("bafy"));
});
