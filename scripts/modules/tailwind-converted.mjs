// Which folders are converted to Tailwind, and the checks that keep the
// three places naming them in step (tests/tailwind-converted.test.ts). A
// file can stand for its folder while the rest of the folder is not
// converted yet: `@source "<file>"` and files "<file>".
//
//   modules/ui/ui/tailwind.css    `@source "<folder>"`: Tailwind scans the folder for utilities;
//                                 no `@source not "<path>"` takes part of it out again
//   .oxlintrc.json                an override with the shadcn/* rules of REQUIRED_RULES at
//                                 "error", files "<folder>/**"; no later override turns them
//                                 off there, no ignore pattern skips it
//   sync-upstream/rewrites.json   CSS entries: the upstream rules the folder's code replaced
//
// Paths are literal: no "." or ".." segment (Oxlint matches override globs
// without resolving them, so "a/../a/x.tsx" would name the file for this check
// and nothing for Oxlint). An @source path may only start with "../" segments,
// to leave the entry's folder.
//
// - the @source folders and the lint folders are the same set;
// - a CSS entry's code targets (`to` that is not CSS) lie in converted folders or prove an inline utility migration;
// - no style sheet has a rule using a class prefix a CSS entry lists, except
//   the entry's own CSS targets: an upstream rule that merged cleanly would
//   otherwise style converted markup again, unnoticed;
// - a CSS entry's `from` sheet has no rule of a key the entry names: a rule
//   the fork moved out of it is not there again;
// - converted code has no arbitrary value in px (`p-[13px]`, `max-[600px]:`):
//   the nearest value of the scale, else rem (docs/research/tailwind-v4.md §4).
//   shadcn/no-arbitrary-values allows the rem ones, so this check is the px half.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { parse } from "@babel/parser";
import { compile } from "tailwindcss";
import postcss from "postcss";
import { classesOf, cssRulesOf, isCssEntry } from "../../.claude/skills/sync-upstream/css-rules.mjs";

export const TAILWIND_CSS = "modules/ui/ui/tailwind.css";
export const OXLINTRC = ".oxlintrc.json";
export const REWRITES = ".claude/skills/sync-upstream/rewrites.json";

// A converted file named on its own (no glob), while the rest of its folder is not converted yet.
const CONVERTED_FILE = /^[^*?{[]+\/[^/*?{[]+\.(tsx|ts|jsx|js)$/;

// The shadcn/* rules a converted path needs at "error" (docs/research/tailwind-v4.md §6, U1).
export const REQUIRED_RULES = ["shadcn/no-unknown-classes", "shadcn/no-raw-colors", "shadcn/no-arbitrary-values", "shadcn/require-static-classes"];

// "." and ".." segments of a path (after the leading "../" an @source path may have).
const dotSegments = (p, leadingUp = false) => (leadingUp ? p.replace(/^(\.\.\/)+/, "") : p).split("/").some((s) => s === "." || s === "..");

// A glob reduced to its folder: "modules/viewers/ui/**/*.tsx" → "modules/viewers/ui".
export function folderOf(glob) {
  const parts = path.posix.normalize(glob).split("/");
  const firstGlob = parts.findIndex((p) => /[*?{[]/.test(p));
  return (firstGlob < 0 ? parts : parts.slice(0, firstGlob)).join("/").replace(/\/$/, "");
}

// The paths of the `@source "<path>"` lines (`not`: of the `@source not "<path>"` lines; never
// `inline(…)`), repository-relative and as written (globs kept).
export function sourcePaths(cssText, cssPath, not = false) {
  const out = [];
  postcss.parse(cssText).walkAtRules("source", (rule) => {
    const params = rule.params.trim();
    const m = (not ? params.replace(/^not\s+/, "\0") : params).match(/^(\0?)(["'])(.*)\2$/);
    if (m && Boolean(m[1]) === not) out.push({ written: m[3], path: path.posix.join(path.posix.dirname(cssPath), m[3]) });
  });
  return out;
}

// The folders of the `@source "<path>"` lines (not `@source not …`, not `inline(…)`), repository-relative.
export function sourceFolders(cssText, cssPath) {
  return [...new Set(sourcePaths(cssText, cssPath).map((s) => folderOf(s.path)))].sort();
}

// `@source` paths with "." or ".." segments (other than the leading "../"), and
// `@source not "<path>"` lines that take converted code out of the scan.
// `files`: tracked files; a folder without any is probed with "<folder>/…".
export function sourceProblems(cssText, cssPath, folders, files = []) {
  const out = [];
  for (const s of [...sourcePaths(cssText, cssPath), ...sourcePaths(cssText, cssPath, true)])
    if (dotSegments(s.written, true)) out.push(`${cssPath}: @source "${s.written}" has a "." or ".." segment; write the path without it`);
  for (const s of sourcePaths(cssText, cssPath, true)) {
    const excluded = path.posix.normalize(s.path);
    const hit = folders
      .flatMap((f) => {
        const own = files.filter((file) => inside(file, f));
        return [f, ...(own.length ? own : [`${f}/…`])];
      })
      .find((file) => inside(file, excluded) || path.posix.matchesGlob(file, excluded) || path.posix.matchesGlob(file, `${excluded}/**`));
    if (hit) out.push(`${cssPath}: @source not "${s.written}" takes converted code out of the scan (${hit})`);
  }
  return out;
}

// JSON with // and /* */ comments (Oxlint's config) → value.
export function parseJsonc(text) {
  let out = "";
  for (let i = 0; i < text.length; ) {
    const rest = text.slice(i);
    const token = rest.match(/^"(?:[^"\\]|\\.)*"|^\/\/[^\n]*|^\/\*[\s\S]*?\*\//)?.[0];
    if (!token) out += text[i++];
    else {
      if (token[0] === '"') out += token;
      i += token.length;
    }
  }
  return JSON.parse(out);
}

const isOff = (level) => [level].flat()[0] === "off" || [level].flat()[0] === 0;
const isError = (level) => [level].flat()[0] === "error" || [level].flat()[0] === 2;
const inside = (file, folder) => folder === "" || file === folder || file.startsWith(`${folder}/`);

// The folders whose override turns a shadcn/* rule on; `problems` for files globs that are not
// "<folder>/**" or a file, for a folder without every rule of `required` at "error", and for a
// later override (later ones win) that turns such a rule off again for files of the folder.
export function lintFolders(config, required = REQUIRED_RULES) {
  const folders = [], problems = [];
  const atError = new Map();
  const overrides = config.overrides ?? [];
  overrides.forEach((o, i) => {
    const on = Object.entries(o.rules ?? {}).filter(([name, level]) => name.startsWith("shadcn/") && !isOff(level)).map(([name]) => name);
    if (!on.length) return;
    for (const f of [o.files].flat()) {
      if (dotSegments(f)) problems.push(`${OXLINTRC}: override files "${f}" has a "." or ".." segment; Oxlint does not resolve it`);
      else if (!/^[^*?{[]+\/\*\*$/.test(f) && !CONVERTED_FILE.test(f)) problems.push(`${OXLINTRC}: override files "${f}" is not "<folder>/**" or a file`);
      const folder = folderOf(f);
      folders.push(folder);
      const errors = atError.get(folder) ?? new Set();
      for (const name of on) if (isError(o.rules[name])) errors.add(name);
      atError.set(folder, errors);
      overrides.slice(i + 1).forEach((later, k) => {
        for (const g of [later.files].flat()) {
          const gf = folderOf(g);
          if (!inside(folder, gf) && !inside(gf, folder)) continue;
          // A later override wins: below "error" (off or warn) lets a converted file through.
          for (const name of on) if (name in (later.rules ?? {}) && !isError(later.rules[name])) problems.push(`${OXLINTRC}: override ${i + k + 2} sets ${name} to ${JSON.stringify([later.rules[name]].flat()[0])} for "${g}", after override ${i + 1} turned it on for "${f}"`);
        }
      });
    }
  });
  for (const [folder, errors] of atError) {
    const missing = required.filter((name) => !errors.has(name));
    if (missing.length) problems.push(`${OXLINTRC}: "${folder}" is converted, but ${missing.join(", ")} not "error" there`);
  }
  return { folders: [...new Set(folders)].sort(), problems };
}

// shadcn/no-restyle (unit U3): on at "error" wherever converted code uses components, off in the
// folder of the components themselves (they style their own parts), as @shadcn/lint's setup says.
export const RESTYLE_RULE = "shadcn/no-restyle";
export const COMPONENT_FOLDER = "modules/ui/ui/shadcn";
export function restyleProblems(config, folders) {
  const out = [];
  const levelFor = (file) => {
    let level;
    for (const o of config.overrides ?? []) if (RESTYLE_RULE in (o.rules ?? {}) && [o.files].flat().some((f) => inside(file, folderOf(f)) || f === file)) level = o.rules[RESTYLE_RULE];
    return level ?? config.rules?.[RESTYLE_RULE];
  };
  for (const folder of folders) {
    const level = levelFor(folder);
    if (folder === COMPONENT_FOLDER) {
      if (!isOff(level ?? "off")) out.push(`${OXLINTRC}: ${RESTYLE_RULE} is on in "${folder}", the components' own folder; turn it off there`);
    } else if (!isError(level ?? "off")) out.push(`${OXLINTRC}: "${folder}" is converted, but ${RESTYLE_RULE} is not "error" there`);
  }
  return out;
}

// Arbitrary values in px in converted code (`p-[13px]`, `max-[600px]:`, `[width:3px]`, `grid-cols-[1rem_2px_1fr]`, `2PX`),
// also in a custom property's fallback (`top-(--y,0px)`, `w-(--w,calc(1rem+2px))`):
// [{ file, text }] → problems, one per value.
export function pxValues(sources) {
  const out = [];
  for (const { file, text } of sources)
    for (const m of text.matchAll(/[\w:&.-]*(?:\[[^\]\s"'`]*?\d(?:\.\d+)?px(?![a-z])[^\]\s"'`]*\]|\((?:[a-z-]+:)?--[^\s"'`]*?\d(?:\.\d+)?px(?![a-z])[^\s"'`]*\))/gi)) {
      const line = text.slice(0, m.index).split("\n").length;
      out.push(`${file}:${line}: "${m[0]}" is an arbitrary value in px; use the scale, else rem`);
    }
  return out;
}

// ignorePatterns that exclude a converted file: Oxlint would skip it and still exit 0.
// `files`: tracked files; a folder without any is probed with "<folder>/…".
export function ignoredConverted(patterns, folders, files) {
  const out = [];
  for (const p of patterns ?? []) {
    if (p.startsWith("!")) continue;
    const bare = p.replace(/^\//, "").replace(/\/$/, "");
    const globs = p.replace(/\/$/, "").includes("/") ? [bare, `${bare}/**`] : [`**/${bare}`, `**/${bare}/**`];
    const hit = folders
      .flatMap((f) => {
        const own = files.filter((file) => inside(file, f));
        return own.length ? own : [`${f}/…`];
      })
      .find((file) => globs.some((g) => path.posix.matchesGlob(file, g)));
    if (hit) out.push(`${OXLINTRC}: ignorePatterns "${p}" excludes converted files (${hit})`);
  }
  return out;
}

// Partly converted files are outside @source. Count both scanned and inline
// utilities emitted by Tailwind, never a class defined in the legacy layer.
export async function emittedClasses(entry, base) {
  const compiler = await compile(entry, {
    base,
    async loadStylesheet(id, dir) {
      const file = id.startsWith("tailwindcss/") ? path.resolve("node_modules", id) : path.resolve(dir, id);
      return { path: file, base: path.dirname(file), content: readFileSync(file, "utf8") };
    },
  });
  const emitted = new Set();
  const { Scanner } = createRequire(import.meta.resolve("@tailwindcss/postcss"))("@tailwindcss/oxide");
  const scanner = new Scanner({ sources: compiler.sources });
  postcss.parse(compiler.build(scanner.scan())).walkAtRules("layer", (layer) => {
    if (layer.params === "utilities") layer.walkRules((rule) => {
      for (const name of classesOf(rule.selector)) emitted.add(name);
    });
  });
  return emitted;
}

// Require the exact hook and a utility in the same static className fragment.
// Comments, another element and the other branch of a conditional cannot prove it.
function migratedHooks(text, emitted) {
  const hooks = new Set();
  function fragment(value) {
    const tokens = value.split(/\s+/);
    for (const token of tokens)
      if (tokens.some((other) => other !== token && emitted.has(other))) hooks.add(token);
  }
  function inspect(node) {
    if (!node) return;
    switch (node.type) {
      case "StringLiteral": return fragment(node.value);
      case "JSXExpressionContainer": return inspect(node.expression);
      case "ConditionalExpression": inspect(node.consequent); return inspect(node.alternate);
      case "LogicalExpression": if (node.operator === "&&") inspect(node.right); return;
      case "CallExpression":
        if (["cn", "clsx", "classNames"].includes(node.callee.name)) node.arguments.forEach(inspect);
        return;
      case "TemplateLiteral":
        node.quasis.forEach((q, i) => {
          const text = q.value.cooked ?? q.value.raw;
          fragment(text);
          const next = node.expressions[i];
          if (/\s$/.test(text) && next?.type === "CallExpression" && next.callee.name === "cn"
            && next.arguments[0]?.type === "StringLiteral") fragment(text + next.arguments[0].value);
        });
        node.expressions.forEach(inspect);
    }
  }
  function visit(node) {
    if (!node?.type) return;
    if (node.type === "JSXAttribute" && node.name.name === "className") inspect(node.value);
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) child.forEach(visit);
      else if (child?.type) visit(child);
    }
  }
  visit(parse(text, { sourceType: "module", plugins: ["typescript", "jsx"] }).program);
  return hooks;
}

/** @param {(file: string) => string | undefined} readTarget */
export function strayTargets(rewrites, folders, readTarget = () => undefined, emitted = new Set()) {
  const hooks = new Map();
  const problems = [];
  for (const r of rewrites.filter(isCssEntry)) {
    const targets = [r.to].flat();
    const granular = r.inlineUtilities === true && r.names?.length === 1 && /^\.[\w-]+$/.test(r.names[0])
      && !r.prefixes && !r.classes && !r.selectors && targets.length
      && targets.every((to) => /^(?:(?:modules|app)\/[\w/-]+|src\/routes\/[\w$-]+(?:\.[\w$-]+)*)\.tsx$/.test(to));
    if (r.inlineUtilities && !granular) problems.push(`${REWRITES}: invalid inline utility mapping for ${r.from}`);
    for (const to of targets) {
      if (granular) {
        if (!hooks.has(to)) hooks.set(to, migratedHooks(readTarget(to) ?? "", emitted));
        if (!hooks.get(to).has(r.names[0].slice(1)))
          problems.push(`${REWRITES}: ${r.from} ${r.names[0]} → ${to} needs the hook and an emitted utility together in className`);
      } else if (!to.endsWith(".css") && !folders.some((f) => inside(to, f))) {
        problems.push(`${REWRITES}: ${r.from} → ${to} is not in a converted folder (${folders.join(", ") || "none"})`);
      }
    }
  }
  return problems;
}

// Rules in [{ path, text }] using a converted class prefix, outside the entry's own CSS targets.
export function prefixViolations(sheets, rewrites) {
  const entries = rewrites.filter((r) => isCssEntry(r) && r.prefixes?.length);
  if (!entries.length) return [];
  const out = [];
  for (const { path: file, text } of sheets) {
    let rules;
    try {
      rules = cssRulesOf(text);
    } catch (e) {
      out.push(`${file}: not readable by postcss (${e.message})`);
      continue;
    }
    for (const e of entries) {
      if ([e.to].flat().includes(file)) continue;
      for (const rule of rules)
        for (const p of e.prefixes) {
          const hit = rule.classes.find((c) => c.startsWith(p));
          if (hit) out.push(`${file}: ${rule.key} uses .${hit}, converted to Tailwind (${e.from} → ${[e.to].flat().join(", ")})`);
        }
    }
  }
  return out;
}

// Rules of a CSS entry's `from` sheet with a key the entry names (not "*"): rules the fork
// moved out of that sheet (the facade's menus and dialogs, unit U3), there again – an upstream
// edit of a moved rule resolved by keeping upstream's side, or the rule added back.
export function keyViolations(sheets, rewrites) {
  const out = [];
  for (const { path: file, text } of sheets) {
    const entries = rewrites.filter((r) => isCssEntry(r) && r.from === file && r.names?.some((n) => n !== "*"));
    if (!entries.length) continue;
    let rules;
    try {
      rules = cssRulesOf(text);
    } catch (e) {
      out.push(`${file}: not readable by postcss (${e.message})`);
      continue;
    }
    for (const e of entries)
      for (const rule of rules) if (e.names.includes(rule.key)) out.push(`${file}: ${rule.key} is a rule moved to ${[e.to].flat().join(", ")}; change it there`);
  }
  return out;
}

// Every check on the checkout at `root`.
export async function checkRepo(root = process.cwd()) {
  const read = (p) => readFileSync(path.join(root, p), "utf8");
  const sources = existsSync(path.join(root, TAILWIND_CSS)) ? sourceFolders(read(TAILWIND_CSS), TAILWIND_CSS) : [];
  const oxlint = parseJsonc(read(OXLINTRC));
  const lint = lintFolders(oxlint);
  const rewrites = JSON.parse(read(REWRITES)).rewrites;
  const problems = [...lint.problems, ...restyleProblems(oxlint, lint.folders)];
  const converted = [...new Set([...lint.folders, ...sources])];
  const tracked = converted.length ? execFileSync("git", ["ls-files", "-z", "--", ...converted], { cwd: root, encoding: "utf8" }).split("\0").filter(Boolean) : [];
  problems.push(...ignoredConverted(oxlint.ignorePatterns, lint.folders, tracked));
  if (existsSync(path.join(root, TAILWIND_CSS))) problems.push(...sourceProblems(read(TAILWIND_CSS), TAILWIND_CSS, sources, tracked));
  problems.push(...pxValues(tracked.filter((f) => /\.[jt]sx?$/.test(f) && existsSync(path.join(root, f))).map((f) => ({ file: f, text: read(f) }))));
  const missing = (a, b) => a.filter((f) => !b.includes(f));
  for (const f of missing(sources, lint.folders)) problems.push(`${f}: in @source of ${TAILWIND_CSS}, but no ${OXLINTRC} override turns the shadcn/* rules on for "${f}/**"`);
  for (const f of missing(lint.folders, sources)) problems.push(`${f}: linted as converted in ${OXLINTRC}, but not an @source of ${TAILWIND_CSS}`);
  const emitted = rewrites.some((r) => r.inlineUtilities) && existsSync(path.join(root, TAILWIND_CSS))
    ? await emittedClasses(read(TAILWIND_CSS), path.dirname(path.resolve(root, TAILWIND_CSS))) : new Set();
  problems.push(...strayTargets(rewrites, sources, (file) => existsSync(path.join(root, file)) ? read(file) : undefined, emitted));
  const files = execFileSync("git", ["ls-files", "-z", "--", "*.css"], { cwd: root, encoding: "utf8" }).split("\0").filter(Boolean);
  const sheets = files.filter((f) => existsSync(path.join(root, f))).map((f) => ({ path: f, text: read(f) }));
  problems.push(...prefixViolations(sheets, rewrites), ...keyViolations(sheets, rewrites));
  return { folders: sources, problems };
}
