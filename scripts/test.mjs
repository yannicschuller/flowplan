// `pnpm test`: the test files from the esbuild bundle (scripts/test-bundle.mjs)
// – about half the CPU time of running the sources through tsx, for a build
// of 10–20 s first.
//
//   pnpm test                          every tests/*.test.ts
//   pnpm test tests/a.test.ts …        these files
//   pnpm test --test-name-pattern=x    node --test flags pass through, as do TEST_FLAGS
//
// Up to six named files normally run through tsx: building costs more than
// it saves there. So do the files the bundle leaves out, after the bundled ones.
// `pnpm run test:tsx` runs everything through tsx, as before the bundle.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { BUNDLE_DIR, allTests, bundleTests, bundledPath } from "./test-bundle.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// Even a small bundle pulls in the database migrations via the test preload.
const BUNDLE_FROM = 3;
const FOCUSED_LIMIT = 6;

const args = process.argv.slice(2);
// Node accepts both --option=value and --option value for these test options.
const valueOptions = new Set([
  "--test-concurrency", "--test-name-pattern", "--test-skip-pattern", "--test-shard",
  "--test-timeout", "--test-reporter", "--test-reporter-destination", "--test-isolation", "--experimental-test-isolation",
  "--test-coverage-include", "--test-coverage-exclude", "--test-coverage-branches",
  "--test-coverage-functions", "--test-coverage-lines",
]);
const flags = (process.env.TEST_FLAGS || "").split(/\s+/).filter(Boolean);
const named = [];
for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === "--") {
    named.push(...args.slice(i + 1).map(file => relative(root, resolve(file))));
    break;
  }
  if (!arg.startsWith("-")) {
    named.push(relative(root, resolve(arg)));
    continue;
  }
  flags.push(arg);
  if (valueOptions.has(arg.replaceAll("_", "-"))) {
    const value = args[++i];
    if (value === undefined) {
      console.error(`test: missing value for ${arg}`);
      process.exit(1);
    }
    flags[flags.length - 1] = `${arg}=${value}`;
  }
}
const missing = named.filter((file) => !existsSync(resolve(root, file)));
if (missing.length) {
  console.error(`test: no such file: ${missing.join(", ")}`);
  process.exit(1);
}
const tests = named.length ? named : allTests();

const TSX = ["--import", "tsx", "--import", "./scripts/react-compiler-hooks.mjs", "--import", "./tests/helpers/cleanup.mjs"];
// Stack traces and test locations name the sources, not the chunks.
const BUNDLE = ["--enable-source-maps", "--import", `./${BUNDLE_DIR}/preload.mjs`, "--import", `./${BUNDLE_DIR}/tests/helpers/cleanup.mjs`];

function run(loader, files) {
  if (!files.length) return 0;
  const result = spawnSync(process.execPath, [...loader, "--test", ...flags, ...files], { cwd: root, stdio: "inherit" });
  if (result.error) throw result.error;
  // Ended by a signal (Ctrl+C): a failure, not "no status".
  return result.status ?? 1;
}

// Sharding and shared test processes depend on how the runner groups
// bundled and unbundled files. Keep those groups for both options.
const groupingOption = /^--(test-shard|(?:experimental-)?test-isolation)(=|$)/;
const nodeOptions = (process.env.NODE_OPTIONS ?? "").replace(/["\\]/g, "").split(/\s+/);
const grouped = [...flags, ...nodeOptions].some((flag) => groupingOption.test(flag.replaceAll("_", "-")));
if (tests.length < BUNDLE_FROM || (named.length && tests.length <= FOCUSED_LIMIT && !grouped)) process.exit(run(TSX, tests));

let bundle;
try {
  bundle = await bundleTests(tests);
} catch (error) {
  // esbuild has printed its errors.
  console.error(`test: the bundle could not be built (${error instanceof Error ? error.message.split("\n")[0] : String(error)}). \`pnpm run test:tsx\` runs the sources without it.`);
  process.exit(1);
}
console.log(`test: bundled ${bundle.bundled.length} files in ${bundle.seconds.toFixed(1)} s${bundle.unbundled.length ? `, ${bundle.unbundled.length} run through tsx` : ""}`);
const bundledStatus = run(BUNDLE, bundle.bundled.map(bundledPath));
const tsxStatus = run(TSX, bundle.unbundled);
process.exit(bundledStatus || tsxStatus);
