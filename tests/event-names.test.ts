// Window events of the app are told apart by their name alone: two constants
// with the same name make one feature answer the other's events (a record
// dragged over the sidebar opened an empty record window).
// Database locks (…_LOCK) share a name on purpose.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");

test("no two constants share the name of a window event", () => {
  const seen = new Map<string, string[]>();
  for (const dir of ["components", "lib"])
    for (const file of readdirSync(join(root, dir), { recursive: true, encoding: "utf8" })) {
      if (!/\.tsx?$/.test(file)) continue;
      const source = readFileSync(join(root, dir, file), "utf8");
      for (const [, constant, name] of source.matchAll(/const ([A-Z][A-Z0-9_]*) = "(flowplan:[a-z0-9:-]+)"/g))
        if (!constant.endsWith("_LOCK")) seen.set(name, [...(seen.get(name) ?? []), `${dir}/${file} ${constant}`]);
    }
  assert.ok(seen.size > 5, "the constants are found");
  assert.deepEqual([...seen].filter(([, places]) => places.length > 1), []);
});
