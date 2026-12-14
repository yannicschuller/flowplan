// The cheap guard checks, before a push (npm run check:fast, under a
// minute): the ones that need no database, server or build and still turned
// CI red most often – only after its 10-17 minutes. They do not replace
// `npm run typecheck` and `npm test`.
//
//   gallery-coverage   every dialog, menu or popover has a gallery scene
//   fr-style           the French catalogue's style rules
//   css-tokens         custom properties defined, the runtime list current
//   release-notes      the curated release notes are valid
//   i18n, i18n-literals  English for every text and message, catalogues
//                      keep their placeholders, no German in the English UI
//   workflows-docs     the docs' node reference names every node
//   regen --check      every generated file (SDK, catalogues, PostgreSQL
//                      schema, facts …) is what `npm run regen` writes; on
//                      a pull request the "Generated files" workflow
//                      commits them, this shows it before the push
//   help-docs --check  lib/ai/help-docs.json matches the flowplan-docs
//                      checkout (skipped without one)
//   i18n --check       what the catalogues still miss (a report, never fails)
//
// The flowplan-docs checkout: FLOWPLAN_DOCS_DIR, else ../flowplan-docs next
// to this repository – from a git worktree, next to its main checkout.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const TESTS = [
  "gallery-coverage",
  "fr-style",
  "css-tokens",
  "release-notes",
  "i18n",
  "i18n-literals",
  "workflows-docs",
].map((name) => `tests/${name}.test.ts`);

function docsDir() {
  if (process.env.FLOWPLAN_DOCS_DIR) return process.env.FLOWPLAN_DOCS_DIR;
  const candidates = [join(root, "..", "flowplan-docs")];
  // A worktree (.claude/worktrees/…): the main checkout's neighbour.
  const common = spawnSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: root, encoding: "utf8" });
  if (common.status === 0 && common.stdout.trim()) candidates.push(join(dirname(common.stdout.trim()), "..", "flowplan-docs"));
  return candidates.map((dir) => resolve(dir)).find((dir) => existsSync(join(dir, "content", "docs")));
}

const docs = docsDir();
const env = { ...process.env, ...(docs ? { FLOWPLAN_DOCS_DIR: docs } : {}) };
const started = Date.now();
const steps = [
  ["guard tests", [process.execPath, "--import", "tsx", "--import", "./tests/helpers/cleanup.mjs", "--test", ...TESTS]],
  ["generated files", [process.execPath, "scripts/regen.mjs", "--check"]],
  ["help-docs", [process.execPath, "scripts/help-docs.mjs", "--check"]],
  ["i18n report", [process.execPath, "scripts/i18n.mjs", "--check"]],
];
const failed = [];
for (const [name, [command, ...args]] of steps) {
  console.log(`\n▶ ${name}`);
  const result = spawnSync(command, args, { cwd: root, env, stdio: "inherit" });
  if (result.status !== 0) failed.push(name);
}
const seconds = Math.round((Date.now() - started) / 1000);
if (!docs) console.log("\ncheck:fast: no flowplan-docs checkout found – the docs checks were skipped (set FLOWPLAN_DOCS_DIR).");
if (failed.length) {
  console.error(`\ncheck:fast: failed – ${failed.join(", ")} (${seconds} s).`);
  process.exit(1);
}
console.log(`\ncheck:fast: passed (${seconds} s).`);
