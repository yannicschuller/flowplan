// Module boundaries ratchet (docs/architecture/modules.md): the layer table in
// scripts/modules/layers.json, checked against the import graph of modules/.
// Violations that exist today are listed in scripts/modules/boundaries-baseline.json;
// a new one fails, and so does a listed one that is gone (the list only shrinks).
import { z } from "zod";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { analyze, BASELINE_FILE, mask, scanImports, toBaseline } from "../scripts/modules/boundaries.mjs";

const result = analyze();
const baseline = z.looseObject({ runtime: z.array(z.string()), type: z.array(z.string()), moduleCycles: z.array(z.array(z.string())) }).parse(JSON.parse(readFileSync(BASELINE_FILE, "utf8")));
const current = z.looseObject({ runtime: z.array(z.string()), type: z.array(z.string()), moduleCycles: z.array(z.array(z.string())) }).parse(toBaseline(result));
const RULES = new Map([
  ["upward", "imports a module of a higher layer"],
  ["peer-cycle", "imports a same-layer module that imports it back (a cycle among peers)"],
]);
const PROCEED =
  "Fix it (move the shared code down a layer, or invert the dependency), or, if it is intended, run `node scripts/modules/boundaries.mjs --write-baseline` and justify the new entry in the commit message.";
const STALE = "The baseline is stale: run `node scripts/modules/boundaries.mjs --write-baseline` and commit the shorter list.";

test("lib/ and components/ stay empty (sources live in modules/<module>/)", () => {
  assert.deepEqual(
    result.upstreamFiles.map((f: string) => `${f}: upstream layout: add it to .claude/skills/sync-upstream/modules.json and run move.mjs`),
    [],
  );
});

for (const kind of ["runtime", "type"] as const) {
  const label = kind === "runtime" ? "runtime" : "type-only";
  test(`no ${label} layer violation beyond the baseline`, () => {
    const known = new Set(baseline[kind]);
    const added = result.violations[kind]
      .filter((v: { edge: string }) => !known.has(v.edge))
      .map((v: { edge: string; rule: string; fromModule: string; toModule: string }) => `${v.edge}  [${v.rule}: ${v.fromModule} ${RULES.get(v.rule)} (${v.toModule})]`);
    assert.deepEqual(added, [], `${added.length} new ${label} violation(s):\n  ${added.join("\n  ")}\n${PROCEED}`);
  });
  test(`the ${label} baseline lists only edges that still exist`, () => {
    const now = new Set(current[kind]);
    const gone = baseline[kind].filter((e) => !now.has(e));
    assert.deepEqual(gone, [], `${gone.length} ${label} baseline entr(ies) no longer exist (the import is gone, or a type-only edge became a runtime one):\n  ${gone.join("\n  ")}\n${STALE}`);
  });
}

test("runtime imports between files stay acyclic, including lazy imports within a module", () => {
  assert.deepEqual(result.fileCycles.members, []);
});

test("type-only dependencies do not close file cycles", () => {
  assert.deepEqual(result.allFileCycles, []);
});

test("module-level cycles match the baseline", () => {
  const key = (c: string[]) => c.join(", ");
  const before = new Set(baseline.moduleCycles.map(key));
  const now = new Set(current.moduleCycles.map(key));
  const added = [...now].filter((c) => !before.has(c));
  const gone = [...before].filter((c) => !now.has(c));
  assert.deepEqual(
    { added, gone },
    { added: [], gone: [] },
    `${added.length ? `New or grown cycle(s): ${added.join(" | ")}. ${PROCEED}\n` : ""}${gone.length ? `Cycle(s) changed or broken: ${gone.join(" | ")}. ${STALE}` : ""}`,
  );
});

test("the baseline file is sorted and free of duplicates", () => {
  for (const kind of ["runtime", "type"] as const) {
    const list = baseline[kind];
    assert.deepEqual(list, [...new Set(list)].sort(), `${kind} entries must be unique and sorted (regenerate the baseline)`);
  }
});

test("scanner: comments and strings are no imports; type-only edges are told apart", () => {
  const src = [
    `// import { a } from "./commented";`,
    `/* export * from "./block-comment"; */`,
    `const s = 'import x from "./in-string"';`,
    `const re = /from "\\.\\/in-regex"/;`,
    `import type { T } from "./type-only";`,
    `import { type A, type B } from "./all-type-specifiers";`,
    `import { type C, d } from "./mixed";`,
    `import Def, * as ns from "./default-and-namespace";`,
    `import "./side-effect.css";`,
    `export type { U } from "./export-type";`,
    `export * from "./export-star";`,
    `export { v } from "./export-named";`,
    `let t: typeof import("./typeof-import");`,
    `let u: import("./import-type-position").Name;`,
    "const lazy = () => import(`./lazy`).then((m) => m.default);",
    'const deferred = import("./deferred")\n            .then((m) => m.start());',
    "const computed = import(`./${name}`);",
    `const r = require("./required");`,
    `const w = new Worker(new URL("./job-worker.ts", import.meta.url));`,
    "const tpl = `${x} import y from './in-template'`;",
  ].join("\n");
  assert.equal(mask(src).length, src.length);
  const found = scanImports(src).map((x: { spec: string | null; kind: string }) => `${x.kind} ${x.spec}`).sort();
  assert.deepEqual(found, [
    "runtime ./default-and-namespace",
    "runtime ./deferred",
    "runtime ./export-named",
    "runtime ./export-star",
    "runtime ./job-worker.ts",
    "runtime ./lazy",
    "runtime ./mixed",
    "runtime ./required",
    "runtime ./side-effect.css",
    "runtime null",
    "type ./all-type-specifiers",
    "type ./export-type",
    "type ./import-type-position",
    "type ./type-only",
    "type ./typeof-import",
  ]);
});
