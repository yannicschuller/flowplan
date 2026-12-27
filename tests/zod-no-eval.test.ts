// The page's policy has no 'unsafe-eval': Zod must not even try `new Function`
// in the browser (instrumentation-client.ts), Firefox reports each attempt.
import assert from "node:assert/strict";
import { test } from "node:test";

test("the client's start switches off Zod's attempt to compile", async () => {
  const listeners: string[] = [];
  (globalThis as { window?: unknown }).window = { addEventListener: (name: string) => void listeners.push(name) };
  await import("../instrumentation-client");
  delete (globalThis as { window?: unknown }).window;
  assert.deepEqual(listeners, ["popstate"]);

  const real = globalThis.Function;
  let tried = 0;
  globalThis.Function = new Proxy(real, {
    construct: (target, args) => (tried++, Reflect.construct(target, args)),
    apply: (target, self, args) => (tried++, Reflect.apply(target, self, args)),
  });
  try {
    const { z } = await import("zod");
    assert.equal(z.config().jitless, true);
    assert.deepEqual(z.object({ a: z.string() }).parse({ a: "x" }), { a: "x" });
  } finally {
    globalThis.Function = real;
  }
  assert.equal(tried, 0);
});
