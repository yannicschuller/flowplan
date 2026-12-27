#!/usr/bin/env node
// Deterministic mover: lib/ + components/ → modules/<module>/…
// (and app/<x>.css files that modules.json names → modules/<module>/ui/<x>.css)
//
//   node .claude/skills/sync-upstream/move.mjs [--repo DIR] [--map FILE] [--dry-run] [--verbose] <module…> | --all
//   node .claude/skills/sync-upstream/move.mjs --check  only the resolution self-check of the current tree
//   --ts-from DIR: where to load typescript from when the tool runs outside the fork (sync-upstream.mjs)
//   --renames FILE: the renames record (default: renames.json next to the --map file; none if it is absent)
//
// 1. Builds the full old→new map for every tracked file under lib/ and
//    components/ (modules.json + folder inference for unmapped siblings; a
//    modules.json entry wins over its folder's rule, see targetOf), plus
//    every tracked file renames.json names (upstream path → fork path, any
//    folder: tests/pexels-mock.ts → tests/pexels.test-utils.ts; it wins over
//    modules.json), and fails on any collision in the WHOLE map.
// 2. For the selected modules: rewrites module specifiers (any quoted string
//    that resolves to a moved file, or sits in a moved file), path strings and
//    path mentions (plain, regex-escaped, join("lib", "x") segments; a renamed
//    file outside lib/, components/ and app/: its full path, with or without
//    the extension), then
//    renames the files (fs rename + git add, i.e. git mv) and stages the result.
// 3. Self-check: every relative / @/ specifier in an import position resolves.
// Idempotent: a module already moved has nothing left that resolves to an old path.
// Imported (port-list.mjs, sync-upstream.mjs, tests): FOLDERS, targetOf,
// plannedTreeProblems, compareWarnings, renamesOf, renameProblems; nothing runs.
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync, rmdirSync, realpathSync, lstatSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { withSourceFile } from "./ts-parse.mjs";

const argv = process.argv.slice(2);
const opt = (name, def) => {
  const i = argv.indexOf(name);
  if (i < 0) return def;
  const v = argv[i + 1];
  argv.splice(i, 2);
  return v;
};
const flag = (name) => {
  const i = argv.indexOf(name);
  if (i < 0) return false;
  argv.splice(i, 1);
  return true;
};
const HERE = path.dirname(new URL(import.meta.url).pathname);
const REPO = path.resolve(opt("--repo", process.cwd()));
const MAP_FILE = opt("--map", path.join(HERE, "modules.json"));
const RENAMES_FILE = opt("--renames", path.join(path.dirname(path.resolve(MAP_FILE)), "renames.json"));
const tsFrom = opt("--ts-from", null); // a folder whose node_modules has typescript (sync-upstream.mjs: the fork)
const TS_FROM = tsFrom && path.resolve(tsFrom);
const DRY = flag("--dry-run");
const VERBOSE = flag("--verbose");
const CHECK_ONLY = flag("--check");
const CATCH_UP = flag("--catch-up");
const ALL = flag("--all");
const selected = new Set(argv);
const MAIN = process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
if (MAIN) process.chdir(REPO);

const die = (msg) => {
  console.error(`move: ${msg}`);
  process.exit(1);
};

// ---------------------------------------------------------------- layout rules
// Sub-folders of lib/ and components/: [module, keep the folder name?]
export const FOLDERS = {
  "lib/ai": ["ai", false],
  "lib/workflows": ["workflows", false],
  "lib/fsrs": ["study", true],
  "lib/ink": ["notebooks", true],
  "lib/importers": ["import-export", true],
  "lib/cluster": ["platform", true],
  "lib/db-driver": ["platform", true],
  "lib/restarts": ["platform", true],
  "lib/workers": ["platform", true],
  "lib/feature-assistant": ["feature-modules", true],
  "lib/marketplace-official-extra": ["marketplace", true],
  "lib/calls": ["calls", false],
  "lib/mail": ["mail", false],
  "lib/mail-app": ["mail", true],
  "lib/scheduling": ["scheduling", false],
  "lib/rooms": ["rooms", false],
  "lib/displays": ["displays", false],
  "lib/appointments": ["appointments", false],
  "lib/office-start": ["office", true],
  "components/ui-kit": ["ui", true],
  "components/study": ["study", false],
  "components/whiteboard": ["whiteboards", false],
  "components/workflow": ["workflows", false],
  "components/home": ["home", false],
  "components/settings": ["settings", false],
  "components/notebook": ["notebooks", false],
  "components/ink": ["notebooks", true],
  "components/viewer2d": ["viewers", true],
  "components/viewer3d": ["viewers", true],
  "components/calls": ["calls", false],
  "components/chat": ["chat", false],
  "components/scheduling": ["scheduling", false],
  "components/rooms": ["rooms", false],
  "components/displays": ["displays", false],
  "components/mail": ["mail", false],
  "components/appointments": ["appointments", false],
  "components/office": ["office", false],
};
// Never rewritten (contents), though files in them may still move.
const EXCLUDE = [/^CHANGELOG\.md$/, /^release-notes\//, /^locales\//, /^lib\/ai\/help-docs\.json$/, /^modules\/ai\/help-docs\.json$/, /^tests\/fixtures\//, /(^|\/)node_modules\//, /^\.next/, /^pnpm-lock\.yaml$/, /^public\//];
const CODE = /\.(ts|tsx|mts|cts|mjs|cjs|js|jsx|css)$/;
const TEXT = /\.(ts|tsx|mts|cts|mjs|cjs|js|jsx|css|md|mdx|json|ya?ml|txt|sh|toml|html|svg|py|tpl|xml|csv|example)$|(^|\/)(Dockerfile|CODEOWNERS|Caddyfile|\.dockerignore|\.prettierignore|\.helmignore|\.gitignore)$/;
// Importers that run under plain node/tsx keep relative specifiers.
const BUNDLED_ROOTS = new Set(["app", "lib", "components", "modules"]);
const PLAIN_NODE = /\.(mjs|cjs|js)$/;

const lstatOrNull = (p) => {
  try {
    return lstatSync(p);
  } catch (e) {
    if (e.code === "ENOENT" || e.code === "ENOTDIR") return null; // ENOTDIR: a file in the way, reported for that folder
    throw e;
  }
};
const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 28 });
const tracked = () => git("ls-files", "-z").split("\0").filter(Boolean).filter((f) => existsSync(f));

// ---------------------------------------------------------------- the map
// A file in a FOLDERS folder follows its folder's module unless modules.json
// names it with another module (an override: one file of the folder moved on
// by a later refactor). The override changes only the module segment; the
// rest of the path is what the folder rule gives, the folder name kept or
// dropped by its flag: lib/restarts/history.ts → modules/admin/restarts/history.ts
// (not modules/admin/history.ts), components/home/format.ts → modules/ui/ui/format.ts.
// The path does not depend on which files exist, so the base and tip trees of
// a sync get the same one; a clash with another file is a map collision.
export function targetOf(file, mod) {
  const parts = file.split("/");
  const top = parts[0];
  if (parts.length === 2) return top === "lib" ? `modules/${mod}/${parts[1]}` : `modules/${mod}/ui/${parts[1]}`;
  const folder = `${top}/${parts[1]}`;
  const rule = FOLDERS[folder];
  if (!rule) throw new Error(`no folder rule for ${folder} (${file})`);
  const rest = parts.slice(rule[1] ? 1 : 2).join("/");
  return `modules/${mod}/${top === "components" ? "ui/" : ""}${rest}`;
}

// renames.json: whole files the fork renamed, upstream path → fork path. → Map from → to.
export function renamesOf(record) {
  return new Map((record?.renames ?? []).map((r) => [r.from, r.to]));
}
function readRenames(file) {
  if (!existsSync(file)) return { renames: [] };
  return JSON.parse(readFileSync(file, "utf8"));
}

// What makes a renames record unusable: a missing field, a file renamed twice
// or two files renamed to one path, a chain (a destination that is another
// entry's upstream path), a destination in upstream's layout (lib/, components/).
export function renameProblems(record) {
  const out = [];
  const list = record?.renames;
  if (!Array.isArray(list)) return ["renames.json: `renames` must be an array"];
  const froms = new Map();
  const tos = new Map();
  for (const r of list) {
    if (typeof r?.from !== "string" || typeof r?.to !== "string" || typeof r?.note !== "string" || !r.from || !r.to || !r.note.trim()) {
      out.push(`renames.json: every entry needs from, to and a note (${JSON.stringify(r)})`);
      continue;
    }
    const unsafe = (p) => p.startsWith("/") || p.includes("\\") || p.split("/").some((part) => part === "" || part === "." || part === "..");
    if (unsafe(r.from) || unsafe(r.to)) {
      out.push(`renames.json: ${r.from} → ${r.to} must be repository-relative paths without ., .. or empty parts`);
      continue;
    }
    if (r.from === r.to) out.push(`renames.json: ${r.from} is renamed to itself`);
    if (/^(lib|components)\//.test(r.to)) out.push(`renames.json: ${r.from} → ${r.to} lands in upstream's layout`);
    if (froms.has(r.from)) out.push(`renames.json: ${r.from} is renamed twice`);
    if (tos.has(r.to)) out.push(`renames.json: ${tos.get(r.to)} + ${r.from} → ${r.to}`);
    froms.set(r.from, r.to);
    tos.set(r.to, r.from);
  }
  for (const [from, to] of froms) if (froms.has(to)) out.push(`renames.json: ${from} → ${to} is itself renamed (name the final path)`);
  return out;
}

function buildMap(files) {
  const assigned = JSON.parse(readFileSync(MAP_FILE, "utf8"));
  const renameRecord = readRenames(RENAMES_FILE);
  const problems = [...renameProblems(renameRecord)];
  // A broken record moves nothing (an absolute or ../ destination would not even map).
  const renamed = problems.length ? new Map() : renamesOf(renameRecord);
  const unmapped = [];
  const map = new Map(); // old → { to, mod }
  for (const f of files) {
    // A renamed file goes where renames.json says, in any folder.
    if (renamed.has(f)) {
      const to = renamed.get(f);
      map.set(f, { to, mod: moduleOf(to) ?? "(renamed)", renamed: true });
      continue;
    }
    // app/ files move only when modules.json names them (the CSS of a component).
    if (!/^(lib|components)\//.test(f) && !(f.startsWith("app/") && assigned[f])) continue;
    let mod = assigned[f];
    if (!mod) {
      const parts = f.split("/");
      const rule = parts.length > 2 && FOLDERS[`${parts[0]}/${parts[1]}`];
      if (!rule) {
        problems.push(`unmapped top-level file ${f} (add it to ${path.basename(MAP_FILE)})`);
        continue;
      }
      mod = rule[0];
      unmapped.push(`${f} → follows its folder (${mod})`);
    }
    try {
      map.set(f, { to: targetOf(f, mod), mod });
    } catch (e) {
      problems.push(e.message);
    }
  }
  for (const [k, mod] of Object.entries(assigned)) {
    if (map.has(k) || existsSync(k)) continue;
    let t = null;
    try { t = targetOf(k, mod); } catch {}
    if (!t || !existsSync(t)) problems.push(`modules.json names ${k}, which is neither tracked nor already moved`);
  }
  for (const [from, to] of renamed) {
    if (map.has(from) || existsSync(from)) continue;
    if (!existsSync(to)) problems.push(`${path.basename(RENAMES_FILE)} names ${from}, which is neither tracked nor already renamed to ${to}`);
  }
  // Collisions over the whole map.
  const byTarget = new Map();
  for (const [from, { to }] of map) byTarget.set(to, [...(byTarget.get(to) ?? []), from]);
  for (const [to, froms] of byTarget) if (froms.length > 1) problems.push(`collision: ${froms.join(" + ")} → ${to}`);
  const finalFiles = new Set(files.filter((f) => !map.has(f)).concat([...map.values()].map((v) => v.to)));
  for (const f of files) if (!map.has(f) && byTarget.has(f)) problems.push(`collision: ${byTarget.get(f).join(" + ")} → ${f} (already exists)`);
  // Same folder, same stem, two extensions that "./x" could resolve to.
  const RESOLVING = /\.(d\.ts|tsx?|jsx?|mjs|cjs)$/;
  const stems = new Map();
  for (const f of finalFiles) {
    const m = f.match(RESOLVING);
    if (!m) continue;
    const stem = f.slice(0, -m[0].length);
    stems.set(stem, [...(stems.get(stem) ?? []), f]);
  }
  const ambiguous = [];
  for (const fs of stems.values()) if (fs.length > 1 && fs.some((f) => f.startsWith("modules/"))) {
    const inverse = new Map([...map].map(([o, v]) => [v.to, o]));
    const oldStems = fs.map((f) => { const o = inverse.get(f) ?? f; return o.slice(0, -o.match(RESOLVING)[0].length); });
    const preexisting = oldStems.every((o) => o === oldStems[0]);
    ambiguous.push(`${preexisting ? "pre-existing " : ""}extension ambiguity: ${fs.join(" + ")}`);
  }
  // A file and a folder with the same name ("./x" → x.ts, never x/index.ts).
  const dirs = new Set();
  for (const f of finalFiles) for (let d = path.posix.dirname(f); d !== "."; d = path.posix.dirname(d)) dirs.add(d);
  const shadow = [];
  for (const d of dirs) if (d.startsWith("modules/") && stems.has(d)) shadow.push(`file/folder name clash: ${stems.get(d).join(" + ")} next to folder ${d}/`);
  return { map, problems, unmapped, ambiguous, shadow };
}

// ---------------------------------------------------------------- resolution
const EXTS = [".ts", ".tsx", ".d.ts", ".js", ".jsx", ".mjs", ".cjs", ".json", ".css"];
const INDEX = ["/index.ts", "/index.tsx", "/index.js", "/index.mjs"];
function makeWorld(files) {
  const set = new Set(files);
  const dirs = new Set([""]);
  for (const f of files) for (let d = path.posix.dirname(f); d !== "."; d = path.posix.dirname(d)) dirs.add(d);
  return { set, dirs };
}
// → { target, how, query } | null. `how` rebuilds the specifier from a new target.
function resolveSpec(world, from, spec, allowDir = false) {
  const q = spec.search(/[?#]/);
  const query = q >= 0 ? spec.slice(q) : "";
  const bare = q >= 0 ? spec.slice(0, q) : spec;
  let base;
  if (bare.startsWith("@/")) base = bare.slice(2);
  else if (bare === "." || bare === ".." || bare.startsWith("./") || bare.startsWith("../")) base = path.posix.join(path.posix.dirname(from), bare);
  else return null;
  if (base.startsWith("..")) return null;
  const trail = bare.endsWith("/") && bare.length > 1;
  const clean = base.replace(/\/$/, "").replace(/^\.$/, "");
  if (!trail && world.set.has(clean)) return { target: clean, how: { kind: "exact" }, query };
  if (!trail) {
    for (const e of EXTS) if (world.set.has(clean + e)) return { target: clean + e, how: { kind: "ext", ext: e }, query };
    const js = clean.match(/\.(m?)js$/);
    if (js) for (const e of js[1] ? [".mts"] : [".ts", ".tsx"]) {
      const c = clean.slice(0, -js[0].length) + e;
      if (world.set.has(c)) return { target: c, how: { kind: "jsts", from: e, to: js[0] }, query };
    }
  }
  for (const i of INDEX) if (world.set.has(clean + i)) return { target: clean + i, how: { kind: "index", index: i, trail }, query };
  if (allowDir && world.dirs.has(clean)) return { target: clean, how: { kind: "dir", trail }, query, dir: true };
  return null;
}
function rebuild(newTarget, how) {
  switch (how.kind) {
    case "exact": return newTarget;
    case "ext": return newTarget.slice(0, -how.ext.length);
    case "jsts": return newTarget.slice(0, -how.from.length) + how.to;
    case "index": return newTarget.slice(0, -how.index.length) + (how.trail ? "/" : "");
    case "dir": return newTarget + (how.trail ? "/" : "");
  }
}
const relSpec = (fromFile, toPath, trailing) => {
  let r = path.posix.relative(path.posix.dirname(fromFile), toPath || ".");
  if (r === "") r = ".";
  if (!r.startsWith(".")) r = `./${r}`;
  if (trailing && !r.endsWith("/")) r += "/";
  return r;
};
const moduleOf = (p) => (p.startsWith("modules/") ? p.split("/")[1] : null);

// Quoted strings that could be specifiers: './…', '../…', '@/…', '.', '..'
const STRING = /(["'`])((?:\.{1,2}\/|@\/|\.{1,2}(?=["'`]))[^"'`\n\\$]*)\1/g;
// Import positions (for the self-check).
const IMPORT_POS = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*|\brequire\.resolve\s*\(\s*|\bnew\s+URL\s*\(\s*|@import\s+(?:url\(\s*)?|reference\s+path=)$/;

// ---------------------------------------------------------------- passes
function specifierPass(file, newFile, text, world, oldToNew, stats) {
  const fileMoved = newFile !== file;
  const dirs = dirsIn(file, text);
  let ranges = null;
  const comments = () => (ranges ??= commentRanges(file, text));
  let out = "";
  let last = 0;
  for (const m of text.matchAll(STRING)) {
    const [whole, q, spec] = m;
    const before = text.slice(Math.max(0, m.index - 40), m.index);
    const inNewUrl = /\bnew\s+URL\s*\(\s*$/.test(before);
    const r = resolveSpec(world, file, spec, inNewUrl);
    if (!r) continue;
    let newTarget;
    if (r.dir) {
      if (!inNewUrl) continue; // "./" elsewhere is more likely a URL than a folder
      newTarget = (dirs.has(r.target) && dirs.get(r.target, () => inRanges(comments(), m.index))) || r.target;
    } else newTarget = oldToNew.get(r.target) ?? r.target;
    const targetMoved = newTarget !== r.target;
    if (!targetMoved && !fileMoved) continue;
    const wasAlias = spec.startsWith("@/");
    if (wasAlias && !targetMoved) continue; // @/x of a file that stays: valid anywhere
    const rebuilt = rebuild(newTarget, r.how);
    let next;
    if (wasAlias) next = `@/${rebuilt}`;
    else {
      const top = newFile.split("/")[0];
      const keepRelative =
        inNewUrl || PLAIN_NODE.test(newFile) || !BUNDLED_ROOTS.has(top) || (moduleOf(newFile) && moduleOf(newFile) === moduleOf(newTarget));
      next = keepRelative ? (r.how.kind === "dir" ? relSpec(newFile, newTarget, r.how.trail) : relSpec(newFile, rebuilt, false)) : `@/${rebuilt}`;
      if (r.how.kind === "index" && r.how.trail && keepRelative && !next.endsWith("/")) next += "/";
    }
    next += r.query;
    if (next === spec) continue;
    out += text.slice(last, m.index) + q + next + q;
    last = m.index + whole.length;
    stats.specifiers++;
    if (VERBOSE) console.log(`  spec  ${newFile}: ${spec} → ${next}`);
  }
  return last ? out + text.slice(last) : text;
}

// A folder moves whole when its files land together. In a FOLDERS folder an
// override sends single files elsewhere; the folder then goes where the
// files of the folder rule go (splitDirs keeps the rest of its files), and a
// mention of it resolves by the files the mentioning text names (dirsIn).
let dirMap = new Map();
let splitDirs = new Map(); // folder → Map(old → new) of every file below it
let planProblems = []; // folder paths and globs in code whose files land in more than one place
let planNotes = []; // the same in prose (docs, comments of non-code files): left to the folder rule, reported
const ruleOf = (f) => {
  const parts = f.split("/");
  return parts.length > 2 ? FOLDERS[`${parts[0]}/${parts[1]}`] : undefined;
};
const isOverride = (f, to) => {
  const rule = ruleOf(f);
  return Boolean(rule) && to !== targetOf(f, rule[0]);
};
// planned: old → new for every file of the map, moving now or not.
function buildDirMap(allFiles, moving, planned = moving) {
  const out = new Map();
  splitDirs = new Map();
  const dirs = new Set();
  for (const f of moving.keys()) for (let d = path.posix.dirname(f); d !== "."; d = path.posix.dirname(d)) dirs.add(d);
  for (const d of dirs) {
    const below = allFiles.filter((f) => f.startsWith(`${d}/`));
    const core = below.filter((f) => !(planned.has(f) && isOverride(f, planned.get(f))));
    if (!core.length || !core.every((f) => moving.has(f))) continue;
    const first = core[0];
    const nd = moving.get(first).slice(0, moving.get(first).length - (first.length - d.length));
    if (!core.every((f) => moving.get(f) === nd + f.slice(d.length))) continue;
    out.set(d, nd);
    if (core.length < below.length) splitDirs.set(d, new Map(below.map((f) => [f, moving.get(f) ?? f])));
  }
  return out;
}
const escRe = (x) => x.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
// The comments of a code file as [start, end) ranges. CSS: /* */ outside
// quotes, scanned by hand. JS/TS: from the TypeScript parser, so a regular
// expression after if (…) or // in JSX text is code; asked only for a file
// whose answer matters (a split folder or a glob in it), one parse per text.
const commentCache = new Map();
function commentRanges(file, text) {
  if (!CODE.test(file)) return [];
  if (!file.endsWith(".css")) {
    if (!commentCache.has(text)) commentCache.set(text, parsedComments(file, text));
    return commentCache.get(text);
  }
  const out = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '"' || text[i] === "'") {
      const q = text[i];
      for (i++; i < text.length && text[i] !== q && text[i] !== "\n"; i++) if (text[i] === "\\") i++;
    } else if (text.startsWith("/*", i)) {
      const end = text.indexOf("*/", i + 2);
      const stop = end < 0 ? text.length : end + 2;
      out.push([i, stop]);
      i = stop - 1;
    }
  }
  return out;
}
// The parser (ts-parse.mjs): found from this script's folder, the working
// folder or --ts-from; without it the tool stops rather than guess at comments.
const TS_DIRS = [HERE, process.cwd(), TS_FROM];
function parsedComments(file, text) {
  try {
    return withSourceFile(TS_DIRS, file, text, (source, { K, scanner }) => {
      const out = [];
      // Trivia tokens from `a` until `b`, or until the first other token (`first`).
      const scan = (a, b, first) => {
        scanner.setText(text, a, b - a);
        for (let k = scanner.scan(); k !== K.EndOfFile; k = scanner.scan()) {
          if (k === K.SingleLineCommentTrivia || k === K.MultiLineCommentTrivia) out.push([scanner.getTokenStart(), scanner.getTokenEnd()]);
          else if (first && (k < K.FirstTriviaToken || k > K.LastTriviaToken)) return;
        }
      };
      // Between the children of a node there are only punctuation, keywords and
      // trivia; a token (identifier, literal, regex, JSX text) has trivia before it only.
      const walk = (node) => {
        const kids = [];
        node.forEachChild((c) => { kids.push(c); }, (cs) => { kids.push(...cs); });
        if (!kids.length && node.kind < K.FirstNode) {
          if (node.kind !== K.JsxText && node.kind !== K.JsxTextAllWhiteSpaces) scan(node.pos, node.end, true);
          return;
        }
        let at = node.pos;
        for (const c of kids) {
          if (c.pos > at) scan(at, c.pos, false);
          walk(c);
          at = c.end;
        }
        if (node.end > at) scan(at, node.end, false);
      };
      walk(source);
      return out.sort((x, y) => x[0] - y[0]);
    });
  } catch (e) {
    die(`${e.message} (needed to tell comments from code)`);
  }
}
const inRanges = (ranges, at) => ranges.some(([a, b]) => at >= a && at < b);
// The text with its comments blanked (offsets kept).
const codeText = (text, ranges) => {
  let out = "";
  let last = 0;
  for (const [a, b] of ranges) {
    out += text.slice(last, a) + text.slice(a, b).replace(/[^\n]/g, " ");
    last = b;
  }
  return out + text.slice(last);
};
// dirMap as one file's text sees it. In code a split folder goes where the
// files of it that the code (the text without its comments) names by file
// name go – where the folder rule's files go if it names none – and is a
// plan problem if they go to two places. In prose (upstream docs the fork
// cannot edit before the move, and the comments of code) it goes where the
// folder rule's files go, with a note if the text names an overridden file.
// get(d, inComment): inComment() tells whether the mention sits in a comment
// of a code file; asked only for a split folder.
function dirsIn(file, text) {
  if (!splitDirs.size) return { has: (d) => dirMap.has(d), get: (d) => dirMap.get(d) };
  let code = null;
  const get = (d, inComment = () => false) => {
    const below = splitDirs.get(d);
    if (!below) return dirMap.get(d);
    const prose = !CODE.test(file) || inComment();
    const names = prose ? text : (code ??= codeText(text, commentRanges(file, text)));
    const named = [...below.keys()].filter((f) => new RegExp(`(?<![\\w\\-.])${escRe(path.posix.basename(f))}(?![\\w\\-])`).test(names));
    const to = new Set(named.map((f) => below.get(f).slice(0, below.get(f).length - (f.length - d.length))));
    const list = named.map((f) => `${f} → ${below.get(f)}`).join(", ");
    if (prose) {
      if (to.size > 1 || (to.size === 1 && !to.has(dirMap.get(d))))
        planNotes.push(`${file}: the folder ${d} → ${dirMap.get(d)} (its folder rule), though the text names files that go elsewhere (${named.filter((f) => !below.get(f).startsWith(`${dirMap.get(d)}/`)).map((f) => `${f} → ${below.get(f)}`).join(", ")})`);
      return dirMap.get(d);
    }
    if (to.size <= 1) return to.size ? [...to][0] : dirMap.get(d);
    planProblems.push(`${file} mentions the folder ${d}, whose files it names go to more than one place (${list}); name one place in the text by hand`);
    return dirMap.get(d);
  };
  return { has: (d) => dirMap.has(d), get };
}

// Path mentions: plain (lib/x.ts, ./lib/x, @/lib/x, /lib/x), escaped (lib\/x\.ts), segments ("lib", "x.ts").
// Under app/ only the files in the map match (the CSS that modules.json names).
function buildPathTable(moving, world) {
  const files = new Map(moving); // with extension
  const stems = new Map(); // extensionless (lib/x for lib/x.ts), never a folder's name
  const stemCount = new Map();
  for (const f of moving.keys()) {
    const m = f.match(/\.(tsx?|mjs|js)$/);
    if (m) stemCount.set(f.slice(0, -m[0].length), (stemCount.get(f.slice(0, -m[0].length)) ?? 0) + 1);
  }
  for (const [f, t] of moving) {
    const m = f.match(/\.(tsx?|mjs|js)$/);
    const stem = m && f.slice(0, -m[0].length);
    if (m && stemCount.get(stem) === 1 && !world.dirs.has(stem)) stems.set(stem, t.slice(0, -m[0].length));
  }
  const final = new Set([...[...world.set].filter((f) => !moving.has(f)), ...moving.values()]);
  return { files, stems, moving, world, final };
}
function longest(run, table, boundaryOk) {
  for (let i = run.length; i > 0; i--) {
    const key = run.slice(0, i);
    if (table.has(key) && boundaryOk(run, i)) return key;
  }
  return null;
}
const RIGHT_OK = (run, i) => i === run.length ? true : run[i] === "/" || (run[i] === "." && !/[\w]/.test(run[i + 1] ?? ""));
const PLAIN = /(?<![\w@.\-/\\:])(@\/|\/|(?:\.{1,2}\/)*)((?:lib|components|app)\/[\w\-./]*)/g;
// A path with *, **, ? and {a,b} in it; one with any of them is a glob. A
// trailing ? is part of it unless a space or the end follows (prose: "lib/x.ts?").
const GLOB = /(?<![\w@.\-/\\:])(@\/|\/|(?:\.{1,2}\/)*)((?:lib|components|app)\/(?:[\w\-./*?]|\{[\w\-.,/*?]*\})*(?:[\w\-*]|\?(?!\s|$)|\{[\w\-.,/*?]*\}))/g;
const GLOB_CHARS = /[*?]|\{[^}]*,[^}]*\}/;
// A glob that goes on with [, ( or an unclosed { (character classes,
// extglobs) or an escaped character (\. or \\. in a string, not an escaped
// quote), or a path that goes on with [ (lib/x/[jp]*.ts), is a pattern the
// tool does not evaluate. (A path's own [ is a route folder, app/api/[id]/,
// below a folder where nothing moves, so it is not reported.)
const GLOB_UNSUPPORTED_NEXT = /^[\w\-./*?]*(?:[[({]|\\[^\w\s"'`])/;
const PATH_UNSUPPORTED_NEXT = /^[\w\-./]*\[/;
function globRe(glob) {
  let out = "";
  for (let i = 0; i < glob.length; ) {
    if (glob.startsWith("**/", i)) { out += "(?:.*/)?"; i += 3; }
    else if (glob.startsWith("**", i)) { out += ".*"; i += 2; }
    else if (glob[i] === "*") { out += "[^/]*"; i++; }
    else if (glob[i] === "?") { out += "[^/]"; i++; }
    else if (glob[i] === "{") {
      const end = glob.indexOf("}", i);
      out += `(?:${glob.slice(i + 1, end).split(",").map(globRe).join("|")})`;
      i = end + 1;
    } else { out += escRe(glob[i]); i++; }
  }
  return out;
}
const WRAPPED = /(?<![\w@.\-/\\:])(@\/|\/|(?:\.{1,2}\/)*)((?:lib|components|app)\/(?:[\w\-./]*[-/])?)(\n[ \t]*(?:\/\/+|\*|#)?[ \t]*)([\w\-./]+)/g;
const ESCAPED = /(?<![\w@-])((?:lib|components|app)\\\/(?:[\w-]|\\\.|\\\/)*)/g;
const SEGMENTS = /(["'])(lib|components|app)\1((?:\s*,\s*(["'])[\w.-]+\4)+)/g;

function pathPass(file, text, table, stats) {
  const { files, stems } = table;
  const dirs = dirsIn(file, text);
  // Comments of the text a stage works on (offsets of that text).
  const commentsOf = (t) => {
    let ranges = null;
    return (at) => inRanges((ranges ??= commentRanges(file, t)), at);
  };
  const lookup = (run, prose) => {
    const f = longest(run, files, RIGHT_OK);
    const d = longest(run, dirs, (r, i) => i === r.length || r[i] === "/" || (r[i] === "." && !/[\w]/.test(r[i + 1] ?? "")));
    const s = longest(run, stems, (r, i) => i === r.length || !/[\w\-./*]/.test(r[i]) || (r[i] === "." && !/[\w]/.test(r[i + 1] ?? "")));
    const cands = [f && [f, files], d && [d, { get: (k) => dirs.get(k, prose) }], s && [s, stems]].filter(Boolean).sort((a, b) => b[0].length - a[0].length);
    return cands[0] ? [cands[0][0], cands[0][1].get(cands[0][0])] : null;
  };
  // Globs: lib/x/**/*.ts moves when every file it names moves below one
  // folder, each keeping its path below the glob's literal folder (base),
  // and the moved glob names exactly their destinations. A glob the tool
  // cannot move stops the run in code – a code file outside its comments, or
  // a JSON file (tsconfig, package.json: configuration that tools read) – and
  // is a warning in prose. Except a glob over a whole root (lib/**/*.ts): its
  // files go to many modules, upstream keeps it, the fork keeps its own line
  // next to it (next.config.ts), so it is left as is with a warning. A glob
  // whose files partly move and partly stay (./app/*.css) is left as is with
  // a warning too. Every pattern that names files and is not rewritten here
  // is kept from the plain pass.
  const globComment = commentsOf(text);
  const kept = new Set(); // patterns left as is: the plain pass leaves their folder too
  const shown = table.moving.get(file) ?? file;
  let changed = text.replace(GLOB, (whole, prefix, glob, offset, all) => {
    const rest = all.slice(offset + whole.length, offset + whole.length + 80);
    const isGlob = GLOB_CHARS.test(glob);
    const unsupported = rest.match(isGlob ? GLOB_UNSUPPORTED_NEXT : PATH_UNSUPPORTED_NEXT);
    if (!unsupported && !isGlob) return whole;
    const segs = glob.split("/");
    const k = segs.findIndex((s) => /[*?{]/.test(s));
    const literal = glob + (unsupported?.[0] ?? "");
    const base = k >= 0 ? segs.slice(0, k).join("/") : literal.slice(0, literal.lastIndexOf("/"));
    const inCode = () => (CODE.test(file) && !globComment(offset)) || file.endsWith(".json");
    const keep = (pattern = whole) => {
      kept.add(pattern);
      return whole;
    };
    const leave = (problem, note, pattern) => {
      if (inCode()) planProblems.push(`${file}: ${problem}`);
      else planNotes.push(`${file}: ${note}`);
      return keep(pattern);
    };
    if (unsupported) {
      const pattern = whole + unsupported[0];
      if (![...table.world.set].some((f) => f.startsWith(`${base}/`) && table.moving.has(f))) return keep(pattern);
      const msg = `the glob ${pattern}… goes on with a pattern the tool cannot evaluate`;
      return leave(`${msg} (cannot evaluate the glob); rewrite it by hand`, `${msg}, left as is`, pattern);
    }
    const re = new RegExp(`^${globRe(glob)}$`);
    const named = [...table.world.set].filter((f) => re.test(f));
    // Names no file: not a pattern over files (a query, ../lib/x.ts?v=${n}), its path is a plain path.
    if (!named.length) return whole;
    // Catch-up sees only the files modules.json names, not an override's folder siblings.
    if (CATCH_UP && named.some((f) => table.moving.has(f) && isOverride(f, table.moving.get(f)))) return keep();
    const placeOf = (f) => {
      const to = table.moving.get(f);
      if (!to) return false;
      const tail = f.slice(base.length);
      return to.endsWith(tail) ? to.slice(0, to.length - tail.length) : path.posix.dirname(to);
    };
    const to = new Set(named.map(placeOf));
    const places = [...to].filter(Boolean);
    if (places.length > 1) {
      if (!base.includes("/")) {
        planNotes.push(`${file}: the glob ${whole} names files that go to more than one place, left as is: check the fork's own line in ${shown}`);
        return keep();
      }
      return leave(`the glob ${whole} names files that go to more than one place (${places.join(", ")}); rewrite it by hand`, `the glob ${whole} left as is, its files go to more than one place (${places.join(", ")})`);
    }
    if (!places.length) return keep();
    if (to.has(false)) {
      const moves = named.filter((f) => table.moving.has(f)).map((f) => `${f} → ${table.moving.get(f)}`);
      planNotes.push(`${file}: the glob ${whole} names files that move (${moves.join(", ")}) and files that stay, left as is: check it in ${shown}`);
      return keep();
    }
    const moved = `${[...to][0]}${glob.slice(base.length)}`;
    const movedRe = new RegExp(`^${globRe(moved)}$`);
    const want = named.map((f) => table.moving.get(f)).sort();
    const got = [...table.final].filter((f) => movedRe.test(f)).sort();
    if (got.join("\n") !== want.join("\n")) {
      const msg = `the glob ${whole} cannot be rewritten to match the destinations of its files (${moved} would name ${got.join(", ") || "nothing"}; they are ${want.join(", ")})`;
      return leave(`${msg}; rewrite it by hand`, `${msg}, left as is`);
    }
    const next = `${prefix}${moved}`;
    stats.globs++;
    if (VERBOSE) console.log(`  glob  ${file}: ${whole} → ${next}`);
    return next;
  });
  // A path wrapped at a dash onto the next comment line: "lib/comment-\n// margin.ts".
  changed = changed.replace(WRAPPED, (whole, prefix, run, sep, token) => {
    const cand = run + token;
    const f = longest(cand, files, RIGHT_OK);
    if (!f || f.length <= run.length || f.slice(run.length).includes("/")) return whole;
    const to = files.get(f);
    stats.wrapped++;
    if (VERBOSE) console.log(`  wrap  ${file}: ${f} → ${to}`);
    return prefix + to.slice(0, to.length - (f.length - run.length)) + sep + token;
  });
  const plainComment = commentsOf(changed);
  changed = changed.replace(PLAIN, (whole, prefix, run, offset, all) => {
    if (all[offset + whole.length] === "*" || [...kept].some((g) => all.startsWith(g, offset))) return whole; // a glob that does not move as one
    const hit = lookup(run, () => plainComment(offset));
    if (!hit) return whole;
    stats.paths++;
    if (VERBOSE) console.log(`  path  ${file}: ${prefix}${hit[0]} → ${prefix}${hit[1]}`);
    return prefix + hit[1] + run.slice(hit[0].length);
  });
  if (CODE.test(file)) {
    const escapedComment = commentsOf(changed);
    changed = changed.replace(ESCAPED, (whole, run, offset) => {
      const plain = run.replace(/\\(.)/g, "$1");
      const hit = lookup(plain, () => escapedComment(offset));
      if (!hit) return whole;
      stats.escaped++;
      if (VERBOSE) console.log(`  esc   ${file}: ${run} → ${hit[1]}`);
      const esc = (s) => s.replace(/[./]/g, (c) => `\\${c}`);
      return esc(hit[1]) + esc(plain.slice(hit[0].length));
    });
    const segmentsComment = commentsOf(changed);
    changed = changed.replace(SEGMENTS, (whole, q, head, rest, _q2, offset) => {
      const segs = [head, ...[...rest.matchAll(/(["'])([\w.-]+)\1/g)].map((m) => m[2])];
      for (let k = segs.length; k >= 2; k--) {
        const key = segs.slice(0, k).join("/");
        const to = files.get(key) ?? (dirs.has(key) ? dirs.get(key, () => segmentsComment(offset)) : undefined);
        if (!to) continue;
        stats.segments++;
        if (VERBOSE) console.log(`  seg   ${file}: ${key} → ${to}`);
        const sep = rest.match(/^\s*,\s*/)[0];
        return [...to.split("/"), ...segs.slice(k)].map((s) => q + s + q).join(sep);
      }
      return whole;
    });
  }
  return changed;
}

// Path mentions of renamed files outside lib/, components/ and app/, which
// the plain pass does not read (tests/pexels-mock.ts in a comment, a
// readFileSync("tests/helpers/ai-mock.ts")): the full path, with or without
// its extension, after ./, ../, / or @/. A bare file name stays.
function renameTable(moving, renamedFiles) {
  const EXT = /\.(d\.ts|tsx?|mts|cts|mjs|cjs|jsx?)$/;
  return [...moving]
    .filter(([from]) => renamedFiles.has(from) && !/^(lib|components|app)\//.test(from))
    .map(([from, to]) => {
      const ext = from.match(EXT)?.[0] ?? "";
      const toExt = to.match(EXT)?.[0] ?? "";
      const stem = from.slice(0, from.length - ext.length);
      const re = new RegExp(`(?<![\\w@.\\-/\\\\:])((?:@\\/|\\/|(?:\\.{1,2}\\/)*))${escRe(stem)}(${escRe(ext)})?(?![\\w\\-/]|\\.\\w)`, "g");
      return { re, from, to, toStem: to.slice(0, to.length - toExt.length), stem };
    });
}
// A regex literal's or RegExp string's form of a path: tests\/x-mock\.ts.
const regexForm = (p) => p.replace(/[./]/g, "\\$&");
function renamePass(file, text, table, stats) {
  let out = text;
  for (const { re, from, to, toStem, stem } of table) {
    for (const [a, b] of [[from, to], [stem, toStem]]) {
      const escaped = new RegExp(`(?<![\\w\\-])${escRe(regexForm(a))}(?![\\w\\-]|\\\\\\.\\w)`, "g");
      out = out.replace(escaped, () => {
        stats.escaped++;
        return regexForm(b).replaceAll("$", "$$$$");
      });
    }
    if (!out.includes(stem)) continue;
    out = out.replace(re, (whole, prefix, ext) => {
      // ./ or ../ is relative to this file: it is the renamed file only if it resolves there
      // (a vendored tests/x-mock.ts next to this file stays).
      if (prefix.startsWith(".") && path.posix.normalize(path.posix.join(path.posix.dirname(file), prefix + stem)) !== stem) return whole;
      stats.paths++;
      if (VERBOSE) console.log(`  path  ${file}: ${whole} → ${prefix}${ext ? to : toStem}`);
      return prefix + (ext ? to : toStem);
    });
  }
  return out;
}

// The keys a rewrite merged into another one in a JSON object, or null.
function lostJsonKeys(before, after) {
  let a, b;
  try { a = JSON.parse(before); b = JSON.parse(after); } catch { return null; }
  const walk = (x, y) => {
    if (Array.isArray(x) && Array.isArray(y)) {
      for (let i = 0; i < Math.min(x.length, y.length); i++) { const r = walk(x[i], y[i]); if (r) return r; }
      return null;
    }
    if (!x || !y || typeof x !== "object" || typeof y !== "object") return null;
    const xs = Object.keys(x), ys = Object.keys(y);
    if (ys.length < xs.length) return xs.filter((k) => !(k in y)).join(", ");
    for (let i = 0; i < xs.length; i++) { const r = walk(x[xs[i]], y[ys[i]]); if (r) return r; }
    return null;
  };
  return walk(a, b);
}

// A sorted list of paths in a canonical JSON file stays sorted after the rewrite.
function resortJson(file, before, after, stats) {
  let a, b;
  try { a = JSON.parse(before); b = JSON.parse(after); } catch { return after; }
  if (before !== `${JSON.stringify(a, null, 2)}\n`) return after;
  const sorted = (xs) => xs.every((x, i) => i === 0 || xs[i - 1] <= x);
  const walk = (x, y) => {
    if (Array.isArray(x) && Array.isArray(y)) {
      if (x.length > 1 && x.every((v) => typeof v === "string") && sorted(x) && !sorted(y)) {
        y.sort();
        stats.resorted++;
        if (VERBOSE) console.log(`  sort  ${file}: a list of ${y.length}`);
      } else x.forEach((v, i) => walk(v, y[i]));
    } else if (x && y && typeof x === "object" && typeof y === "object") for (const k of Object.keys(x)) walk(x[k], y[k]);
  };
  walk(a, b);
  return `${JSON.stringify(b, null, 2)}\n`;
}

// ---------------------------------------------------------------- self-check
function selfCheck(files, label) {
  const world = makeWorld(files);
  const bad = [];
  for (const f of files) {
    if (!CODE.test(f) || EXCLUDE.some((r) => r.test(f))) continue;
    const text = readFileSync(f, "utf8");
    for (const m of text.matchAll(STRING)) {
      const before = text.slice(Math.max(0, m.index - 40), m.index);
      if (!IMPORT_POS.test(before)) continue;
      if (!resolveSpec(world, f, m[2], /new\s+URL\s*\(\s*$/.test(before))) bad.push(`${f}: ${m[2]}`);
    }
  }
  console.log(`self-check (${label}): ${bad.length} unresolved relative/@/ specifiers in import positions`);
  for (const b of bad) console.log(`  ${b}`);
  return bad;
}

// The planned tree itself, on any file system (a fork checked out on macOS
// is the norm): a destination that differs from another path only by case,
// or whose path is also a folder of another path or has another path (a file
// that stays too) as one of its folders. (A destination equal to a path that
// stays is a map collision, found in buildMap.)
export function plannedTreeProblems(staying, destinations) {
  const out = new Set();
  const finals = [...staying, ...destinations];
  const dest = new Set(destinations.map((b) => b.toLowerCase()));
  const byLower = new Map();
  for (const f of finals) byLower.set(f.toLowerCase(), [...(byLower.get(f.toLowerCase()) ?? []), f]);
  for (const [low, same] of byLower) if (same.length > 1 && dest.has(low)) out.add(`${same.join(" + ")} differ only by case`);
  for (const f of finals)
    for (let d = path.posix.dirname(f); d !== "."; d = path.posix.dirname(d))
      if (byLower.has(d.toLowerCase()) && (dest.has(d.toLowerCase()) || dest.has(f.toLowerCase())))
        out.add(`${byLower.get(d.toLowerCase()).join(" + ")} is a file and a folder of ${f}`);
  return [...out];
}

// sync-upstream.mjs: the `warning:` lines of the mover's runs on the merge
// base and the upstream tip. Those on both are not new (one count line),
// those only on the base are gone (one count line), those only on the tip
// come with this sync and are listed in full.
export function compareWarnings(baseOut, tipOut) {
  const warnings = (out) => new Set(out.split("\n").map((l) => l.match(/^\s*warning: (.*)$/)?.[1]).filter(Boolean));
  const base = warnings(baseOut);
  const tip = warnings(tipOut);
  const both = [...tip].filter((w) => base.has(w)).length;
  const gone = [...base].filter((w) => !tip.has(w)).length;
  return [
    ...(both ? [`${both} move.mjs warning(s) on both the base and the tip (not new, not repeated)`] : []),
    ...(gone ? [`${gone} move.mjs warning(s) only on the base (gone at the tip)`] : []),
    ...[...tip].filter((w) => !base.has(w)).map((w) => `warning (tip only): ${w}`),
  ];
}

// ---------------------------------------------------------------- main
function dieOnPlanProblems() {
  if (!planProblems.length) return;
  const unique = [...new Set(planProblems)];
  for (const p of unique) console.error(`  ERROR: ${p}`);
  die(`${unique.length} path(s) the tool cannot place – nothing changed`);
}
if (MAIN) main();
function main() {
  const files = tracked();
  if (CHECK_ONLY) process.exit(selfCheck(files, "current tree").length ? 1 : 0);
  if (CATCH_UP) {
    // Path mentions of files moved by earlier runs (e.g. before the tool learnt a form).
    const assigned = JSON.parse(readFileSync(MAP_FILE, "utf8"));
    const full = new Map();
    for (const [k, mod] of Object.entries(assigned)) {
      const t = targetOf(k, mod);
      if (!existsSync(k) && existsSync(t)) full.set(k, t);
    }
    dirMap = buildDirMap([...full.keys()], full);
    // Only the files modules.json names are known here: a folder with an override is not mapped.
    for (const d of splitDirs.keys()) dirMap.delete(d);
    splitDirs = new Map();
    const table = buildPathTable(full, makeWorld([...full.keys()]));
    const stats = { specifiers: 0, paths: 0, globs: 0, wrapped: 0, escaped: 0, segments: 0, resorted: 0 };
    const catchUpWrites = new Map();
    for (const f of files) {
      if (EXCLUDE.some((r) => r.test(f)) || !TEXT.test(f)) continue;
      const text = readFileSync(f, "utf8");
      if (text.includes("\0")) continue;
      let next = pathPass(f, text, table, stats);
      if (next !== text && f.endsWith(".json")) next = resortJson(f, text, next, stats);
      if (next !== text) catchUpWrites.set(f, next);
    }
    dieOnPlanProblems();
    const changedFiles = [...catchUpWrites.keys()];
    if (!DRY) for (const [f, next] of catchUpWrites) writeFileSync(f, next);
    console.log(`catch-up: ${stats.paths} plain, ${stats.globs} globs, ${stats.wrapped} wrapped, ${stats.escaped} escaped, ${stats.segments} segments in ${changedFiles.length} files${DRY ? " (dry run)" : ""}`);
    if (!DRY && changedFiles.length) execFileSync("git", ["add", "--pathspec-from-file=-", "--pathspec-file-nul"], { input: changedFiles.join("\0") });
    process.exit(0);
  }
  const { map, problems, unmapped, ambiguous, shadow } = buildMap(files);
  const renamedFiles = new Set([...map].filter(([, v]) => v.renamed).map(([k]) => k));
  console.log(`map: ${map.size} files under lib/ and components/ still to place (of ${map.size} tracked there)`);
  for (const u of unmapped) console.log(`  unmapped: ${u}`);
  for (const a of ambiguous) console.log(`  warning: ${a}`);
  for (const s of shadow) console.log(`  warning: ${s}`);
  if (problems.length) {
    for (const p of problems) console.error(`  ERROR: ${p}`);
    die(`${problems.length} problem(s) in the full map – nothing moved`);
  }
  if (!ALL && !selected.size) die("name the module(s) to move, or --all");
  const mods = new Set([...map.values()].map((v) => v.mod));
  for (const m of selected) if (!mods.has(m) && !existsSync(`modules/${m}`)) die(`unknown module "${m}"`);
  const moving = new Map([...map].filter(([, v]) => ALL || selected.has(v.mod)).map(([k, v]) => [k, v.to]));
  console.log(`moving ${moving.size} file(s) of ${ALL ? "all modules" : [...selected].join(", ")}${renamedFiles.size ? ` (${[...renamedFiles].filter((f) => moving.has(f)).length} renamed by ${path.basename(RENAMES_FILE)})` : ""}`);
  if (!moving.size) {
    console.log("nothing to move (already done?)");
    selfCheck(files, "current tree");
    process.exit(0);
  }
  dirMap = buildDirMap(files, moving, new Map([...map].map(([k, v]) => [k, v.to])));
  const world = makeWorld(files);
  const table = buildPathTable(moving, world);
  const renames = renameTable(moving, renamedFiles);
  const stats = { specifiers: 0, paths: 0, globs: 0, wrapped: 0, escaped: 0, segments: 0, resorted: 0, filesChanged: 0 };
  const writes = new Map(); // final path → content
  for (const f of files) {
    if (EXCLUDE.some((r) => r.test(f)) || !TEXT.test(f)) continue;
    const text = readFileSync(f, "utf8");
    if (text.includes("\0")) continue;
    const nf = moving.get(f) ?? f;
    let next = CODE.test(f) ? specifierPass(f, nf, text, world, moving, stats) : text;
    next = pathPass(f, next, table, stats);
    if (renames.length) next = renamePass(f, next, renames, stats);
    if (next !== text && f.endsWith(".json")) {
      const lost = lostJsonKeys(text, next);
      if (lost) die(`${f}: the rename turns two keys into one (${lost}) – a value would be lost; rename the key in the fork first`);
      next = resortJson(f, text, next, stats);
    }
    if (next !== text) {
      writes.set(nf, next);
      stats.filesChanged++;
    }
  }
  // Template-literal paths that the tool cannot follow (checked on the rewritten text).
  const dynamic = [];
  const movedKeys = [...moving.keys(), ...dirMap.keys()];
  for (const f of files) {
    if (!CODE.test(f) || EXCLUDE.some((r) => r.test(f))) continue;
    const nf = moving.get(f) ?? f;
    const text = writes.get(nf) ?? readFileSync(f, "utf8");
    for (const m of text.matchAll(/`((?:\.{1,2}\/|@\/)[^`\n$?]*)[?$][^`\n]*`/g)) {
      if (!m[0].includes("${")) continue;
      const p = m[1].startsWith("@/") ? m[1].slice(2) : path.posix.join(path.posix.dirname(f), m[1]);
      const stale = movedKeys.some((k) => p === k || p.startsWith(`${k}/`) || (p.length > 4 && k.startsWith(p)));
      if (stale || (nf !== f && !m[1].startsWith("@/"))) dynamic.push(`${nf}: ${m[0]}`);
    }
  }
  // Extensionless mentions (lib/x without .ts) are not rewritten: report them.
  const residual = [];
  {
    const stems = [...moving.keys()].map((k) => k.replace(/\.(tsx?|mjs|js)$/, "")).filter((s) => !dirMap.has(s));
    const esc = (x) => x.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
    const re = stems.length ? new RegExp(`(?<![\\w@.\\-/])(?:\\.{1,2}/)*(${stems.map(esc).join("|")})(?![\\w\\-/]|\\.\\w)`, "g") : null;
    if (re) for (const f of files) {
      if (EXCLUDE.some((r) => r.test(f)) || !TEXT.test(f)) continue;
      const nf = moving.get(f) ?? f;
      const text = writes.get(nf) ?? readFileSync(f, "utf8");
      if (text.includes("\0")) continue;
      for (const m of text.matchAll(re)) residual.push(`${nf}:${text.slice(0, m.index).split("\n").length}: ${m[0]}`);
    }
  }
  console.log(`planned: ${moving.size} moves; ${stats.specifiers} specifiers, ${stats.paths} plain paths, ${stats.globs} globs, ${stats.wrapped} wrapped, ${stats.escaped} regex-escaped paths, ${stats.segments} path segments, ${stats.resorted} JSON lists re-sorted; ${stats.filesChanged} files with changed contents`);
  if (dynamic.length) for (const d of dynamic) console.log(`  warning: template path (not rewritten): ${d}`);
  for (const r of residual) console.log(`  note: extensionless mention left as is: ${r}`);
  for (const n of new Set(planNotes)) console.log(`  warning: ${n}`);
  console.log(`folders moved whole: ${[...dirMap].map(([a, b]) => `${a} → ${b}`).join(", ") || "none"}`);
  if (DRY || VERBOSE) for (const [a, b] of moving) console.log(`  mv ${a} → ${b}`);
  dieOnPlanProblems();
  // Every destination free on disk (an untracked file or a dangling symlink
  // too) and each of its folders absent or a real folder, before the first rename.
  const occupied = new Set();
  for (const b of moving.values()) {
    if (lstatOrNull(b)) occupied.add(`${b} already exists (untracked?)`);
    for (let d = path.posix.dirname(b); d !== "."; d = path.posix.dirname(d)) {
      const st = lstatOrNull(d);
      if (st && !st.isDirectory()) occupied.add(`${d} is not a folder (untracked file or symlink?), ${b} goes below it`);
    }
  }
  for (const p of plannedTreeProblems(files.filter((f) => !moving.has(f)), [...moving.values()])) occupied.add(p);
  if (occupied.size) {
    for (const o of occupied) console.error(`  ERROR: ${o}`);
    die(`${occupied.size} destination problem(s) – nothing moved`);
  }
  if (DRY) process.exit(0);

  const baseline = selfCheck(files, "before the move (baseline)");
  // Apply: renames (= git mv), then the rewritten contents, then stage.
  for (const [a, b] of moving) {
    mkdirSync(path.dirname(b), { recursive: true });
    if (lstatOrNull(b)) die(`refusing to overwrite ${b}`);
    renameSync(a, b);
  }
  // Folders left empty by the renames go too.
  for (const a of moving.keys())
    for (let d = path.dirname(a); d !== "."; d = path.dirname(d)) {
      try { rmdirSync(d); } catch { break; }
    }
  for (const [f, content] of writes) writeFileSync(f, content);
  const stage = [...moving.keys(), ...moving.values(), ...writes.keys()];
  execFileSync("git", ["add", "-A", "--pathspec-from-file=-", "--pathspec-file-nul"], { input: stage.join("\0") });
  const after = tracked();
  // A test that walks a whole root (new URL("../components/", import.meta.url)): the root is left as is
  // (reference.md, "Known limits in upstream's tests"); the fork's copy of the test names its own roots.
  const bad = selfCheck(after, "after the move").filter((b) => !/: (?:\.\.?\/)+(?:lib|components)\/$/.test(b));
  if (bad.length > baseline.length) die("the move left unresolved specifiers");
  console.log("done");
}
