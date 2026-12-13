import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import { hasStatus, isZodRejection, rejectionMessage, rejectionStatus, statusOrZod, zodOrBadRequest } from "./helpers/rejection";

test("a matching status is numeric, including on inherited errors", async () => {
  class Refusal extends Error {
    get status() { return 403; }
  }
  await assert.rejects(Promise.reject(new Refusal()), statusOrZod(403));
  assert.equal(hasStatus({ status: 413 }, 400, 413), true);
  assert.equal(hasStatus({ status: 403 }, 400, 413), false);
  for (const cause of [null, undefined, "400", {}, { status: null }, { status: "400" }, { status: [400] }, { status: 401 }]) {
    assert.equal(statusOrZod(400)(cause), false);
  }
});

test("only the bad request predicate accepts a Zod error by name", async () => {
  const failure = z.number().safeParse("invalid");
  assert.ok(!failure.success);
  await assert.rejects(Promise.reject(failure.error), statusOrZod(400));
  assert.equal(statusOrZod(403)(failure.error), false);
  assert.equal(hasStatus(failure.error, 400), false);
  assert.equal(zodOrBadRequest({ status: 400 }), true);
  assert.equal(zodOrBadRequest({ status: "400" }), false);
  await assert.rejects(assert.rejects(Promise.reject({ status: "403" }), statusOrZod(403)), assert.AssertionError);
  for (const status of [403, "invalid", null, undefined]) {
    assert.equal(statusOrZod(400)({ name: "ZodError", status }), true);
  }
  assert.equal(statusOrZod(400)({ name: "Error", message: "ZodError" }), false);
});

test("rejection predicates read each field once and short-circuit in order", () => {
  const reads: string[] = [];
  const cause = {
    get status() { reads.push("status"); return 403; },
    get name() { reads.push("name"); return "ZodError"; },
    get message() { reads.push("message"); return "denied"; },
  };
  assert.equal(statusOrZod(403)(cause), true);
  assert.equal(statusOrZod(401)(cause), false);
  assert.deepEqual(reads, ["status", "status"]);
  reads.length = 0;
  assert.equal(statusOrZod(400)(cause), true);
  assert.deepEqual(reads, ["status", "name"]);
  reads.length = 0;
  assert.equal(zodOrBadRequest(cause), true);
  assert.deepEqual(reads, ["name"]);
  reads.length = 0;
  assert.equal(rejectionStatus(cause) ?? (isZodRejection(cause) ? 400 : 500), 403);
  assert.equal(rejectionMessage(cause), "denied");
  assert.deepEqual(reads, ["status", "message"]);
});

test("invalid fields cannot become fallback codes or appear in diagnostics", () => {
  assert.equal(rejectionStatus({}) ?? 500, 500);
  assert.equal(rejectionStatus({ status: null }) ?? 400, 400);
  assert.equal(rejectionStatus({ status: 0 }) ?? 400, 0);
  for (const cause of [null, undefined, { status: "private" }, { status: false }, { status: NaN }, { status: {} }]) {
    assert.throws(() => rejectionStatus(cause) ?? 400, { name: "TypeError", message: "Invalid rejection status" });
  }
  assert.throws(() => rejectionMessage({ message: ["private"] }), { name: "TypeError", message: "Invalid rejection message" });
});
