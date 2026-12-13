import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("Tailwind registrations for partial JSX migrations are current", () => {
  execFileSync(process.execPath, ["scripts/partial-utilities.mjs"], { stdio: "pipe" });
});

test("CSS partials point to JSX files containing the migrated class", () => {
  const partials: { selector: string; to: string[] }[] = JSON.parse(
    readFileSync(".claude/skills/sync-upstream/css-partials.json", "utf8"),
  );
  const tokens = new Map<string, Set<string>>();
  for (const { selector, to } of partials) {
    assert.ok(to.length, `Missing JSX target for ${selector}`);
    for (const file of to) {
      assert.match(file, /\.tsx$/);
      if (!tokens.has(file)) tokens.set(file, new Set(readFileSync(file, "utf8").split(/[^\w-]+/)));
      assert.ok(tokens.get(file)?.has(selector.slice(1)), `${file} is missing ${selector}`);
    }
  }
});
