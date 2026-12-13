import assert from "node:assert/strict";
import test from "node:test";
import { observeOfflineRead } from "../modules/offline/ui/offline-read";

test("a delayed offline read cannot replace a new account's result after cleanup", async () => {
  const seen: string[] = [];
  const old = Promise.withResolvers<string>();
  const cancel = observeOfflineRead(old.promise, value => seen.push(value));
  cancel();
  observeOfflineRead(Promise.resolve("current"), value => seen.push(value));
  old.resolve("previous");
  await old.promise;
  assert.deepEqual(seen, ["current"]);
});

test("offline read failures are handled without logging stored content", async t => {
  const warn = t.mock.method(console, "warn", () => undefined);
  observeOfflineRead(Promise.reject(new Error("private record")), () => assert.fail());
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(warn.mock.callCount(), 1);
  assert.doesNotMatch(String(warn.mock.calls[0].arguments), /private record/);
});
