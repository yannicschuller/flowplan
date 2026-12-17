#!/usr/bin/env node
// What the fork must do with each upstream change, declaration by declaration.
//
//   node .claude/skills/sync-upstream/port-list.mjs [--from <sha>] [--to <ref>] [--json] [--only <category,…>]
//
// --from defaults to the last `Upstream-Reviewed:` sha in the log of HEAD,
// --to to upstream/main. Every file upstream changed is mapped to its fork
// path (move.mjs rules + modules.json); in code files each changed hunk is
// attributed to its enclosing top-level declaration (typescript parser), in
// the tip and, for deleted lines, in the base; in style sheets to its rule
// (css-rules.mjs: selector and the at-rules around it). Each declaration
// then gets one category from the provenance data of the fork:
//
//   rewritten          rewrites.json lists it: the fork has its own version, port by hand
//                      (also new Next entries that Start does not discover)
//                      (a CSS rule: a CSS entry covers its file, selector or class prefix)
//   moved              redirects.json lists it, or (private helpers) it is gone from the
//                      fork file and exists in the redirect's `to` file at HEAD: apply there
//   new-in-split-file  added to a file the fork split, and it uses or sits next to moved
//                      declarations: it probably belongs in their file (the hint)
//   unmapped           a file without a fork path: map it in modules.json / move.mjs first;
//                      or a file whose fork path the lint rule anti-slop/test-file-names
//                      rejects (tests/image-providers-mock.ts): add it to renames.json first
//   gone               the fork deleted the file or declaration (or style sheet, or rule) and nothing says where it went
//   converted-class    an upstream component (.tsx/.jsx, added or changed lines) writes a class
//                      whose style the fork moved into Tailwind utilities (a CSS entry of
//                      rewrites.json, or css-partials.json) and no style sheet the fork ships
//                      still styles on its own: give it the utilities of the entry's `to`
//   other              a file that is neither code nor CSS: one line, its fork path
//                      (rewritten, with its whole diff, when rewrites.json lists it)
//   auto               the three-way merge carries it
//
// A rewritten or moved code item with several destinations, or of a long declaration,
// also says per hunk where its code sits in the fork (`at`, locateHunks).
//
// Reads modules.json, renames.json, redirects.json, rewrites.json and css-partials.json of the
// checkout it runs in (the fork state); the fork's files are read from the working tree.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { API } from "typescript/unstable/sync";
import { createVirtualFileSystem } from "typescript/unstable/fs";
import { SyntaxKind } from "typescript/unstable/ast";
import { FOLDERS, renamesOf, targetOf } from "./move.mjs";
import { MESSAGES, misnamed } from "./test-file-names.mjs";
import { classesOf, cssRewritesOf, cssRulesOf, isCssEntry } from "./css-rules.mjs";

export const CATEGORIES = ["rewritten", "moved", "new-in-split-file", "unmapped", "gone", "converted-class", "other", "auto"];
const WORK = CATEGORIES.filter((c) => c !== "auto");
const CODE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const CSS = /\.css$/;
export const MODULE_SCOPE = "(module scope)";
const NOTES = { "package-lock.json": "the fork uses pnpm: keep it deleted, run `pnpm import` if dependencies changed" };

const git = (args, cwd) => execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 1 << 30, stdio: ["ignore", "pipe", "pipe"] });

// ---------------------------------------------------------------- fork paths
// { path } or { unmapped: reason }: the same rules as move.mjs's map.
// renamed: renames.json as a Map upstream path → fork path (renamesOf); it wins.
export function forkPathOf(file, assigned, cssImported = new Set(), renamed = new Map()) {
  if (renamed.has(file)) return { path: renamed.get(file) };
  const parts = file.split("/");
  if (/^(lib|components)\//.test(file)) {
    const rule = parts.length > 2 ? FOLDERS[`${parts[0]}/${parts[1]}`] : null;
    const mod = assigned[file] ?? rule?.[0];
    if (!mod) return { unmapped: parts.length > 2 ? `no folder rule for ${parts[0]}/${parts[1]} in move.mjs` : "not in modules.json" };
    try {
      return { path: targetOf(file, mod) };
    } catch (e) {
      return { unmapped: e.message };
    }
  }
  if (file.startsWith("app/") && assigned[file]) return { path: targetOf(file, assigned[file]) };
  if (cssImported.has(file)) return { unmapped: "a style sheet that lib/ or components/ import: not in modules.json" };
  return { path: file };
}

// ---------------------------------------------------------------- parsing
// TypeScript 7 has no in-process parser: its (unstable) API runs tsgo, here
// once for all files, over a virtual file system.
const K = SyntaxKind;
const bindingNames = (n) => (n.kind === K.Identifier ? [n.text] : n.elements.flatMap((e) => (e.kind === K.OmittedExpression ? [] : bindingNames(e.name))));
const NAMED = new Set([K.FunctionDeclaration, K.ClassDeclaration, K.InterfaceDeclaration, K.TypeAliasDeclaration, K.EnumDeclaration, K.ModuleDeclaration]);
function namesOf(st) {
  if (st.kind === K.VariableStatement) return st.declarationList.declarations.flatMap((d) => bindingNames(d.name));
  if (st.kind === K.ExportAssignment) return ["default"];
  if (NAMED.has(st.kind)) return [st.name?.text ?? "default"];
  return []; // imports, re-exports, loose statements
}

// Offset → 1-based line of `text`.
function lineOf(text) {
  const starts = [0];
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
  return (pos) => {
    let lo = 0, hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= pos) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
}

// Top-level declarations in source order: { key, names, ranges: [[first, last]] (1-based lines), nodes }.
// A declaration's leading comments belong to it; overloads share one entry.
function declarationsOf(sf, text) {
  const line = lineOf(text);
  const byKey = new Map();
  for (const st of sf.statements) {
    const names = namesOf(st);
    if (!names.length) continue;
    const start = st.getStart(sf);
    const lead = text.slice(st.pos, start).search(/\S/);
    const range = [line(lead < 0 ? start : st.pos + lead), line(Math.max(start, st.end - 1))];
    const key = names.join(", ");
    const d = byKey.get(key) ?? { key, names, ranges: [], nodes: [] };
    d.ranges.push(range);
    d.nodes.push(st);
    byKey.set(key, d);
  }
  return [...byKey.values()];
}

// [{ id, file, text }] → Map id → of(sourceFile, text). `file` only gives the syntax (its extension).
function parseWith(entries, of) {
  const out = new Map();
  if (!entries.length) return out;
  const names = entries.map((e, i) => `f${i}${path.extname(e.file) || ".ts"}`);
  const files = Object.fromEntries(entries.map((e, i) => [`/v/${names[i]}`, e.text]));
  const compilerOptions = { noResolve: true, noLib: true, types: [], allowJs: true, jsx: "preserve" };
  files["/v/tsconfig.json"] = JSON.stringify({ files: names, compilerOptions });
  const api = new API({ cwd: "/v", fs: createVirtualFileSystem(files) });
  try {
    const program = api.updateSnapshot({ openProjects: ["/v/tsconfig.json"] }).getProject("/v/tsconfig.json").program;
    entries.forEach((e, i) => out.set(e.id, of(program.getSourceFile(`/v/${names[i]}`), e.text)));
  } finally {
    api.close();
  }
  return out;
}

// [{ id, file, text }] → Map id → declarations.
export const parseFiles = (entries) => parseWith(entries, declarationsOf);

// Class names a component writes: the string literals (and template literal parts) inside a
// `className`/`class`/`…ClassName` attribute or a `cn`/`clsx`/`cx`/`classNames`/`twMerge` call.
// → [{ tokens, first, last }], one per line of a literal (1-based), so a multi-line class string
// counts only its changed lines (an escaped "\n" in a one-line literal stays on its line). Character
// references (`&#32;`) are decoded in a quoted JSX attribute only, as JSX does; tokens split on
// ASCII whitespace, as HTML's class list does (`&#160;` joins). A conditional
// gives its two results, not its condition; a comparison gives nothing (`mode === "x" ? …`).
// A class built from a variable (`const c = "x"; className={c}`) is not seen.
const CLASS_ATTRIBUTE = /^(class|className|\w+ClassName)$/;
const CLASS_CALLS = new Set(["cn", "clsx", "cx", "classNames", "twMerge"]);
const LITERALS = new Set([K.StringLiteral, K.NoSubstitutionTemplateLiteral, K.TemplateHead, K.TemplateMiddle, K.TemplateTail]);
const CLASS_TOKEN = /^-?[A-Za-z_][\w-]*$/;
const COMPARISONS = new Set([K.EqualsEqualsEqualsToken, K.ExclamationEqualsEqualsToken, K.EqualsEqualsToken, K.ExclamationEqualsToken]);
const decoded = (text) =>
  text.replace(/&#(\d+);|&#x([\da-f]+);/gi, (ref, dec, hex) => {
    const point = dec ? Number(dec) : Number.parseInt(hex, 16);
    return point <= 0x10ffff ? String.fromCodePoint(point) : ref;
  });
const classTokens = (text) => text.split(/[ \t\n\f\r]+/).filter((t) => CLASS_TOKEN.test(t));
function classUsesIn(sf, text) {
  const line = lineOf(text);
  const out = [];
  const seen = new Set();
  const literals = (node, jsxValue = false) => {
    if (LITERALS.has(node.kind) && !seen.has(node.pos)) {
      seen.add(node.pos);
      const start = line(node.getStart(sf));
      const cook = jsxValue ? decoded : (t) => t;
      // One physical line: every token is on it, whatever escapes the text holds.
      const parts = text.slice(node.getStart(sf), node.end).includes("\n") ? node.text.split("\n") : [node.text];
      parts.forEach((part, i) => {
        const tokens = classTokens(cook(part));
        if (tokens.length) out.push({ tokens, first: start + i, last: start + i });
      });
    }
    if (node.kind === K.ConditionalExpression) {
      literals(node.whenTrue);
      literals(node.whenFalse);
      return;
    }
    if (node.kind === K.BinaryExpression && COMPARISONS.has(node.operatorToken.kind)) return;
    node.forEachChild((c) => {
      literals(c);
    });
  };
  const visit = (node) => {
    if (node.kind === K.JsxAttribute && node.name.kind === K.Identifier && CLASS_ATTRIBUTE.test(node.name.text) && node.initializer) literals(node.initializer, node.initializer.kind === K.StringLiteral);
    else if (node.kind === K.CallExpression && node.expression.kind === K.Identifier && CLASS_CALLS.has(node.expression.text)) for (const a of node.arguments) literals(a);
    node.forEachChild((c) => {
      visit(c);
    });
  };
  visit(sf);
  return out;
}
export const classUsesOf = (entries) => parseWith(entries, classUsesIn);

// `git diff -U0` → Map file → [{ oldStart, oldCount, newStart, newCount, text }]
export function parseHunks(diff) {
  const out = new Map();
  let file = null, hunk = null;
  for (const l of diff.split("\n")) {
    if (l.startsWith("diff --git ")) file = hunk = null;
    else if (!hunk && l.startsWith("--- ")) file = l === "--- /dev/null" ? null : l.slice(6).replace(/\t$/, "");
    else if (!hunk && l.startsWith("+++ ")) {
      if (l !== "+++ /dev/null") file = l.slice(6).replace(/\t$/, "");
      out.set(file, []);
    } else if (l.startsWith("@@ ")) {
      const m = l.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
      hunk = { oldStart: +m[1], oldCount: m[2] === undefined ? 1 : +m[2], newStart: +m[3], newCount: m[4] === undefined ? 1 : +m[4], text: l };
      out.get(file).push(hunk);
    } else if (hunk && /^[-+ ]/.test(l)) hunk.text += `\n${l}`;
  }
  return out;
}

// The lines of a hunk inside the given base / tip line ranges (all of it for module scope).
function sliceHunk(h, base, tip) {
  if (!base && !tip) return h.text;
  const [header, ...lines] = h.text.split("\n");
  const inside = (ranges, n) => ranges?.some(([a, b]) => a <= n && n <= b);
  let o = h.oldStart, n = h.newStart;
  const kept = lines.filter((l) => (l[0] === "-" ? inside(base, o++) : inside(tip, n++)));
  return [header, ...kept].join("\n");
}

// Changed declarations: [{ key, names, kind: added|changed|removed, diff }]
export function attribute(hunks, baseDecls, tipDecls) {
  const hit = new Map();
  const touch = (decls, from, count, side, h) => {
    if (!count) return;
    const to = from + count - 1;
    const found = decls.filter((d) => d.ranges.some(([a, b]) => a <= to && b >= from));
    for (const d of found.length ? found : [{ key: MODULE_SCOPE, names: [] }]) {
      const e = hit.get(d.key) ?? { key: d.key, names: d.names, hunks: [] };
      if (d.ranges) e[side] = d.ranges;
      if (!e.hunks.includes(h)) e.hunks.push(h);
      hit.set(d.key, e);
    }
  };
  for (const h of hunks) {
    touch(baseDecls, h.oldStart, h.oldCount, "base", h);
    touch(tipDecls, h.newStart, h.newCount, "tip", h);
  }
  const inBase = new Set(baseDecls.map((d) => d.key)), inTip = new Set(tipDecls.map((d) => d.key));
  return [...hit.values()].map((e) => ({
    key: e.key,
    names: e.names,
    kind: e.key === MODULE_SCOPE || (inBase.has(e.key) && inTip.has(e.key)) ? "changed" : inTip.has(e.key) ? "added" : "removed",
    diff: e.hunks.map((h) => sliceHunk(h, e.base, e.tip)).join("\n"),
  }));
}

function identifiers(node, out = new Set()) {
  if (node.kind === K.Identifier) out.add(node.text);
  node.forEachChild((c) => {
    identifiers(c, out);
  });
  return out;
}

// ---------------------------------------------------------------- classification
// One declaration can have several independent ports (for example SQL and
// permissions). Preserve each note and destination, in configuration order.
function rewriteOf(rules, name) {
  const matches = name === undefined ? rules : rules.filter((r) => r.names.includes(name));
  if (!matches.length) return null;
  const to = [...new Set(matches.flatMap((r) => r.to))].join(", ");
  const note = [...new Set(matches.map((r) => r.note))].join(" ");
  return { category: "rewritten", to, note };
}

// Start has no app/ file discovery. Private folders opt out of Next routing,
// but dotted segments (notably .well-known) are real resource paths.
function startEntry(file) {
  if (!file.startsWith("app/") || file.includes("/_")) return null;
  const name = path.posix.basename(file);
  if (/^route\.[jt]sx?$/.test(name)) {
    if (file.startsWith("app/api/")) return { to: "app/api/[...path]/route.ts", note: "Convert to handler.ts and register its pattern in the API dispatcher." };
    return { to: "src/server/resources.ts", note: "Import the handler and register its URL pattern in the Start resource table." };
  }
  if (/^(page|layout|template|default|loading|error|global-error|not-found|global-not-found|forbidden|unauthorized)\.[jt]sx?$/.test(name)) {
    return { to: "src/routes/", note: "Port the matching Start route or boundary, move server-only reads to src/server/ and record the destinations in rewrites.json." };
  }
  if (
    /^app\/(favicon\.ico|robots\.(txt|[jt]sx?)|manifest\.(json|webmanifest|[jt]sx?))$/.test(file) ||
    /^sitemap\.(xml|[jt]sx?)$/.test(name) ||
    /^icon\d?\.(ico|svg|jpe?g|png|[jt]sx?)$/.test(name) ||
    /^apple-icon\d?\.(jpe?g|png|[jt]sx?)$/.test(name) ||
    /^(opengraph|twitter)-image\d?\.(jpe?g|png|gif|[jt]sx?|alt\.txt)$/.test(name)
  ) {
    return { to: "src/server/resources.ts, src/routes/__root.tsx", note: "Serve the metadata URL in Start or public/ and update the corresponding head tags." };
  }
  return null;
}

// One upstream code file (status A, M or D). fork.names(path) → Set of top-level names at HEAD, or null (no such file).
/** @param {{ file: string, status: string, forkFile: string, baseDecls?: any[], tipDecls?: any[], hunks: any[], fork: { names: (p: string) => Set<string> | null }, redirects?: { from: string, to: string, implementation?: string, names: string[] }[], rewrites?: { from: string, to: string | string[], names: string[], note: string }[] }} input */
export function analyzeFile({ file, status, forkFile, baseDecls = [], tipDecls = [], hunks, fork, redirects = [], rewrites = [] }) {
  const item = (category, extra) => ({ category, file, forkFile, status, ...extra });
  if (status === "A") {
    const added = { declaration: "(new file)", kind: "added" };
    const entry = startEntry(forkFile);
    if (!entry) return [item("auto", added)];
    // New files aren't parsed. Keep all recorded destinations for the file.
    const recorded = rewriteOf(rewrites.filter((r) => r.from === forkFile));
    if (recorded) return [item("rewritten", { ...added, ...recorded })];
    const moved = redirects.filter((r) => r.from === forkFile).map((r) => r.implementation ?? r.to);
    if (moved.length) return [item("moved", { ...added, to: [...new Set(moved)].join(", ") })];
    return [item("rewritten", { ...added, ...entry })];
  }
  const splits = redirects.filter((r) => r.from === forkFile);
  const rewritten = rewrites.filter((r) => r.from === forkFile);
  const own = fork.names(forkFile);
  // Where a name of this file lives in the fork, when not in forkFile.
  const whereIs = (name) => {
    const rw = rewriteOf(rewritten, name);
    if (rw) return rw;
    const rd = splits.find((r) => r.names.includes(name));
    if (rd) {
      // Moved, then re-implemented at its destination (rewrites.json keys it by the destination).
      // A wrapper changes the import path without moving the implementation.
      const destination = rd.implementation ?? rd.to;
      if (destination === forkFile) return null;
      return rewriteOf(rewrites.filter((r) => r.from === destination), name) ?? { category: "moved", to: destination };
    }
    if (own?.has(name)) return null;
    // A private helper moved along with the exports: absent here, present in a destination.
    for (const r of [...splits, ...rewritten]) for (const to of [r.implementation ?? r.to].flat()) if (fork.names(to)?.has(name)) return { category: "moved", to, derived: true };
    return null;
  };
  const named = tipDecls.filter((d) => d.key !== "default");
  // Destinations of the moved declarations that `key` uses or sits next to.
  const hint = (key) => {
    const self = named.findIndex((n) => n.key === key);
    const why = new Map(); // destination → reasons
    const add = (to, reason) => why.set(to, [...(why.get(to) ?? []), reason]);
    const used = new Set();
    for (const node of named[self]?.nodes ?? []) identifiers(node, used);
    for (const n of named) {
      if (n === named[self] || !n.names.some((x) => used.has(x))) continue;
      const w = n.names.map(whereIs).find(Boolean);
      if (w) add(w.to, `uses ${n.key}`);
    }
    for (const n of [named[self - 1], named[self + 1]]) {
      const w = n && n.names.map(whereIs).find(Boolean);
      if (w) add(w.to, `next to ${n.key}`);
    }
    return [...why].map(([to, reasons]) => ({ to, reasons }));
  };
  const items = [];
  for (const c of attribute(hunks, baseDecls, tipDecls)) {
    const decl = { declaration: c.key, kind: c.kind, diff: c.diff };
    if (c.key === MODULE_SCOPE) {
      // Top-level statements the fork re-implemented: rewrites.json names them "(module scope)".
      const rw = rewriteOf(rewritten, MODULE_SCOPE);
      items.push(rw ? item("rewritten", { ...decl, to: rw.to, note: rw.note }) : item(own ? "auto" : "gone", decl));
      continue;
    }
    const w = c.names.map(whereIs).find(Boolean);
    if (w) items.push(item(w.category, { ...decl, to: w.to, ...(!!w.note && { note: w.note }), ...(!!w.derived && { derived: true }) }));
    else if (c.names.some((n) => own?.has(n)) || c.kind === "removed") items.push(item("auto", decl));
    else if (!own || c.kind !== "added") items.push(item("gone", decl));
    else {
      const h = splits.length || rewritten.length ? hint(c.key) : [];
      items.push(h.length ? item("new-in-split-file", { ...decl, hint: h }) : item("auto", decl));
    }
  }
  return items;
}

// One upstream style sheet (status A, M or D), rule by rule. forkExists: the fork file is there;
// forkRules: its rules (null: not read), so a changed rule the fork deleted is gone.
// A new file is one auto item unless a rule of it uses a converted class prefix.
/** @param {{ file: string, status: string, forkFile: string, baseRules?: any[], tipRules?: any[], hunks: any[], forkExists: boolean, forkRules?: any[] | null, rewrites?: any[], partials?: any[] }} input */
export function analyzeCssFile({ file, status, forkFile, baseRules = [], tipRules = [], hunks, forkExists, forkRules = null, rewrites = [], partials = [] }) {
  const item = (category, extra) => ({ category, file, forkFile, status, ...extra });
  const css = rewrites.filter(isCssEntry);
  // Partial rules still live in CSS. Only the port list treats them as manual ports.
  for (const { from, selector, to, properties } of partials) {
    if (from === forkFile) css.push({
      from, selectors: [selector], to: [from, ...to],
      note: `Keep native CSS and review ${selector} in JSX (${to.join(", ")}): ${properties.join(", ")}`,
    });
  }
  const base = new Map(baseRules.map((r) => [r.key, r]));
  const tip = new Map(tipRules.map((r) => [r.key, r]));
  const forkKeys = new Set(forkRules?.map((r) => r.key));
  const items = attribute(hunks, baseRules, tipRules).map((c) => {
    const decl = { declaration: c.key, kind: c.kind, diff: c.diff };
    // Both versions: a nested selector may be renamed away from (or into) a converted class.
    const versions = [base.get(c.key), tip.get(c.key)].filter(Boolean);
    const rws = [...new Set((versions.length ? versions : [null]).flatMap((r) => cssRewritesOf(css, forkFile, r)))];
    if (rws.length) {
      const note = [...new Set(rws.map((r) => r.note).filter(Boolean))].join("; ");
      return item("rewritten", { ...decl, to: [...new Set(rws.flatMap((r) => [r.to].flat()))].join(", "), ...(!!note && { note }) });
    }
    const deleted = forkRules && c.kind === "changed" && c.key !== MODULE_SCOPE && !forkKeys.has(c.key);
    return item((forkExists && !deleted) || status === "A" || c.kind === "removed" ? "auto" : "gone", decl);
  });
  if (status === "A" && items.every((i) => i.category === "auto")) return [item("auto", { declaration: "(new file)", kind: "added" })];
  return items;
}

// ---------------------------------------------------------------- converted classes in upstream TSX
// The fork converted rules to Tailwind and removed them from its style sheets (CSS entries of
// rewrites.json), or moved some of a kept rule's properties into JSX (css-partials.json). An
// upstream component that writes such a class merges cleanly and loses that style.

// The class a selector styles wherever it is used: a single compound, no element, exactly one
// class (pseudo-classes, pseudo-elements and attributes aside). `.a`, `.a:hover`, `.a::before`,
// `.a[open]` → "a". A scoped or combined one says nothing about a bare use (`on` of
// `.survey-stars button.on`, `input` of `.cs-name .input`): `.b .a`, `.a.on`, `button.a` → null.
export function subjectClass(selector) {
  const s = selector.trim();
  let depth = 0;
  for (const ch of s) {
    if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth--;
    else if (!depth && /[\s>+~]/.test(ch)) return null;
  }
  if (!s.startsWith(".")) return null;
  const classes = classesOf(s.replace(/\((?:[^()]|\([^()]*\))*\)/g, ""));
  return classes.length === 1 ? classes[0] : null;
}

// A rule styles the bare class `.c` itself: its selector is `.c`, outside @media, @container,
// @supports and @scope (a phone-only `.c` leaves the class without its base style).
const UNCONDITIONAL = (key) => key.split(" › ").slice(0, -1).every((at) => at.startsWith("@layer"));
export function definedClasses(rules) {
  const out = new Set();
  for (const r of rules) {
    if (!UNCONDITIONAL(r.key)) continue;
    for (const s of r.selectors) if (/^\.[\w-]+$/.test(s)) out.add(s.slice(1));
  }
  return out;
}

// token → the entries that converted it: [{ from, to, how }] (empty: not converted, or the fork
// still styles the bare class). rewrites: rewrites.json; partials: css-partials.json;
// sheetRules: Map fork path → rules of a sheet a "*" entry converted whole (its upstream version);
// defined: definedClasses() of every style sheet the fork ships.
// A partial class is reported even though its rule is still there: the rule lost properties.
/** @param {{ rewrites?: any[], partials?: any[], sheetRules?: Map<string, any[]>, defined?: Set<string> }} input */
export function convertedClassMatcher({ rewrites = [], partials = [], sheetRules = new Map(), defined = new Set() }) {
  const exact = new Map(); // class → [{ from, to, how, kept }]
  const add = (c, entry) => {
    if (!c) return;
    const list = exact.get(c) ?? [];
    if (!list.some((e) => e.from === entry.from && e.how === entry.how)) list.push(entry);
    exact.set(c, list);
  };
  const prefixes = [];
  for (const r of rewrites.filter(isCssEntry)) {
    const to = [r.to].flat().join(", ");
    for (const c of r.classes ?? []) add(c, { from: r.from, to, how: "class" });
    for (const p of r.prefixes ?? []) prefixes.push([p, { from: r.from, to, how: `prefix ${p}` }]);
    for (const s of r.selectors ?? []) add(subjectClass(s), { from: r.from, to, how: "selector" });
    for (const key of r.names ?? []) {
      if (key === "*") for (const rule of sheetRules.get(r.from) ?? []) for (const s of rule.selectors) add(subjectClass(s), { from: r.from, to, how: "sheet" });
      else if (key !== MODULE_SCOPE) for (const s of splitSelectors(key.split(" › ").pop())) add(subjectClass(s), { from: r.from, to, how: "rule" });
    }
  }
  for (const p of partials) add(subjectClass(p.selector), { from: p.from, to: p.to.join(", "), how: "partial", kept: true });
  return (token) => {
    const hits = [...(exact.get(token) ?? []), ...prefixes.filter(([p]) => token.startsWith(p)).map(([, e]) => e)];
    return defined.has(token) ? hits.filter((e) => e.kept) : hits;
  };
}

// A selector list split at its top-level commas.
function splitSelectors(list) {
  const out = [];
  let depth = 0, start = 0;
  for (let i = 0; i < list.length; i++) {
    const ch = list[i];
    if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth--;
    else if (ch === "," && !depth) {
      out.push(list.slice(start, i).trim());
      start = i + 1;
    }
  }
  out.push(list.slice(start).trim());
  return out.filter(Boolean);
}

// One upstream component (status A or M): every converted class on an added or changed line.
// uses: classUsesOf() of its tip version; hunks: its -U0 hunks (unused for a new file).
// → one item per class: { category: "converted-class", token, lines, from, to, how, edited }.
// edited: every use is on a line whose hunk also removes a line with that class, so the fork's
// copy of the old line may already carry the utilities (the merge conflicts or keeps them there).
/** @param {{ file: string, status: string, forkFile: string, uses: { tokens: string[], first: number, last: number }[], hunks?: any[], match: (token: string) => { from: string, to: string, how: string }[] }} input */
export function analyzeClassUses({ file, status, forkFile, uses, hunks = [], match }) {
  const hunksAt = (first, last) => hunks.filter((h) => h.newCount && h.newStart <= last && h.newStart + h.newCount - 1 >= first);
  const removed = (h, token) => {
    const word = new RegExp(`(^|[^\\w-])${token.replace(/[-\\^$*+?.()|[\]{}]/g, "\\$&")}($|[^\\w-])`);
    return h.text.split("\n").some((l) => l[0] === "-" && word.test(decoded(l.slice(1))));
  };
  const byToken = new Map();
  for (const u of uses) {
    const at = status === "A" ? [] : hunksAt(u.first, u.last);
    if (status !== "A" && !at.length) continue;
    for (const token of u.tokens) {
      const hits = match(token);
      if (!hits.length) continue;
      const it = byToken.get(token) ?? { category: "converted-class", file, forkFile, status, token, lines: [], hits, edited: true };
      if (!it.lines.includes(u.first)) it.lines.push(u.first);
      it.edited &&= at.some((h) => removed(h, token));
      byToken.set(token, it);
    }
  }
  return [...byToken.values()].map(({ hits, ...it }) => ({
    ...it,
    from: [...new Set(hits.map((h) => h.from))].join(", "),
    to: [...new Set(hits.flatMap((h) => h.to.split(", ")))].join(", "),
    how: [...new Set(hits.map((h) => h.how))].join(", "),
  }));
}

// ---------------------------------------------------------------- hunks in the fork
// A declaration the fork spread over several files (or a long one): where each hunk's
// code sits now. The probe is the hunk's removed lines and up to CONTEXT telling base lines
// on each side, whitespace collapsed; every place a probe line occurs in a fork file votes
// for the fork line where the hunk starts, weighted by how rare the line is there. Where the
// removed lines are found, only those places count: that is where the old code lives now.
const LOCATE_LINES = 150; // a declaration this long is located even with one destination
const CONTEXT = 6;
const REACH = 20; // base lines read on each side to find the CONTEXT lines
const WINDOW = 12; // votes this close to each other count as one place
const COMMON = 20; // a line found this often says nothing about the place
const squash = (l) => l.trim().replace(/\s+/g, " ");
const telling = (l) => l.replace(/\W/g, "").length >= 6; // not braces, closing brackets, short words
const linesCache = new Map();

// diff: one item's hunks (headers kept); baseText: the upstream file at the range start;
// destinations: [{ file, text }]; fallback: () => [{ file, text }], read only when nothing is found.
// → [{ hunk: "-a,b +c,d", at: [{ file, line }], in: "destinations" | "fallback" | null }]
/** @param {string} diff @param {string} baseText @param {{ file: string, text: string }[]} destinations @param {() => { file: string, text: string }[]} [fallback] */
export function locateHunks(diff, baseText, destinations, fallback = () => []) {
  const base = baseText.split("\n");
  const indexOf = (files) => {
    const index = new Map(); // squashed line → [{ file, line }]
    for (const { file, text } of files) {
      const lines = linesCache.get(text) ?? text.split("\n").map(squash);
      linesCache.set(text, lines);
      lines.forEach((l, i) => {
        if (!telling(l)) return;
        const at = index.get(l) ?? [];
        at.push({ file, line: i + 1 });
        index.set(l, at);
      });
    }
    return index;
  };
  let byDestination = null, byFallback = null;
  const out = [];
  for (const header of diff.split("\n").filter((l) => l.startsWith("@@ "))) {
    const m = header.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
    const oldStart = +m[1], oldCount = m[2] === undefined ? 1 : +m[2];
    const hunk = `-${m[1]}${m[2] === undefined ? "" : `,${m[2]}`} +${m[3]}${m[4] === undefined ? "" : `,${m[4]}`}`;
    // The base line the hunk replaces, or (pure addition) inserts before.
    const ref = oldCount ? oldStart : oldStart + 1;
    const probe = []; // { b: base line, text, removed }
    const take = (from, step, max, removed = false) => {
      let n = 0;
      for (let b = from; b >= 1 && b <= base.length && Math.abs(b - from) < REACH && n < max; b += step) {
        const text = squash(base[b - 1]);
        if (telling(text) && (!removed || b < ref + oldCount)) {
          probe.push({ b, text, removed });
          n++;
        }
      }
    };
    take(ref - 1, -1, CONTEXT);
    take(ref, 1, oldCount ? 12 : 0, true);
    take(ref + oldCount, 1, CONTEXT);
    const search = (index) => {
      const votes = []; // { file, anchor, probe, weight, removed, distance }
      probe.forEach(({ b, text, removed }, p) => {
        const at = index.get(text) ?? [];
        if (at.length > COMMON) return;
        for (const { file, line } of at) votes.push({ file, anchor: line - (b - ref), probe: p, weight: 1 / at.length, removed, distance: Math.abs(b - ref) });
      });
      // Each vote as a centre: the weight of the distinct probe lines within WINDOW of it; the
      // place is the anchor of the probe line nearest the hunk (the closest context says most).
      const placesOf = (centres) => centres.map((v) => {
        const near = votes.filter((w) => w.file === v.file && Math.abs(w.anchor - v.anchor) <= WINDOW);
        const best = new Map();
        for (const w of near) best.set(w.probe, Math.max(best.get(w.probe) ?? 0, w.weight));
        const closest = near.reduce((a, w) => (w.distance < a.distance || (w.distance === a.distance && w.weight > a.weight) ? w : a));
        return { file: v.file, line: Math.max(1, closest.anchor), score: [...best.values()].reduce((a, b) => a + b, 0) };
      }).sort((a, b) => b.score - a.score || a.file.localeCompare(b.file) || a.line - b.line);
      const atRemoved = placesOf(votes.filter((v) => v.removed));
      const places = (atRemoved[0]?.score ?? 0) >= 1 ? atRemoved : placesOf(votes);
      const top = places[0]?.score ?? 0;
      if (top < 1) return [];
      const kept = [];
      for (const p of places) {
        if (p.score < top * 0.8 || kept.length === 3) break;
        if (!kept.some((k) => k.file === p.file && Math.abs(k.line - p.line) <= 2 * WINDOW)) kept.push(p);
      }
      return kept.map(({ file, line }) => ({ file, line }));
    };
    let at = search((byDestination ??= indexOf(destinations)));
    let where = at.length ? "destinations" : null;
    if (!at.length) {
      at = search((byFallback ??= indexOf(fallback())));
      if (at.length) where = "fallback";
    }
    out.push({ hunk, at, in: where });
  }
  return out;
}

// ---------------------------------------------------------------- the report
function blobs(specs, cwd) {
  if (!specs.length) return new Map();
  const out = execFileSync("git", ["cat-file", "--batch"], { cwd, input: specs.map((s) => `${s}\n`).join(""), maxBuffer: 1 << 30 });
  const map = new Map();
  let i = 0;
  for (const spec of specs) {
    const nl = out.indexOf(10, i);
    const head = out.toString("utf8", i, nl).split(" ");
    i = nl + 1;
    if (head[1] !== "blob") {
      map.set(spec, null);
      continue;
    }
    map.set(spec, out.toString("utf8", i, i + Number(head[2])));
    i += Number(head[2]) + 1;
  }
  return map;
}


export function lastReviewed(repo = process.cwd()) {
  const body = git(["log", "-1", "--grep=^Upstream-Reviewed:", "--format=%B", "HEAD"], repo);
  const sha = body.match(/^Upstream-Reviewed:\s*([0-9a-f]{7,40})\s*$/m)?.[1];
  if (!sha) throw new Error("no Upstream-Reviewed: trailer in the log of HEAD: pass --from");
  return sha;
}

export function upstreamCss(to, top = process.cwd()) {
  let cssGrep = "";
  try {
    cssGrep = git(["grep", "-hoE", `import[[:space:]]+["'][^"']*app/[^"'/]+\\.css["']`, to, "--", "lib", "components"], top);
  } catch (error) {
    if (error.status !== 1) throw error; // git grep exits 1 for no match.
  }
  return new Set([...cssGrep.matchAll(/\bapp\/[^"'/]+\.css/g)].map((m) => m[0]));
}

// The converted-class items of the range: the upstream components it adds or changes, against
// the fork's CSS entries and partials and the style sheets the fork ships (working tree).
function convertedClassItems({ changed, from, to, top, hunks, rewrites, partials, assigned, cssImported, renamed }) {
  // An unmapped component is scanned too (its fork path is not known yet: the upstream path stands in).
  const components = changed.filter((c) => /\.(tsx|jsx)$/.test(c.file) && c.status !== "D");
  if (!components.length) return [];
  const text = blobs(components.map((c) => `${to}:${c.file}`), top);
  const uses = classUsesOf(components.map((c) => ({ id: c.file, file: c.file, text: text.get(`${to}:${c.file}`) ?? "" })));
  const rulesOf = (css) => {
    try {
      return cssRulesOf(css);
    } catch {
      return []; // a sheet postcss cannot read styles nothing here
    }
  };
  const defined = new Set();
  for (const f of git(["ls-files", "-z", "--", "*.css"], top).split("\0").filter(Boolean)) {
    if (existsSync(path.join(top, f))) for (const c of definedClasses(rulesOf(readFileSync(path.join(top, f), "utf8")))) defined.add(c);
  }
  // A sheet converted whole is gone from the fork: its rules come from upstream (the tip, else the range start).
  const whole = new Set(rewrites.filter((r) => isCssEntry(r) && r.names?.includes("*")).map((r) => r.from));
  const sheetRules = new Map();
  if (whole.size) {
    const sheetsAt = (rev) => git(["ls-tree", "-r", "--name-only", "-z", rev], top).split("\0").filter((f) => CSS.test(f));
    for (const rev of [to, from]) {
      const found = sheetsAt(rev).map((f) => [f, forkPathOf(f, assigned, cssImported, renamed).path]).filter(([, p]) => p && whole.has(p) && !sheetRules.has(p));
      const texts = blobs(found.map(([f]) => `${rev}:${f}`), top);
      for (const [f, p] of found) sheetRules.set(p, rulesOf(texts.get(`${rev}:${f}`) ?? ""));
    }
  }
  const match = convertedClassMatcher({ rewrites, partials, sheetRules, defined });
  return components.flatMap((c) => analyzeClassUses({ file: c.file, status: c.status, forkFile: c.where.path ?? `${c.file} (unmapped)`, uses: uses.get(c.file) ?? [], hunks: hunks.get(c.file) ?? [], match }));
}

/** @param {{ from?: string, to?: string, repo?: string, importedCss?: Set<string> }} [options] */
export function portList({ from, to = "upstream/main", repo = process.cwd(), importedCss } = {}) {
  const top = git(["rev-parse", "--show-toplevel"], repo).trim();
  from = git(["rev-parse", "--verify", `${from ?? lastReviewed(top)}^{commit}`], top).trim();
  to = git(["rev-parse", "--verify", `${to}^{commit}`], top).trim();
  const commits = Number(git(["rev-list", "--count", `${from}..${to}`], top).trim());
  const report = { from, to, commits, counts: Object.fromEntries(CATEGORIES.map((c) => [c, 0])), items: /** @type {any[]} */ ([]) };
  if (!commits) return report;
  // Missing records must not turn manual ports into automatic merges.
  const conf = (name) => JSON.parse(readFileSync(path.join(top, ".claude/skills/sync-upstream", name), "utf8"));
  const assigned = conf("modules.json");
  const renamed = existsSync(path.join(top, ".claude/skills/sync-upstream/renames.json")) ? renamesOf(conf("renames.json")) : new Map();
  const { redirects } = conf("redirects.json");
  const { rewrites } = conf("rewrites.json");
  const partials = conf("css-partials.json");
  const cssImported = importedCss ?? upstreamCss(to, top);
  const changed = git(["-c", "core.quotePath=false", "diff", "--name-status", "--no-renames", from, to], top)
    .split("\n").filter(Boolean).map((l) => l.split("\t")).map(([status, file]) => ({ status, file }));
  for (const c of changed) c.where = forkPathOf(c.file, assigned, cssImported, renamed);
  // A file the lint rule rejects by name needs a rename before the merge.
  const named = changed.filter((c) => c.status !== "D" && c.where.path && misnamed(c.where.path, ""));
  const namedText = blobs(named.map((c) => `${to}:${c.file}`), top);
  for (const c of named) {
    const kind = misnamed(c.where.path, namedText.get(`${to}:${c.file}`));
    if (kind) c.where = { unmapped: `rename needed: add it to renames.json (anti-slop/test-file-names: ${MESSAGES[kind]})` };
  }
  // Code files to attribute: both upstream versions, the fork file and every split's destination, parsed at once.
  const code = changed.filter((c) => CODE.test(c.file) && c.where.path && c.status !== "A");
  // Style sheets: new ones too, a rule of them may use a converted class.
  const sheets = changed.filter((c) => CSS.test(c.file) && c.where.path);
  // Other files the fork rewrote (docs pages, workflows, manifests): their whole diff is the item.
  const recordedOther = changed.filter((c) => !CODE.test(c.file) && !CSS.test(c.file) && c.where.path && rewrites.some((r) => r.from === c.where.path));
  const diffed = [...code, ...sheets, ...recordedOther];
  const hunks = diffed.length ? parseHunks(git(["--literal-pathspecs", "-c", "core.quotePath=false", "diff", "-U0", "--no-renames", from, to, "--", ...diffed.map((c) => c.file)], top)) : new Map();
  const content = blobs(diffed.flatMap((c) => [`${from}:${c.file}`, `${to}:${c.file}`]), top);
  // Only changed origins and their destinations can be consulted by whereIs().
  const origins = new Set(code.map((c) => c.where.path));
  const needed = new Set(origins);
  for (const r of [...redirects, ...rewrites]) {
    if (origins.has(r.from)) for (const dest of [r.implementation ?? r.to].flat()) needed.add(dest);
  }
  const forkFiles = [...needed].filter((p) => CODE.test(p) && existsSync(path.join(top, p)));
  const parsed = parseFiles([
    ...code.flatMap((c) => [[`b:${c.file}`, content.get(`${from}:${c.file}`)], [`t:${c.file}`, content.get(`${to}:${c.file}`)]].filter(([, text]) => text != null).map(([id, text]) => ({ id, file: c.file, text }))),
    ...forkFiles.map((p) => ({ id: `f:${p}`, file: p, text: readFileSync(path.join(top, p), "utf8") })),
  ]);
  const forkNames = new Map(forkFiles.map((file) => [file, new Set(parsed.get("f:" + file).flatMap((d) => d.names))]));
  const fork = { names: (file) => forkNames.get(file) ?? null };
  const texts = new Map();
  const forkText = (p) => {
    if (!texts.has(p)) texts.set(p, CODE.test(p) && existsSync(path.join(top, p)) ? readFileSync(path.join(top, p), "utf8") : null);
    return texts.get(p) == null ? [] : [{ file: p, text: texts.get(p) }];
  };
  // A rewritten or moved item spread over several files, or a long declaration: where each hunk is.
  const locate = (it, baseText, baseDecls) => {
    if (!["rewritten", "moved"].includes(it.category) || !it.diff || baseText == null) return;
    const to = (it.to ?? it.forkFile).split(", ");
    const long = baseDecls?.find((d) => d.key === it.declaration)?.ranges.some(([a, b]) => b - a >= LOCATE_LINES);
    if (to.length < 2 && !long) return;
    const folder = path.posix.dirname(it.forkFile);
    // A top-level file has no folder of its own to fall back to.
    const inFolder = () => (folder === "." ? [] : git(["ls-files", "--", folder], top).split("\n").filter(Boolean).flatMap(forkText));
    it.at = locateHunks(it.diff, baseText, to.flatMap(forkText), inFolder);
    it.searched = { destinations: to.length, ...(folder !== "." && { fallback: `${folder}/` }) };
  };
  for (const { status, file, where } of changed) {
    if (where.unmapped) {
      report.items.push({ category: "unmapped", file, status, note: where.unmapped });
      continue;
    }
    const forkFile = where.path;
    if (CSS.test(file)) {
      const rulesAt = (rev) => {
        const text = content.get(`${rev}:${file}`);
        return text == null ? [] : cssRulesOf(text);
      };
      const forkExists = existsSync(path.join(top, forkFile));
      let forkRules = null; // the fork's sheet unreadable: its rules are not compared
      try {
        if (forkExists) forkRules = cssRulesOf(readFileSync(path.join(top, forkFile), "utf8"));
      } catch {}
      try {
        report.items.push(...analyzeCssFile({ file, status, forkFile, baseRules: rulesAt(from), tipRules: rulesAt(to), hunks: hunks.get(file) ?? [], forkExists, forkRules, rewrites, partials }));
      } catch (e) {
        // A style sheet postcss cannot read: listed whole, so it is looked at by hand.
        report.items.push({ category: "other", file, forkFile, status, note: `not read by rule (${e.message}): check it against rewrites.json and css-partials.json by hand` });
      }
      continue;
    }
    // Static metadata (icons, manifests, etc.) also creates URLs in Next.
    if (!CODE.test(file) && !(status === "A" && startEntry(forkFile))) {
      const recorded = rewriteOf(rewrites.filter((r) => r.from === forkFile));
      if (recorded) {
        const diff = (hunks.get(file) ?? []).map((h) => h.text).join("\n");
        report.items.push({ ...recorded, file, forkFile, status, declaration: MODULE_SCOPE, kind: status === "A" ? "added" : status === "D" ? "removed" : "changed", ...(!!diff && { diff }) });
        continue;
      }
      const note = NOTES[file] ?? (status === "M" && !existsSync(path.join(top, forkFile)) ? "the fork deleted it" : undefined);
      report.items.push({ category: "other", file, forkFile, status, ...(!!note && { note }) });
      continue;
    }
    const decls = { baseDecls: parsed.get(`b:${file}`), tipDecls: parsed.get(`t:${file}`) };
    const items = analyzeFile({ file, status, forkFile, ...decls, hunks: hunks.get(file) ?? [], fork, redirects, rewrites });
    for (const it of items) locate(it, content.get(`${from}:${file}`), decls.baseDecls);
    report.items.push(...items);
  }
  report.items.push(...convertedClassItems({ changed, from, to, top, hunks, rewrites, partials, assigned, cssImported, renamed }));
  for (const it of report.items) report.counts[it.category]++;
  return report;
}

// ---------------------------------------------------------------- Markdown
const INTRO = {
  rewritten: "The fork has its own implementation: port the upstream change by hand.",
  moved: "The declaration lives in another fork file: apply the change there.",
  "new-in-split-file": "Added to a file the fork split: it probably belongs with the moved code (hint).",
  unmapped: "No fork path: add it to modules.json (or a folder rule to move.mjs) first; a name the lint rejects (rename needed): add it to renames.json.",
  gone: "The fork deleted the file or declaration and nothing records where it went: decide.",
  "converted-class": "Upstream components use a class whose style the fork moved into Tailwind utilities (rewrites.json, css-partials.json): give them the utilities of the entry's `to` file and record the declaration.",
  other: "Files that are neither code nor CSS, merged as they are.",
};
// Where locateHunks found a hunk: one place, several (ambiguous), or none.
const placeOf = (h, searched) => {
  const at = h.at.map((a) => `\`${a.file}:${a.line}\``).join(" or ");
  const files = `${searched.destinations} destination file${searched.destinations === 1 ? "" : "s"}`;
  if (!h.at.length) return `not found (searched ${files}${searched.fallback ? ` and \`${searched.fallback}\`` : ""})`;
  return `${at}${h.at.length > 1 ? " (ambiguous)" : ""}${h.in === "fallback" ? ` (outside the destinations, in \`${searched.fallback}\`)` : ""}`;
};
const fence = (diff) => (diff ? [`  \`\`\`diff`, ...diff.split("\n").map((l) => `  ${l}`), "  ```"] : []);

export function render(report, { skipAuto = false } = {}) {
  const short = (s) => s.slice(0, 8);
  const lines = [`# Port list: upstream ${short(report.from)}..${short(report.to)} (${report.commits} commits)`, ""];
  if (!report.commits) return `${lines[0]}\n\nNo new upstream commits.\n`;
  lines.push(CATEGORIES.map((c) => `${c} ${report.counts[c]}`).join(" · "), "");
  for (const c of WORK) {
    const items = report.items.filter((i) => i.category === c);
    if (!items.length) continue;
    lines.push(`## ${c}`, "", INTRO[c], "");
    for (const i of items) {
      if (c === "unmapped") lines.push(`- \`${i.file}\` (${i.status}): ${i.note}`);
      else if (c === "converted-class") lines.push(`- \`${i.file}\`${i.forkFile !== i.file ? ` → \`${i.forkFile}\`` : ""}: \`${i.token}\` (line ${i.lines.join(", ")}; \`${i.from}\` → ${i.to.split(", ").map((t) => `\`${t}\``).join(", ")}; ${i.how}${i.edited ? "; also on upstream's old line" : ""})`);
      else if (c === "other") lines.push(`- \`${i.file}\`${i.forkFile !== i.file ? ` → \`${i.forkFile}\`` : ""} (${i.status})${i.note ? `: ${i.note}` : ""}`);
      else {
        lines.push(`- \`${i.declaration}\` (${i.kind}) in \`${i.file}\` → fork \`${i.to ?? i.forkFile}\`${i.derived ? " (private helper, found there)" : ""}`);
        if (i.note) lines.push(`  note: ${i.note}`);
        for (const h of i.hint ?? []) lines.push(`  hint: \`${h.to}\` (${h.reasons.join("; ")})`);
        for (const h of i.at ?? []) lines.push(`  at: ${h.hunk} → ${placeOf(h, i.searched)}`);
        if (c !== "gone" || i.diff) lines.push(...fence(i.diff));
      }
    }
    lines.push("");
  }
  const auto = report.items.filter((i) => i.category === "auto");
  if (!skipAuto && auto.length) {
    const per = new Map();
    for (const i of auto) per.set(i.forkFile, (per.get(i.forkFile) ?? 0) + 1);
    lines.push("## auto", "", "Carried by the three-way merge (changed declarations per fork file):", "");
    for (const [f, n] of [...per].sort()) lines.push(`- \`${f}\` ${n}`);
    lines.push("");
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------- CLI
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2);
  const usage = (msg) => {
    console.error(`port-list: ${msg}\nusage: port-list.mjs [--from <sha>] [--to <ref>] [--json] [--only <${CATEGORIES.join(",")}>]`);
    process.exit(2);
  };
  const opts = { json: false };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--json") opts.json = true;
    else if (["--from", "--to", "--only"].includes(a) && args[i + 1]) opts[a.slice(2)] = args[++i];
    else usage(`unknown argument ${a}`);
  }
  const only = opts.only?.split(",");
  for (const c of only ?? []) if (!CATEGORIES.includes(c)) usage(`unknown category ${c}`);
  try {
    const report = portList({ from: opts.from, to: opts.to });
    if (only) report.items = report.items.filter((i) => only.includes(i.category));
    process.stdout.write(opts.json ? `${JSON.stringify(report, null, 2)}\n` : render(report));
  } catch (e) {
    console.error(`port-list: ${e.stderr?.toString().trim() || e.message}`);
    process.exit(1);
  }
}
