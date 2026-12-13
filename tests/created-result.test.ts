import assert from "node:assert/strict";
import { test } from "node:test";
import { ZodError } from "zod";
import { createdResult } from "./helpers/created-result";

test("a creation result keeps the original object and all its fields", () => {
  const result = { id: "page", version: 2, metadata: { title: "Notes" } };
  const created = createdResult(result);
  assert.strictEqual(created, result);
  assert.deepEqual(created, { id: "page", version: 2, metadata: { title: "Notes" } });
});

test("a creation result must be an object with a string id", () => {
  for (const invalid of [null, undefined, "page", [], {}, { id: 42 }, { id: null }]) {
    assert.throws(() => createdResult(invalid), ZodError);
  }
});
