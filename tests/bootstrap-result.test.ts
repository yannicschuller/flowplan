import assert from "node:assert/strict";
import { test } from "node:test";
import type { JSONType } from "zod";
import { bootstrapId, namedBootstrapEntries, namedBootstrapEntry } from "./helpers/bootstrap-result";

test("bootstrap ids need no name and keep the exact string", () => {
  assert.equal(bootstrapId({ id: " 001 ", role: "owner" }), " 001 ");
});

test("named bootstrap entries keep their identity, order and additional fields", () => {
  const first = { id: "one", name: "First", metadata: { guest: false } };
  const second = { id: "two", name: "Second", role: "editor" };
  const entries = [first, second];
  assert.strictEqual(namedBootstrapEntry(first), first);
  const result = namedBootstrapEntries(entries);
  assert.strictEqual(result, entries);
  assert.strictEqual(result[0], first);
  assert.strictEqual(result[1], second);
  assert.deepEqual(first.metadata, { guest: false });
  assert.deepEqual(namedBootstrapEntries([]), []);
});

test("malformed bootstrap ids and names fail without exposing response data", () => {
  const invalidIds: (JSONType | undefined)[] = [undefined, null, "private", [], {}, { id: 42 }, { id: null }, { id: ["private"], name: "private" }];
  for (const value of invalidIds) {
    assert.throws(() => bootstrapId(value), { name: "TypeError", message: "Expected a bootstrap entry with a string id" });
  }
  const valid = { id: "id", name: "name" };
  const invalidEntries: (JSONType | undefined)[] = [undefined, null, "private", [], { name: "private" }, { id: "private" }, { id: "private", name: 42 }, { id: 42, name: "private" }];
  for (const value of invalidEntries) {
    assert.throws(() => namedBootstrapEntry(value), { name: "TypeError", message: "Expected a bootstrap entry with a string id and name" });
    if (!Array.isArray(value)) assert.throws(() => namedBootstrapEntries(value), TypeError);
    if (value !== undefined) {
      assert.throws(() => namedBootstrapEntries([valid, value]), { name: "TypeError", message: "Expected bootstrap entries with string ids and names" });
    }
  }
});
