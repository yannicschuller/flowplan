// React's two rules for hooks over the whole interface, with oxlint (a native
// binary: TypeScript 7 has no library ESLint's parser could use, and it takes
// half a second instead of 45):
//
//   rules-of-hooks    a hook called in a condition, a loop or after a return
//   exhaustive-deps   an effect, memo or callback that reads a value its list
//                     of dependencies does not name, so it works with an old one
//
//   npm run lint              fails for a warning that is new
//   npm run lint -- --all     also prints the known ones
//   npm run lint -- --shrink  takes out of the list what is gone
//                             (npm run regen does it too)
//
// The warnings there were when the check came (scripts/lint-hooks-known.json,
// how many per file and rule) stay allowed; the list may only shrink. They
// were looked at one by one, the real faults among them are fixed. A new one
// is either a fault, or meant so: then `// eslint-disable-next-line
// react-hooks/exhaustive-deps -- <why>` above the list of dependencies.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
export const KNOWN_FILE = "scripts/lint-hooks-known.json";
const NOTE = "Warnings of npm run lint that were there when the check came, per file and rule. It may only shrink: npm run lint -- --shrink takes out what is gone.";

// The findings of `paths` (files or folders below `cwd`).
export function findings(paths = ["components", "lib", "app"], cwd = root) {
  const oxlint = join(dirname(createRequire(import.meta.url).resolve("oxlint/package.json")), "bin/oxlint");
  const run = spawnSync(process.execPath, [oxlint, "-c", join(root, ".oxlintrc.json"), "--format", "json", ...paths], { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  let result;
  try {
    result = JSON.parse(run.stdout);
  } catch {
    throw new Error(`oxlint did not run: ${run.error?.message || run.stderr || run.stdout || `exit ${run.status}`}`);
  }
  // A path that is gone, or a changed name of a rule, must not pass as clean.
  if (!result.number_of_files) throw new Error("oxlint looked at no files.");
  return result.diagnostics
    .map((d) => {
      const rule = /\(([\w-]+)\)/.exec(d.code ?? "")?.[1] ?? "syntax";
      const place = d.labels?.at(-1)?.span ?? {};
      return { file: d.filename.split("\\").join("/"), rule, line: place.line ?? 1, message: d.message, help: d.help ?? "" };
    })
    .filter((f) => (f.rule === "rules-of-hooks" ? mayUseHooks(join(cwd, f.file)) : !COUNTER.test(f.message)))
    .sort((a, b) => a.file.localeCompare(b.file, "en") || a.line - b.line);
}

// A ref read in the cleanup of an effect. The rule means elements; here such
// refs are counters and flags ("is this answer still asked for?"), which are
// meant to be read as late as that.
const COUNTER = /^The ref's value `\.current` is accessed directly in the effect cleanup function/;

// Server code has functions called `use` or `useFile` that are no hooks.
function mayUseHooks(path) {
  return path.endsWith(".tsx") || /from ["']react["']/.test(readFileSync(path, "utf8"));
}

// { "components/x.tsx": { "exhaustive-deps": 2 } }
export function count(list) {
  const counts = {};
  for (const { file, rule } of list) (counts[file] ??= {})[rule] = (counts[file][rule] ?? 0) + 1;
  return counts;
}

// The findings of every file and rule with more of them than are known –
// which of them is the new one, a number cannot say.
export function fresh(list, known) {
  const now = count(list);
  return list.filter(({ file, rule }) => now[file][rule] > (known[file]?.[rule] ?? 0));
}

// The list with no number higher than before and nothing new in it.
export function shrunk(list, known) {
  const now = count(list);
  const next = {};
  for (const file of Object.keys(known).sort((a, b) => a.localeCompare(b, "en")))
    for (const rule of Object.keys(known[file]).sort()) {
      const left = Math.min(known[file][rule], now[file]?.[rule] ?? 0);
      if (left) (next[file] ??= {})[rule] = left;
    }
  return next;
}

export const readKnown = () => (existsSync(join(root, KNOWN_FILE)) ? JSON.parse(readFileSync(join(root, KNOWN_FILE), "utf8")).files : {});
const total = (counts) => Object.values(counts).reduce((sum, rules) => sum + Object.values(rules).reduce((a, b) => a + b, 0), 0);
const show = (list, known) => {
  for (const f of list) console.log(`${f.file}:${f.line}  ${f.rule}  ${f.message}${known?.[f.file]?.[f.rule] ? `  (${known[f.file][f.rule]} known in this file)` : ""}`);
};

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const known = readKnown();
  const list = findings();
  if (process.argv.includes("--shrink")) {
    const next = shrunk(list, known);
    writeFileSync(join(root, KNOWN_FILE), `${JSON.stringify({ "//": NOTE, files: next }, null, 2)}\n`);
    console.log(`${KNOWN_FILE}: ${total(next)} known warnings (${total(known) - total(next)} taken out).`);
  } else {
    if (process.argv.includes("--all")) show(list);
    const added = fresh(list, known);
    if (added.length) {
      console.error(`\nNew warnings of React's rules for hooks:\n`);
      show(added, known);
      console.error(`\nName the value in the list of dependencies, or say above it why not:\n  // eslint-disable-next-line react-hooks/exhaustive-deps -- <why>\n(${KNOWN_FILE} may only shrink.)`);
      process.exit(1);
    }
    console.log(`lint: no new warnings (${total(count(list))} known).`);
  }
}
