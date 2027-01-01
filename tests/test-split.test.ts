// How CI splits the tests over its runners (scripts/test-split.mjs): every
// file runs on exactly one of them, whatever scripts/test-times.json says.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
// @ts-ignore – plain JavaScript module
import { ALONE, filesOf, learn, reportTimes, split } from "../scripts/test-split.mjs";

const script = "scripts/test-split.mjs";
const names = (folder: string, ending: string) => readdirSync(folder).filter((name) => name.endsWith(ending)).map((name) => `${folder}/${name}`).sort();
const workflow = (name: string) => readFileSync(`.github/workflows/${name}`, "utf8");

test("every test file runs on exactly one of CI's runners", () => {
  const shards = (source: string, job: string) => source.slice(source.indexOf(`\n  ${job}:\n`)).match(/\n +shard: \[([\d, ]+)\]/)![1].split(",").map(Number);
  const ci = workflow("ci.yml");
  const browser = workflow("browser.yml");
  const all: Record<string, string[]> = {
    unit: names("tests", ".test.ts"),
    db: execFileSync(process.execPath, ["scripts/db-tests.mjs"], { encoding: "utf8" }).trim().split("\n").sort(),
    browser: names("tests/browser", ".spec.ts").filter((file) => !ALONE.includes(file)),
  };
  for (const [kind, matrix, count] of [
    ["unit", shards(ci, "unit"), Number(ci.match(/SHARD: \$\{\{ matrix\.shard \}\}\/(\d+)\n +TEST_KIND: unit/)![1])],
    ["db", shards(ci, "postgres-tests"), Number(ci.match(/SHARD: \$\{\{ matrix\.shard \}\}\/(\d+)\n +TEST_KIND: db/)![1])],
    ["browser", shards(browser, "shard"), Number(browser.match(/SHARDS: "(\d+)"/)![1])],
  ] as const) {
    assert.deepEqual(matrix, Array.from({ length: count }, (_, i) => i + 1), `${kind}: the matrix names every runner`);
    const files = matrix.flatMap((n) => execFileSync(process.execPath, [script, kind, `${n}/${count}`], { encoding: "utf8" }).trim().split("\n"));
    assert.deepEqual(files.sort(), all[kind], kind);
  }
  const alone = browser.slice(browser.indexOf("\n  e2ee:\n"));
  for (const file of ALONE) assert.ok(alone.includes(file), `${file} has a job of its own`);
});

test("the longest files go first, each to the runner with the least; unknown files count as the average", () => {
  const runners = split(["a", "b", "c", "d", "new"], 2, { other: 10, files: { a: 50, b: 30, gone: 99 } });
  assert.deepEqual(runners.map((r: { files: string[] }) => r.files), [["a", "new"], ["b", "c", "d"]]);
});

test("a runner that does not exist or has nothing to do is an error, not a run of everything", () => {
  for (const args of [["unit"], ["unit", "0/3"], ["unit", "4/3"], ["nothing", "1/3"], ["browser", "99999/99999"]]) assert.notEqual(spawnSync(process.execPath, [script, ...args]).status, 0, args.join(" "));
});

test("the times come from the jobs' logs: long files by name, the rest as one average", () => {
  const spec = (ms: number) => ({ tests: [{ results: [{ duration: ms }, { duration: ms }] }] });
  assert.deepEqual([...reportTimes({ suites: [{ file: "a.spec.ts", specs: [spec(1000)], suites: [{ specs: [spec(500)] }] }] })], [["tests/browser/a.spec.ts", 3]]);
  const log = ["x", "y", "z", "w"].map((name) => `2027-01-01T00:00:00Z test-time unit 4.0 tests/${name}.test.ts`).join("\n");
  assert.deepEqual(learn(`${log}\n2027-01-01T00:00:00Z test-time unit 84.4 tests/long.test.ts`), { unit: { other: 4, files: { "tests/long.test.ts": 84 } } });
});
