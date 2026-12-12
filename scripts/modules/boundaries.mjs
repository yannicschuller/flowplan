#!/usr/bin/env node
// Module boundaries: the import graph of modules/** (app/**, proxy.ts and
// instrumentation.ts import, nothing imports them) checked against the layer
// table in layers.json.
//
//   node scripts/modules/boundaries.mjs                   compact summary
//   node scripts/modules/boundaries.mjs --json            the full result
//   node scripts/modules/boundaries.mjs --write-baseline  rewrite boundaries-baseline.json
//
// Edges: static imports, `export … from`, dynamic import() and require() with
// a './', '../' or '@/' string literal. Type-only edges (`import type`,
// `export type … from`, an import whose every specifier is `type`-prefixed,
// `typeof import("…")` and `import("…").Name` in type positions) are kept
// apart from runtime edges.
//
// Rules (an edge between two different modules):
//   upward      the importer's layer is lower than the imported module's layer
//   peer-cycle  same layer, and the imported module reaches the importer back
//               (both in one strongly connected component of the module graph)
// Any file under lib/ or components/ is a violation of its own: those folders
// hold the upstream layout and must stay empty.
//
// The baseline (boundaries-baseline.json) lists the violating edges that are
// accepted for now; tests/module-boundaries.test.ts fails on any edge not in
// it and on baseline entries that no longer exist, so it only shrinks.
// Also followed: new URL("./file", import.meta.url) (worker entry points).
// Not seen: specifiers built at run time (template strings with ${…},
// variables, new Worker(script)), bare package names (only './', '../' and
// '@/' resolve), CSS @import inside .css files.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, "..", "..");
export const BASELINE_FILE = path.join(HERE, "boundaries-baseline.json");
export const LAYERS_FILE = path.join(HERE, "layers.json");

const CODE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const IMPORTER_ROOTS = ["modules", "app", "src", "lib", "components"];
const IMPORTER_FILES = ["proxy.ts", "instrumentation.ts"];
const UPSTREAM = /^(lib|components)\//;

// ---------------------------------------------------------------- files
function walk(rel, out) {
  let entries;
  try {
    entries = readdirSync(path.join(ROOT, rel), { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (e.name === "node_modules" || e.name.startsWith(".")) continue;
    const p = `${rel}/${e.name}`;
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

function listFiles() {
  const all = [];
  for (const r of IMPORTER_ROOTS) walk(r, all);
  for (const f of IMPORTER_FILES) {
    try {
      readFileSync(path.join(ROOT, f));
      all.push(f);
    } catch {}
  }
  return all.sort();
}

// The module a path belongs to: modules/<m>/… → m; app/, proxy.ts, instrumentation.ts → "app".
export function moduleOf(file) {
  if (file.startsWith("modules/")) return file.split("/")[1];
  if (file.startsWith("app/") || file.startsWith("src/") || IMPORTER_FILES.includes(file)) return "app";
  if (UPSTREAM.test(file)) return "upstream";
  return null;
}

// ---------------------------------------------------------------- scanning
// Blanks comments and the contents of string, template and regex literals
// (same length, so offsets stay valid); ${…} inside templates stays code.
// Strings and regexes end at a line break at the latest, which limits the
// damage of a stray quote in JSX text to one line.
const REGEX_BEFORE = new Set([..."(,=:[!&|?{};+-*%<>~^"]);
const REGEX_KEYWORDS = /\b(return|typeof|case|do|else|in|of|void|yield|await|delete|throw|new)$/;
export function mask(src) {
  const out = src.split("");
  const n = src.length;
  const braces = []; // brace depth of each open ${ … }
  let depth = 0;
  let last = ""; // last significant code character
  let i = 0;
  const blank = (a, b) => {
    for (let k = a; k < b; k++) if (out[k] !== "\n") out[k] = " ";
  };
  const template = () => {
    // at the character after ` or after the } closing a ${…}
    const start = i;
    while (i < n) {
      const c = src[i];
      if (c === "\\") i += 2;
      else if (c === "`") {
        blank(start, i);
        i++;
        last = "`";
        return;
      } else if (c === "$" && src[i + 1] === "{") {
        blank(start, i);
        i += 2;
        braces.push(depth);
        depth = 0;
        last = "{";
        return;
      } else i++;
    }
    blank(start, n);
  };
  while (i < n) {
    const c = src[i];
    if (c === "/" && src[i + 1] === "/") {
      const e = src.indexOf("\n", i);
      const end = e < 0 ? n : e;
      blank(i, end);
      i = end;
    } else if (c === "/" && src[i + 1] === "*") {
      const e = src.indexOf("*/", i + 2);
      const end = e < 0 ? n : e + 2;
      blank(i, end);
      i = end;
    } else if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < n && src[j] !== c && src[j] !== "\n") j += src[j] === "\\" ? 2 : 1;
      blank(i + 1, Math.min(j, n));
      i = j + 1;
      last = c;
    } else if (c === "`") {
      i++;
      template();
    } else if (c === "/" && (last === "" || REGEX_BEFORE.has(last) || REGEX_KEYWORDS.test(src.slice(Math.max(0, i - 8), i).trimEnd()))) {
      let j = i + 1;
      let cls = false;
      while (j < n && src[j] !== "\n") {
        if (src[j] === "\\") j += 2;
        else {
          if (src[j] === "[") cls = true;
          else if (src[j] === "]") cls = false;
          else if (src[j] === "/" && !cls) break;
          j++;
        }
      }
      blank(i + 1, Math.min(j, n));
      i = j + 1;
      last = "/";
    } else {
      if (c === "{") depth++;
      else if (c === "}") {
        if (depth === 0 && braces.length) {
          depth = braces.pop();
          i++;
          template();
          continue;
        }
        depth--;
      }
      if (!/\s/.test(c)) last = c;
      i++;
    }
  }
  return out.join("");
}

// Clause of a static import/export: names, braces, commas, `as`, `type`, `*`.
const STATIC = /\b(import|export)(\s+type\b)?(\s*[\w$*\s,{}]*?)\s*\bfrom\s*(["'])/g;
const BARE_IMPORT = /\bimport\s*(["'])/g;
const DYNAMIC = /\bimport\s*\(\s*(["'`])/g;
const REQUIRE = /\brequire\s*\(\s*(["'`])/g;
const WORKER_URL = /\bnew\s+URL\s*\(\s*(["'])(?=[^"'\n]*[^/"'\n]["']\s*,\s*import\.meta\.url)/g;

const allTypeSpecifiers = (clause) => {
  const m = clause.match(/^\s*\{([\s\S]*)\}\s*$/);
  if (!m) return false;
  const parts = m[1].split(",").map((s) => s.trim()).filter(Boolean);
  return parts.length > 0 && parts.every((p) => /^type\s+[\w$]/.test(p));
};

// → [{ spec, kind: "runtime"|"type", via }], `spec` null when not a plain literal.
export function scanImports(src) {
  const masked = mask(src);
  const found = [];
  const literal = (quoteAt) => {
    const q = src[quoteAt];
    const end = src.indexOf(q, quoteAt + 1);
    if (end < 0) return null;
    const s = src.slice(quoteAt + 1, end);
    if (q === "`" && s.includes("${")) return null;
    return s;
  };
  for (const m of masked.matchAll(STATIC)) {
    const quoteAt = m.index + m[0].length - 1;
    const clause = m[3] ?? "";
    // `import x from` needs a clause; `export … from` needs `*` or braces.
    if (m[1] === "export" && !/[*{]/.test(clause)) continue;
    if (m[1] === "import" && !clause.trim()) continue;
    const type = Boolean(m[2]) || allTypeSpecifiers(clause);
    found.push({ spec: literal(quoteAt), kind: type ? "type" : "runtime", via: m[1] });
  }
  for (const m of masked.matchAll(BARE_IMPORT)) found.push({ spec: literal(m.index + m[0].length - 1), kind: "runtime", via: "import" });
  for (const m of masked.matchAll(DYNAMIC)) {
    const quoteAt = m.index + m[0].length - 1;
    const before = masked.slice(Math.max(0, m.index - 12), m.index);
    const close = masked.indexOf(")", quoteAt + 1);
    const after = close < 0 ? "" : masked.slice(close + 1);
    // typeof import("x") and import("x").Name are types; import("x").then is not.
    const type = /\btypeof\s*$/.test(before) || (/^\s*\.\s*[\w$]/.test(after) && !/^\s*\.\s*(then|catch|finally)\b/.test(after));
    found.push({ spec: literal(quoteAt), kind: type ? "type" : "runtime", via: "import()" });
  }
  // new Worker(new URL("./worker.ts", import.meta.url)): the worker file runs; a folder URL is no edge.
  for (const m of masked.matchAll(WORKER_URL)) found.push({ spec: literal(m.index + m[0].length - 1), kind: "runtime", via: "new URL" });
  for (const m of masked.matchAll(REQUIRE)) found.push({ spec: literal(m.index + m[0].length - 1), kind: "runtime", via: "require" });
  return found;
}

// ---------------------------------------------------------------- resolution (as in move.mjs)
const EXTS = [".ts", ".tsx", ".d.ts", ".js", ".jsx", ".mjs", ".cjs", ".json", ".css"];
const INDEX = ["/index.ts", "/index.tsx", "/index.js", "/index.mjs"];
export function resolveSpec(set, from, spec) {
  const q = spec.search(/[?#]/);
  const bare = q >= 0 ? spec.slice(0, q) : spec;
  let base;
  if (bare.startsWith("@/")) base = bare.slice(2);
  else if (bare === "." || bare === ".." || bare.startsWith("./") || bare.startsWith("../")) base = path.posix.join(path.posix.dirname(from), bare);
  else return { external: true };
  if (base.startsWith("..")) return null;
  // Outside the scanned roots (locales/, scripts/, package.json): not a module edge.
  if (!/^(modules|app|lib|components)(\/|$)/.test(base) && !IMPORTER_FILES.includes(base)) return { external: true };
  const clean = base.replace(/\/$/, "").replace(/^\.$/, "");
  if (set.has(clean)) return clean;
  for (const e of EXTS) if (set.has(clean + e)) return clean + e;
  const js = clean.match(/\.(m?)js$/);
  if (js) for (const e of js[1] ? [".mts"] : [".ts", ".tsx"]) {
    const c = clean.slice(0, -js[0].length) + e;
    if (set.has(c)) return c;
  }
  for (const i of INDEX) if (set.has(clean + i)) return clean + i;
  return null;
}

// ---------------------------------------------------------------- graphs
// Strongly connected components (iterative Tarjan); only those with > 1 node.
export function sccs(nodes, edgesOf) {
  let index = 0;
  const idx = new Map();
  const low = new Map();
  const onStack = new Set();
  const stack = [];
  const out = [];
  for (const start of nodes) {
    if (idx.has(start)) continue;
    const work = [[start, edgesOf(start)[Symbol.iterator]()]];
    idx.set(start, index);
    low.set(start, index++);
    stack.push(start);
    onStack.add(start);
    while (work.length) {
      const [v, it] = work[work.length - 1];
      const nx = it.next();
      if (!nx.done) {
        const w = nx.value;
        if (!idx.has(w)) {
          idx.set(w, index);
          low.set(w, index++);
          stack.push(w);
          onStack.add(w);
          work.push([w, edgesOf(w)[Symbol.iterator]()]);
        } else if (onStack.has(w)) low.set(v, Math.min(low.get(v), idx.get(w)));
        continue;
      }
      work.pop();
      if (work.length) {
        const u = work[work.length - 1][0];
        low.set(u, Math.min(low.get(u), low.get(v)));
      }
      if (low.get(v) === idx.get(v)) {
        const comp = [];
        let w;
        do {
          w = stack.pop();
          onStack.delete(w);
          comp.push(w);
        } while (w !== v);
        if (comp.length > 1) out.push(comp.sort());
      }
    }
  }
  return out.sort((a, b) => b.length - a.length || (a[0] < b[0] ? -1 : 1));
}

// ---------------------------------------------------------------- layers
export function loadLayers(file = LAYERS_FILE) {
  const data = JSON.parse(readFileSync(file, "utf8"));
  const rank = new Map();
  data.layers.forEach((layer, i) => {
    for (const m of Object.keys(layer.modules ?? {})) {
      if (rank.has(m)) throw new Error(`layers.json: ${m} is in two layers`);
      rank.set(m, i);
    }
  });
  const fallback = data.layers.findIndex((l) => l.default);
  if (fallback < 0) throw new Error("layers.json: no layer has \"default\": true");
  const names = data.layers.map((l) => l.name);
  return { names, rankOf: (m) => (rank.has(m) ? rank.get(m) : fallback), listed: rank, fallback };
}

// ---------------------------------------------------------------- analysis
export function analyze({ layersFile = LAYERS_FILE } = {}) {
  const layers = loadLayers(layersFile);
  const files = listFiles();
  const set = new Set(files);
  const upstreamFiles = files.filter((f) => UPSTREAM.test(f) && CODE.test(f));
  const modules = [...new Set(files.filter((f) => f.startsWith("modules/")).map(moduleOf))].sort();
  for (const m of layers.listed.keys()) if (m !== "app" && !modules.includes(m)) throw new Error(`layers.json names "${m}", which is not a folder under modules/`);

  const edges = { runtime: new Map(), type: new Map() }; // file → Set(file)
  const unresolved = [];
  const dynamicSpecs = [];
  for (const f of files) {
    if (!CODE.test(f)) continue;
    const src = readFileSync(path.join(ROOT, f), "utf8");
    for (const { spec, kind, via } of scanImports(src)) {
      if (spec === null) {
        dynamicSpecs.push(`${f} (${via})`);
        continue;
      }
      const target = resolveSpec(set, f, spec);
      if (target && target.external) continue;
      if (!target) {
        unresolved.push(`${f}: ${spec}`);
        continue;
      }
      if (target === f) continue;
      const map = edges[kind];
      if (!map.has(f)) map.set(f, new Set());
      map.get(f).add(target);
    }
  }
  // A runtime edge makes the same type edge redundant.
  for (const [f, ts] of edges.type) {
    const rt = edges.runtime.get(f);
    if (rt) for (const t of [...ts]) if (rt.has(t)) ts.delete(t);
  }

  // Module graphs.
  const modGraph = (kinds) => {
    const g = new Map();
    for (const kind of kinds)
      for (const [f, ts] of edges[kind]) {
        const a = moduleOf(f);
        for (const t of ts) {
          const b = moduleOf(t);
          if (!a || !b || a === b) continue;
          if (!g.has(a)) g.set(a, new Set());
          g.get(a).add(b);
        }
      }
    return g;
  };
  const runtimeMods = modGraph(["runtime"]);
  const allMods = modGraph(["runtime", "type"]);
  const nodesOf = (g) => [...new Set([...g.keys(), ...[...g.values()].flatMap((s) => [...s])])].sort();
  const moduleCycles = sccs(nodesOf(runtimeMods), (m) => [...(runtimeMods.get(m) ?? [])].sort());
  const rankOf = (m) => (m === "app" ? layers.names.length : m === "upstream" ? -1 : layers.rankOf(m));
  // Peer cycles: SCCs of the graph of same-layer edges only. A cycle through
  // two layers always contains an upward edge, which is blamed already.
  const peerComps = (g) => sccs(nodesOf(g), (m) => [...(g.get(m) ?? [])].filter((x) => rankOf(x) === rankOf(m)).sort());
  const compIndex = (comps) => {
    const comp = new Map();
    comps.forEach((c, i) => c.forEach((x) => comp.set(x, i)));
    return comp;
  };
  const peerCycles = peerComps(runtimeMods);
  const sccRuntime = compIndex(peerCycles);
  const sccAll = compIndex(peerComps(allMods));
  const ruleOf = (a, b, kind) => {
    if (a === b) return null;
    const ra = rankOf(a);
    const rb = rankOf(b);
    if (ra < 0 || rb < 0) return null; // lib/, components/: reported on their own
    if (rb > ra) return "upward";
    if (rb === ra) {
      const comp = kind === "runtime" ? sccRuntime : sccAll;
      if (comp.has(a) && comp.get(a) === comp.get(b)) return "peer-cycle";
    }
    return null;
  };
  const violations = { runtime: [], type: [] };
  for (const kind of ["runtime", "type"])
    for (const [f, ts] of edges[kind])
      for (const t of ts) {
        const a = moduleOf(f);
        const b = moduleOf(t);
        if (!a || !b) continue;
        const rule = ruleOf(a, b, kind);
        if (rule) violations[kind].push({ edge: `${f} -> ${t}`, from: f, to: t, fromModule: a, toModule: b, rule });
      }
  for (const kind of ["runtime", "type"]) violations[kind].sort((x, y) => (x.edge < y.edge ? -1 : 1));

  // File-level runtime cycles.
  const fileCycles = sccs([...edges.runtime.keys()].sort(), (f) => [...(edges.runtime.get(f) ?? [])].sort());

  // Keep runtime cycles visible separately from cycles closed by type imports.
  const allFileCycles = sccs([...new Set([...edges.runtime.keys(), ...edges.type.keys()])].sort(), (f) =>
    [...(edges.runtime.get(f) ?? []), ...(edges.type.get(f) ?? [])].sort(),
  );

  // Per module.
  const perModule = {};
  for (const m of [...modules, "app"]) perModule[m] = { layer: m === "app" ? "app" : layers.names[layers.rankOf(m)], files: 0, runtimeOut: {}, runtimeIn: {}, typeOut: 0 };
  for (const f of files) if (CODE.test(f) && perModule[moduleOf(f)]) perModule[moduleOf(f)].files++;
  for (const [f, ts] of edges.runtime)
    for (const t of ts) {
      const a = moduleOf(f);
      const b = moduleOf(t);
      if (!a || !b || a === b || !perModule[a] || !perModule[b]) continue;
      perModule[a].runtimeOut[b] = (perModule[a].runtimeOut[b] ?? 0) + 1;
      perModule[b].runtimeIn[a] = (perModule[b].runtimeIn[a] ?? 0) + 1;
    }
  for (const [f, ts] of edges.type)
    for (const t of ts) if (perModule[moduleOf(f)] && moduleOf(t) !== moduleOf(f)) perModule[moduleOf(f)].typeOut++;

  // Files that take part in the most violations.
  const blame = new Map();
  for (const kind of ["runtime", "type"])
    for (const v of violations[kind])
      for (const [f, role] of [[v.from, "importer"], [v.to, "imported"]]) {
        const b = blame.get(f) ?? { file: f, total: 0, runtime: 0, type: 0, asImporter: 0, asImported: 0 };
        b.total++;
        b[kind]++;
        b[role === "importer" ? "asImporter" : "asImported"]++;
        blame.set(f, b);
      }
  const hotspots = [...blame.values()].sort((a, b) => b.total - a.total || (a.file < b.file ? -1 : 1));

  return {
    layers: layers.names,
    files: files.filter((f) => CODE.test(f)).length,
    upstreamFiles,
    edges: {
      runtime: [...edges.runtime.values()].reduce((s, x) => s + x.size, 0),
      type: [...edges.type.values()].reduce((s, x) => s + x.size, 0),
    },
    violations,
    moduleCycles,
    peerCycles,
    allFileCycles,
    fileCycles: { count: fileCycles.length, largest: fileCycles[0]?.length ?? 0, sizes: fileCycles.map((c) => c.length), members: fileCycles },
    perModule,
    hotspots,
    unresolved,
    dynamicSpecs,
  };
}

export function toBaseline(result) {
  return {
    runtime: result.violations.runtime.map((v) => v.edge),
    type: result.violations.type.map((v) => v.edge),
    moduleCycles: result.moduleCycles,
  };
}

export const serializeBaseline = (b) => `${JSON.stringify(b, null, 2)}\n`;

// ---------------------------------------------------------------- CLI
function summary(r) {
  const lines = [];
  const byRule = (vs) => Object.entries(vs.reduce((a, v) => ({ ...a, [v.rule]: (a[v.rule] ?? 0) + 1 }), {})).map(([k, n]) => `${n} ${k}`).join(", ") || "none";
  lines.push(`module boundaries: ${r.files} files, ${r.edges.runtime} runtime + ${r.edges.type} type-only file edges`);
  lines.push(`layers (low → high): ${r.layers.join(" < ")} < app`);
  lines.push(`violations: runtime ${r.violations.runtime.length} (${byRule(r.violations.runtime)}); type-only ${r.violations.type.length} (${byRule(r.violations.type)})`);
  lines.push(`module cycles (runtime): ${r.moduleCycles.length}${r.moduleCycles.map((c) => `\n  [${c.length}] ${c.join(", ")}`).join("")}`);
  lines.push(`peer cycles (runtime, same layer): ${r.peerCycles.length}${r.peerCycles.map((c) => `\n  [${c.length}] ${c.join(", ")}`).join("")}`);
  lines.push(`file cycles (including types): ${r.allFileCycles.length}`);
  lines.push(`file cycles (runtime): ${r.fileCycles.count}, largest ${r.fileCycles.largest} files`);
  if (r.upstreamFiles.length) lines.push(`files in the upstream layout (lib/, components/): ${r.upstreamFiles.length} – add them to .claude/skills/sync-upstream/modules.json and run move.mjs`);
  lines.push("per module: files, runtime edges out → modules, in ← modules");
  const width = Math.max(...Object.keys(r.perModule).map((m) => m.length));
  for (const [m, p] of Object.entries(r.perModule)) {
    const out = Object.values(p.runtimeOut).reduce((s, x) => s + x, 0);
    const inn = Object.values(p.runtimeIn).reduce((s, x) => s + x, 0);
    lines.push(`  ${m.padEnd(width)}  ${p.layer.padEnd(14)} ${String(p.files).padStart(4)} files  out ${String(out).padStart(4)} → ${String(Object.keys(p.runtimeOut).length).padStart(2)}  in ${String(inn).padStart(4)} ← ${String(Object.keys(p.runtimeIn).length).padStart(2)}`);
  }
  lines.push("most violations (file: total = runtime + type; as importer / imported):");
  for (const h of r.hotspots.slice(0, 10)) lines.push(`  ${h.file}: ${h.total} = ${h.runtime} + ${h.type}; ${h.asImporter} / ${h.asImported}`);
  if (r.unresolved.length) lines.push(`unresolved specifiers: ${r.unresolved.length} (--json lists them)`);
  if (r.dynamicSpecs.length) lines.push(`computed specifiers (not followed): ${r.dynamicSpecs.length} (--json lists them)`);
  return lines.join("\n");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const r = analyze();
  if (args.includes("--write-baseline")) {
    writeFileSync(BASELINE_FILE, serializeBaseline(toBaseline(r)));
    console.log(`wrote ${path.relative(ROOT, BASELINE_FILE)}: ${r.violations.runtime.length} runtime, ${r.violations.type.length} type-only edges, ${r.moduleCycles.length} module cycles`);
  } else if (args.includes("--json")) console.log(JSON.stringify(r, null, 2));
  else console.log(summary(r));
}
