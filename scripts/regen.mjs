// Regenerates every file in the repository that a script writes from the
// code, in the order they depend on each other:
//
//   npm run regen            write them all, list what changed
//   npm run regen -- --check only report what is stale (exit 1), the
//                            working tree is left as it was
//   npm run regen -- --all   also the README's translation table
//
// The README's translation table counts every text: almost every UI change
// moves its numbers, so two branches would conflict over it. It is left to
// --all, which the bot runs on main only (one pull request, kept up to date).
//
// CI's "Generated files" workflow (.github/workflows/regen.yml) runs it on
// every pull request from this repository and commits what changed back to
// the branch; `npm run check:fast` runs --check, so a stale file still shows
// up locally before a push. A generator with an expensive input (the
// feature media's pictures, the help docs) is not here: its own command
// writes it, and its test checks it.
//
// Plain Node; the generators that load TypeScript run with tsx.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const tsx = ["--import", "tsx"];

// [name, node arguments, what it writes (files or folders)]. The catalogues
// first: the README's table and the feature catalogue read them.
export const GENERATORS = [
  ["i18n catalogues", ["scripts/i18n.mjs"], ["locales"]],
  ["README translation table", ["scripts/i18n-readme.mjs"], ["README.md", "README.de.md"], { mainOnly: true }],
  ["API clients (sdk)", [...tsx, "scripts/generate-sdk.mjs"], ["sdk/typescript/flowplan.ts", "sdk/python/flowplan_client.py"]],
  ["PostgreSQL schema", [...tsx, "scripts/db-pg-schema.mjs"], ["lib/db-driver/postgres-schema.json"]],
  ["facts.json", [...tsx, "scripts/facts.mjs"], ["facts.json"]],
  ["feature catalogue", [...tsx, "scripts/feature-catalog.mjs"], ["feature-catalog.json"]],
  ["shortcut cards template", [...tsx, "scripts/shortcut-cards.mjs"], ["lib/template-shortcut-cards.ts"]],
  ["workflow node icons", [...tsx, "scripts/node-icon-paths.mjs"], ["lib/workflows/node-icon-paths.ts"]],
  ["display page", ["scripts/display-page.mjs"], ["public/display", "lib/displays/web/assets.ts"]],
  ["Flowlet command line tool", [...tsx, "scripts/flowlet-cli.mjs"], ["sdk/flowlet-cli/dist"]],
  ["docs reference data", ["scripts/docs-reference.mjs"], ["docs/content/reference.json"]],
  ["in-app help (help-docs)", ["scripts/help-docs.mjs"], ["lib/ai/help-docs.json"]],
  // Only ever takes warnings out that are gone.
  ["known hook warnings", ["scripts/lint-hooks.mjs", "--shrink"], ["scripts/lint-hooks-known.json"]],
];

// Every file below the outputs, with its content (null: missing).
function snapshot(paths) {
  const files = new Map();
  const walk = (path) => {
    const full = join(root, path);
    if (!existsSync(full)) return files.set(path, null);
    if (statSync(full).isDirectory()) for (const name of readdirSync(full)) walk(join(path, name));
    else files.set(path, readFileSync(full));
  };
  for (const path of paths) walk(path);
  return files;
}

function changedBetween(before, after) {
  const changed = [];
  for (const path of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(path) ?? null;
    const b = after.get(path) ?? null;
    if (a === null && b === null) continue;
    if (a === null || b === null || !a.equals(b)) changed.push(path);
  }
  return changed.sort();
}

function restore(before, after) {
  for (const path of new Set([...before.keys(), ...after.keys()])) {
    const content = before.get(path) ?? null;
    const full = join(root, path);
    if (content === null) rmSync(full, { force: true });
    else writeFileSync(full, content);
  }
}

function main() {
  const check = process.argv.includes("--check");
  const all = process.argv.includes("--all");
  const generators = GENERATORS.filter(([, , , options]) => all || !options?.mainOnly);
  const outputs = generators.flatMap(([, , paths]) => paths);
  const before = snapshot(outputs);
  const failed = [];
  for (const [name, args] of generators) {
    const started = Date.now();
    const result = spawnSync(process.execPath, args, { cwd: root, encoding: "utf8" });
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    if (result.status !== 0) {
      failed.push(name);
      console.error(`✗ ${name} (${seconds} s)\n${result.stdout}${result.stderr}`);
    } else console.log(`✓ ${name} (${seconds} s)`);
  }
  const after = snapshot(outputs);
  const changed = changedBetween(before, after);
  if (check) restore(before, after);
  if (changed.length) {
    const list = changed.map((path) => `  ${relative(root, join(root, path))}`).join("\n");
    if (check) console.error(`\nStale generated files – run \`npm run regen\` and commit the result:\n${list}`);
    else console.log(`\nRegenerated:\n${list}`);
  } else console.log("\nEvery generated file is current.");
  if (failed.length) console.error(`\nFailed: ${failed.join(", ")}`);
  if (failed.length || (check && changed.length)) process.exit(1);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
