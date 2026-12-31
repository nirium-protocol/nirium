import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildPaidCallReceipt,
  capToStroops,
  isWithinSpendCap,
  sha256Json,
} from "../src/shared.js";

test("USD spend cap is converted to seven-decimal USDC units", () => {
  assert.equal(capToStroops("0.05"), 500_000n);
  assert.equal(isWithinSpendCap("100000", "0.05"), true);
  assert.equal(isWithinSpendCap("500000", "0.05"), true);
  assert.equal(isWithinSpendCap("500001", "0.05"), false);
});

test("invalid caps and malformed amounts fail closed", () => {
  assert.throws(() => capToStroops("0"));
  assert.throws(() => capToStroops("-1"));
  assert.throws(() => capToStroops("0.00000001"));
  assert.equal(isWithinSpendCap("not-an-integer", "0.05"), false);
});

test("JSON hashing is stable for object key order", () => {
  assert.equal(sha256Json({ b: 2, a: 1 }), sha256Json({ a: 1, b: 2 }));
});

test("receipt contains only hashes and settlement metadata, not raw call data", () => {
  const args = { query: "private input" };
  const result = { answer: "private result" };
  const receipt = buildPaidCallReceipt({
    toolName: "lookup_status",
    args,
    result,
    amount: "100000",
    asset: "CUSDC",
    transaction: "tx-hash",
  });
  assert.equal(receipt.argumentsSha256, sha256Json(args));
  assert.equal(receipt.resultSha256, sha256Json(result));
  assert.equal(receipt.price.amount, "100000");
  assert.equal("query" in receipt, false);
  assert.equal("answer" in receipt, false);
});

test("receipt refuses incomplete settlement metadata", () => {
  assert.throws(() => buildPaidCallReceipt({
    toolName: "lookup_status",
    args: {},
    result: {},
    amount: "100000",
    asset: "CUSDC",
    transaction: "",
  }));
});
