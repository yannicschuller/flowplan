import assert from "node:assert/strict";
import { test } from "node:test";
import { rejectionStatus, zodOrBadRequest } from "./helpers/rejection";
import { tokenResult } from "./helpers/token-result";

test("a token result keeps the original object and its other fields", () => {
  const result = { token: "fake-token", metadata: { name: "Example" } };
  const issued = tokenResult(result);
  assert.strictEqual(issued, result);
  assert.deepEqual(issued, { token: "fake-token", metadata: { name: "Example" } });
});

test("invalid token results disclose no values and cannot pass as command rejections", () => {
  for (const invalid of [null, undefined, "fake-token", [], {}, { token: 42 }, { token: null }, { token: ["fake-token"], status: 400 }]) {
    assert.throws(() => tokenResult(invalid), (error: Error) => {
      assert.ok(error instanceof TypeError);
      assert.equal(error.message, "Expected a command result with a string token");
      assert.equal(error.cause, undefined);
      assert.equal(rejectionStatus(error), undefined);
      assert.equal(zodOrBadRequest(error), false);
      return true;
    });
  }
});
