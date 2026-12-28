// The page's policy has no 'unsafe-eval': Zod must not even try `new Function`
// in the browser (modules/shared/zod-config.ts), Firefox reports each attempt.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInThisContext } from "node:vm";
import { ZOD_CONFIG_SCRIPT } from "../modules/shared/zod-config";

test("the client's start switches off Zod's attempt to compile", async () => {
  // Fork: a script of the document (src/routes/__root.tsx) instead of
  // instrumentation-client.ts; src/client.tsx adds the popstate listener first.
  runInThisContext(ZOD_CONFIG_SCRIPT);
  const root = readFileSync("src/routes/__root.tsx", "utf8");
  assert.match(root, /<script nonce=\{nonce\} dangerouslySetInnerHTML=\{\{ __html: ZOD_CONFIG_SCRIPT \}\} \/>/);
  const client = readFileSync("src/client.tsx", "utf8");
  assert.ok(client.indexOf('addEventListener("popstate", hideLayerState)') > 0);
  assert.ok(client.indexOf('addEventListener("popstate", hideLayerState)') < client.indexOf("hydrateRoot(\n"));

  const real = globalThis.Function;
  let tried = 0;
  globalThis.Function = new Proxy(real, {
    construct: (target, args) => (tried++, Reflect.construct(target, args)),
    // Called or constructed, Function does the same.
    apply: (target, _self, args) => (tried++, Reflect.construct(target, args)),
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
