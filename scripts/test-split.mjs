// Splits the tests over CI's runners by how long they take, not by how many
// there are: with `--shard` the browser specs took 8 minutes on one runner
// and 20 on another, and the slowest one decides when a pull request can
// merge.
//
//   node scripts/test-split.mjs browser 3/12     the spec files of runner 3
//   node scripts/test-split.mjs unit 1/3         the same for `npm test`
//   node scripts/test-split.mjs db 1/4           and for `npm run test:db`
//   node scripts/test-split.mjs times browser report.json
//                                                times from a Playwright JSON report
//   node scripts/test-split.mjs learn log …      writes scripts/test-times.json
//
// scripts/test-times.json names the files that take clearly longer than the
// rest; every other file, a new one too, counts as `other`. The numbers only
// decide the balance: each file runs on exactly one runner whatever they say
// (tests/test-split.test.ts). CI's jobs print lines "test-time <kind>
// <seconds> <file>"; when the runners drift apart, save the logs of one run
// (all jobs, not the nightly one, which runs every spec twice) and `learn`.
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TIMES = join(root, "scripts/test-times.json");
// These two run in a job of their own (browser.yml, e2ee).
export const ALONE = ["tests/browser/e2ee.spec.ts", "tests/browser/mobile-drawer-smooth.spec.ts"];

const list = (folder, ending) =>
  readdirSync(join(root, folder))
    .filter((name) => name.endsWith(ending))
    .sort()
    .map((name) => `${folder}/${name}`);

export function filesOf(kind) {
  if (kind === "browser") return list("tests/browser", ".spec.ts").filter((file) => !ALONE.includes(file));
  if (kind === "unit") return list("tests", ".test.ts");
  if (kind === "db") return execFileSync(process.execPath, [join(root, "scripts/db-tests.mjs")], { encoding: "utf8" }).trim().split("\n");
  throw new Error(`Unknown kind of tests: ${kind} (browser, unit or db)`);
}

// The longest first, each to the runner with the least so far.
export function split(files, count, { other, files: known }) {
  const time = (file) => known[file] ?? other;
  const runners = Array.from({ length: count }, () => ({ seconds: 0, files: [] }));
  for (const file of [...files].sort((a, b) => time(b) - time(a) || (a < b ? -1 : 1))) {
    const runner = runners.reduce((least, next) => (next.seconds < least.seconds ? next : least));
    runner.files.push(file);
    runner.seconds += time(file);
  }
  return runners;
}

// Seconds per spec file of a Playwright JSON report, every attempt counted.
export function reportTimes(report) {
  const seconds = (suite) =>
    (suite.specs ?? []).reduce((sum, spec) => sum + spec.tests.reduce((all, test) => all + test.results.reduce((ms, r) => ms + r.duration, 0), 0), 0) / 1000 +
    (suite.suites ?? []).reduce((sum, inner) => sum + seconds(inner), 0);
  const times = new Map();
  for (const suite of report.suites) {
    const file = `tests/browser/${suite.file}`;
    times.set(file, (times.get(file) ?? 0) + seconds(suite));
  }
  return times;
}

// The files that take at least twice the average by name, the rest as one
// average.
export function learn(logs) {
  const kinds = {};
  for (const [, kind, seconds, file] of logs.matchAll(/\btest-time (browser|unit|db) ([\d.]+) (\S+)/g)) (kinds[kind] ??= {})[file] = Number(seconds);
  for (const [kind, times] of Object.entries(kinds)) {
    const all = Object.entries(times);
    const average = all.reduce((sum, [, s]) => sum + s, 0) / all.length;
    const long = all.filter(([, s]) => s >= 2 * average);
    const rest = all.filter(([, s]) => s < 2 * average);
    kinds[kind] = {
      other: Math.round((rest.reduce((sum, [, s]) => sum + s, 0) / Math.max(1, rest.length)) * 10) / 10,
      files: Object.fromEntries(long.map(([file, s]) => [file, Math.round(s)]).sort(([a], [b]) => (a < b ? -1 : 1))),
    };
  }
  return kinds;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [what, ...rest] = process.argv.slice(2);
  if (what === "times") {
    const [kind, path] = rest;
    for (const [file, s] of reportTimes(JSON.parse(readFileSync(path, "utf8")))) console.log(`test-time ${kind} ${s.toFixed(1)} ${file}`);
  } else if (what === "learn") {
    const known = JSON.parse(readFileSync(TIMES, "utf8"));
    const learned = learn(rest.map((path) => readFileSync(path, "utf8")).join("\n"));
    if (!Object.keys(learned).length) throw new Error("No lines \"test-time <kind> <seconds> <file>\" in these logs.");
    writeFileSync(TIMES, `${JSON.stringify({ ...known, ...learned }, null, 2)}\n`);
  } else {
    const [, index, count] = /^(\d+)\/(\d+)$/.exec(rest[0] ?? "") ?? [];
    if (!index || +index < 1 || +index > +count) throw new Error("Which runner? For example: node scripts/test-split.mjs browser 3/12");
    const { files } = split(filesOf(what), +count, JSON.parse(readFileSync(TIMES, "utf8"))[what])[index - 1];
    // Without files Playwright and node --test would run everything.
    if (!files.length) throw new Error(`Runner ${rest[0]} has no files: more runners than test files?`);
    console.log(files.join("\n"));
  }
}
