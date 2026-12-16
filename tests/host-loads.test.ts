// Who loads the host screens (docs/architecture/modules.md, "Hosts and
// slots"): the editor and the database view show the UI of most features and
// sit in a layer of their own, screens, above the features
// (scripts/modules/layers.json). So no file of the feature layer or below
// loads a file of the screens layer at run time – not with import(),
// next/dynamic or React.lazy, and not statically. Those files call
// loadHost("editor" | "databaseView") of modules/ui/host-slots.ts;
// modules/app-shell/ui/host-registration.ts registers the loaders, and the
// shell's own files may load the hosts themselves. Every file under modules/
// is scanned, the hosts included. A type import is not a load and is not
// checked here (the boundary check counts it). A computed import() names no
// file, so neither this test nor the boundary check would see what it loads:
// in the feature layer or below it fails unless listed below with a reason.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { ROOT, loadLayers, mask, moduleOf, resolveSpec, scanImports } from "../scripts/modules/boundaries.mjs";
import { z } from "zod";

const HOSTS = {
  "modules/screens/ui/editor.tsx": "editor",
  "modules/screens/ui/database-view.tsx": "databaseView",
};
const isHost = (file: string): file is keyof typeof HOSTS => Object.hasOwn(HOSTS, file);
const REGISTRATION = "modules/app-shell/ui/host-registration.ts";
const CODE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
// import() with a computed argument in the feature layer or below: file → why it may.
const COMPUTED_IMPORTS = {
  "modules/files/pdf-text.ts": "the PDF worker core, plain JavaScript next to the sources that next.config.ts copies into the standalone build (turbopackIgnore); not a module of the app",
  "modules/viewers/ui/viewer2d/parse-worker.ts": "the LibreDWG reader from a URL inside the parse worker (webpackIgnore, turbopackIgnore); not a module of the app",
};

// The arguments of every import(…) in `src` that are not one plain specifier.
// The argument list, up to the matching ")", is read on the masked source
// (string contents and comments blanked, quotes kept). Only the first
// argument, up to a comma outside brackets, says what loads: accepted is
// exactly one string literal, or a template literal without ${…}, with
// whitespace and comments around it; the options after it (import
// attributes, a variable) are not judged. Anything else as the first
// argument – a concatenation, a template with a substitution, a variable, a
// call – is computed: no check can see what it loads.
const PLAIN_ARGUMENT = /^\s*(["'`])[^"'`$]*\1\s*$/;
// The first argument of an argument list (masked source): up to the first
// comma outside (), [] and {}.
function firstArgument(args: string): string {
  let depth = 0;
  for (let i = 0; i < args.length; i++) {
    const c = args[i];
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") depth--;
    else if (c === "," && depth === 0) return args.slice(0, i);
  }
  return args;
}
function computedImports(src: string): string[] {
  const masked = z.string().parse(mask(src));
  const found: string[] = [];
  for (const m of masked.matchAll(/\bimport\s*\(/g)) {
    const start = m.index + m[0].length;
    let depth = 1;
    let end = start;
    while (end < masked.length && depth > 0) {
      if (masked[end] === "(") depth++;
      else if (masked[end] === ")") depth--;
      end++;
    }
    const close = depth === 0 ? end - 1 : masked.length;
    if (!PLAIN_ARGUMENT.test(firstArgument(masked.slice(start, close)))) found.push(src.slice(start, close).trim());
  }
  return found;
}

function walk(rel: string, out: string[] = []): string[] {
  for (const e of readdirSync(path.join(ROOT, rel), { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name.startsWith(".")) continue;
    const p = `${rel}/${e.name}`;
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}
const files = walk("modules").sort();
const set = new Set(files);
const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");
const layers = loadLayers();
const rank = (file: string) => layers.rankOf(moduleOf(file));
const FEATURE = layers.names.indexOf("feature");
const SCREENS = layers.names.indexOf("screens");

// file → [{ target, via }] for every runtime edge into the screens layer
let loads: Map<string, { target: string; via: string }[]> | undefined;
function screenLoads() {
  if (loads) return loads;
  const out = new Map<string, { target: string; via: string }[]>();
  for (const file of files) {
    if (!CODE.test(file)) continue;
    for (const { spec, kind, via } of z.array(z.looseObject({ spec: z.string().nullable(), kind: z.string(), via: z.string() })).parse(scanImports(read(file)))) {
      if (spec === null || kind !== "runtime") continue;
      const target = resolveSpec(set, file, spec);
      if (z.string().startsWith("modules/").safeParse(target).success && target !== file && rank(target) === SCREENS && (moduleOf(target) !== moduleOf(file) || isHost(target)))
        out.set(file, [...(out.get(file) ?? []), { target, via }]);
    }
  }
  return (loads = out);
}

test("hosts: the two hosts sit in the screens layer, directly above the features", () => {
  assert.equal(SCREENS, FEATURE + 1, `layers.json: screens directly above feature (${layers.names.join(" < ")})`);
  for (const host of Object.keys(HOSTS)) {
    assert.ok(set.has(host), `${host} exists`);
    assert.equal(rank(host), SCREENS, `${host} is in the screens layer`);
  }
});

test("hosts: no file of the feature layer or below loads a file of the screens layer; it asks loadHost() instead", () => {
  const wrong: string[] = [];
  for (const [file, list] of screenLoads()) {
    if (rank(file) > FEATURE) continue;
    for (const { target, via } of list)
      wrong.push(
        isHost(target)
          ? `${file} loads ${target} (${via}): write loadHost("${HOSTS[target]}") from "@/modules/ui/host-slots" in place of the import() and keep the dynamic()/lazy()/loadView() around it as it is (the loader is registered in ${REGISTRATION}; .claude/skills/sync-upstream/reference.md, "Hosts and slots")`
          : `${file} loads ${target} (${via}), a file of the screens layer above the features: a type or small pure declaration it needs goes into a lower module (redirects.json), a screen into ${REGISTRATION} as a host (docs/architecture/modules.md, "Hosts and slots")`,
      );
  }
  assert.deepEqual(wrong, []);
});

test("hosts: only the registration file and the shell's frame load the hosts", () => {
  // Other files of the screens layer (the database view's tools, the time
  // report) are parts of a host; settings and the shell may show them.
  const hostLoaders = [...screenLoads()].filter(([, list]) => list.some((l) => isHost(l.target))).map(([file]) => file);
  assert.deepEqual(hostLoaders.sort(), [
    REGISTRATION,
    "modules/app-shell/ui/lazy-views.tsx",
    "modules/app-shell/ui/split-pane.tsx",
  ]);
});

test("hosts: the registration file loads each host lazily, never with a static import", () => {
  const list = screenLoads().get(REGISTRATION) ?? [];
  assert.deepEqual(list.map((l) => `${l.target} ${l.via}`).sort(), Object.keys(HOSTS).map((h) => `${h} import()`).sort());
  const src = read(REGISTRATION);
  for (const [host, name] of Object.entries(HOSTS)) {
    const spec = `@/${host.replace(/\.tsx$/, "")}`;
    assert.match(src, new RegExp(`\\b${name}: \\(\\) => import\\("${spec.replace(/[/.]/g, "\\$&")}"\\)`), `${name}: () => import("${spec}")`);
  }
});

test("hosts: modules/app-shell/ui/workspace-app.tsx imports the registration statically", () => {
  const imports = z.array(z.looseObject({ spec: z.string().nullable(), kind: z.string(), via: z.string() })).parse(scanImports(read("modules/app-shell/ui/workspace-app.tsx"))).filter(
    (i) => i.spec !== null && resolveSpec(set, "modules/app-shell/ui/workspace-app.tsx", i.spec) === REGISTRATION,
  );
  assert.deepEqual(
    imports.map((i) => `${i.kind} ${i.via}`),
    ["runtime import"],
  );
});

test("hosts: computedImports judges the first argument of import()", () => {
  const cases: [string, string[]][] = [
    ['import("./table-read")', []],
    ['import( "./table-read")', []],
    ['import(\n  /* the reader */ "./table-read"\n)', []],
    ["import(`./table-read`)", []],
    ['import("./data.json", { with: { type: "json" } })', []],
    ['import("./data.json", opts)', []],
    ['import("./a" + x, opts)', ['"./a" + x, opts']],
    ['typeof import("@/modules/shared/types")', []],
    ['import("@/modules/screens/ui/" + "editor")', ['"@/modules/screens/ui/" + "editor"']],
    ["import(`./views/${name}`)", ["`./views/${name}`"]],
    ["import(path)", ["path"]],
    ["import(pick(kind))", ["pick(kind)"]],
    ["import(`./table-read\n`)", []],
    ["// import(path)\nconst s = 'import(path)';", []],
  ];
  for (const [src, expected] of cases) assert.deepEqual(computedImports(src), expected, src);
});

test("hosts: no file of the feature layer or below has a computed import() that is not listed", () => {
  const found: string[] = [];
  for (const file of files) {
    if (!CODE.test(file) || rank(file) > FEATURE) continue;
    if (computedImports(read(file)).length) found.push(file);
  }
  const unlisted = found.filter((f) => !Object.hasOwn(COMPUTED_IMPORTS, f)).map(
    (f) => `${f}: an import() with a computed argument loads a file no check can see; write the specifier as a string literal (a host: loadHost(), "Hosts and slots"), or list the file in COMPUTED_IMPORTS of tests/host-loads.test.ts with the reason`,
  );
  assert.deepEqual(unlisted, []);
  assert.deepEqual(Object.keys(COMPUTED_IMPORTS).filter((f) => !found.includes(f)), [], "COMPUTED_IMPORTS lists a file without a computed import(): remove it");
});
