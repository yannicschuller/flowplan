// Scripts of the CI workflows that decide something: which gallery scenes a
// pull request's screenshots show (scripts/gallery/pr-scenes.ts) and how the
// nightly flake report counts (scripts/flake-report.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { FALLBACK, MAX, isUiFile, scenesFor } from "../scripts/gallery/pr-scenes";
import { SCENES } from "../scripts/gallery/scenes";
// @ts-ignore – plain JavaScript module
import { collect, markdown } from "../scripts/flake-report.mjs";

test("PR screenshots: only interface files, covered scenes first, a fallback, a limit", () => {
  assert.ok(isUiFile("components/chat/chat-dialogs.tsx"));
  assert.ok(isUiFile("app/globals.css"));
  assert.ok(isUiFile("app/(app)/page.tsx"));
  assert.ok(!isUiFile("app/api/[...path]/route.ts"));
  assert.ok(!isUiFile("lib/db.ts"));
  assert.ok(!isUiFile("tests/browser/chat.spec.ts"));
  assert.deepEqual(scenesFor(["lib/db.ts", "README.md"]), { scenes: [], files: {}, dropped: [] }, "no interface file: nothing to render");

  const covered = SCENES.find((s) => s.covers?.length)!;
  const file = covered.covers![0];
  assert.ok(scenesFor([file]).scenes.includes(covered.id), `${file} → ${covered.id}`);
  assert.deepEqual(scenesFor(["app/globals.css"]).scenes, FALLBACK);
  const ids = new Set(SCENES.map((s) => s.id));
  for (const id of FALLBACK) assert.ok(ids.has(id), `fallback scene ${id} exists`);

  const many = scenesFor(SCENES.flatMap((s) => s.covers ?? []));
  assert.equal(many.scenes.length, MAX);
  assert.ok(many.dropped.length > 0);
  for (const id of many.scenes) assert.ok(ids.has(id));
});

const report = (tests: { status: string; results?: { status: string }[] }[], file = "chat.spec.ts", line = 10) => ({
  config: { rootDir: "tests/browser" },
  suites: [{ title: file, specs: [{ title: "sends a message", file, line, tests: tests.map((t) => ({ projectName: "desktop", results: [], ...t })) }] }],
});

test("flake report: flaky across retries and repeats, failing every time apart", () => {
  const result = collect([
    report([{ status: "expected" }, { status: "flaky", results: [{ status: "failed" }, { status: "passed" }] }]),
    report([{ status: "expected" }, { status: "unexpected", results: [{ status: "failed" }, { status: "failed" }] }], "journal.spec.ts", 5),
    report([{ status: "unexpected" }, { status: "unexpected" }], "e2ee.spec.ts", 3),
    report([{ status: "expected" }, { status: "expected" }], "home.spec.ts", 1),
  ]);
  assert.equal(result.total, 4);
  assert.deepEqual(
    result.flaky.map((r: { spec: string; runs: number; passed: number; flaky: number; failed: number }) => [r.spec, r.runs, r.passed, r.flaky, r.failed]),
    [
      ["tests/browser/chat.spec.ts:10", 2, 1, 1, 0],
      ["tests/browser/journal.spec.ts:5", 2, 1, 0, 1],
    ],
  );
  assert.deepEqual(result.failing.map((r: { spec: string }) => r.spec), ["tests/browser/e2ee.spec.ts:3"]);
  const text = markdown(result);
  assert.match(text, /2 flaky, 1 failing every time/);
  assert.match(text, /\*\*Flaky:\*\*/);
  assert.match(markdown(collect([report([{ status: "expected" }])])), /No flaky or failing specs/);
});
