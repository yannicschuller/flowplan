// The cheap guard checks, before a push (pnpm run check:fast, under a
// minute): the ones that need no database, server or build and still turned
// CI red most often – only after its 10-17 minutes. They do not replace
// `pnpm run typecheck` and `pnpm test`.
//
//   gallery-coverage   every dialog, menu or popover has a gallery scene
//   fr-style           the French catalogue's style rules
//   css-tokens         custom properties defined, the runtime list current
//   css-scale          no new raw px corners, font sizes or hex colours
//                      (the allow-list only shrinks, #1354)
//   release-notes      the curated release notes are valid
//   i18n, i18n-literals  English for every text and message, catalogues
//                      keep their placeholders, no German in the English UI
//   i18n-parts         the catalogue parts (modules/i18n/catalog-parts.json)
//                      follow the code
//   workflows-docs     the docs' node reference names every node
//   regen --check      every generated file (SDK, catalogues, PostgreSQL
//                      schema, facts …) is what `pnpm run regen` writes; on
//                      a pull request the "Generated files" workflow
//                      commits them, this shows it before the push
//   docs-content       the documentation in docs/: links, anchors, markers,
//                      screenshots, reference data, word limits
//   help-docs --check  modules/ai/help-docs.json matches docs/content/docs
//   i18n --check       what the catalogues still miss (a report, never fails)
//   lint-css, lint     CSS lint and type-aware Oxlint, as in pnpm run lint
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const TESTS = [
  "gallery-coverage",
  "fr-style",
  "css-tokens",
  "css-scale",
  "release-notes",
  "i18n",
  "i18n-literals",
  "i18n-parts",
  "workflows-docs",
  "docs-content",
].map((name) => `tests/${name}.test.ts`);

const started = Date.now();
const steps = [
  ["guard tests", [process.execPath, "--import", "tsx", "--import", "./tests/helpers/cleanup.mjs", "--test", ...TESTS]],
  ["generated files", [process.execPath, "scripts/regen.mjs", "--check"]],
  ["help-docs", [process.execPath, "scripts/help-docs.mjs", "--check"]],
  ["i18n report", [process.execPath, "scripts/i18n.mjs", "--check"]],
  ["lint-css", [process.execPath, "scripts/lint-css.mjs"]],
  ["lint", [process.execPath, "node_modules/oxlint/bin/oxlint", "--type-aware"]],
];
const failed = [];
for (const [name, [command, ...args]] of steps) {
  console.log(`\n▶ ${String(name)}`);
  const result = spawnSync(command, args, { cwd: root, stdio: "inherit" });
  if (result.status !== 0) failed.push(name);
}
const seconds = Math.round((Date.now() - started) / 1000);
if (failed.length) {
  console.error(`\ncheck:fast: failed – ${failed.join(", ")} (${seconds} s).`);
  process.exit(1);
}
console.log(`\ncheck:fast: passed (${seconds} s).`);
