import { z } from "zod";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { resolveSpec, scanImports } from "../scripts/modules/boundaries.mjs";
import { loadCatalog, loadedCatalog } from "../modules/templates/template-catalog-client";

test("only the catalog client and the date resolver load with the workspace shell", () => {
  const files = new Set(readdirSync("modules", { recursive: true }).map((name) => `modules/${String(name)}`));
  const shell = "modules/app-shell/ui/workspace-app.tsx";
  const client = "modules/templates/template-catalog-client.ts";
  const eager = new Set([shell]);
  const lazy: string[] = [];
  const modulePath = z.string();
  // Follow static imports and re-exports, including the offline database builder.
  for (const file of eager) {
    if (!/\.[jt]sx?$/.test(file)) continue;
    for (const { kind, spec, via } of scanImports(readFileSync(file, "utf8"))) {
      if (kind !== "runtime" || !spec) continue;
      const target = modulePath.safeParse(resolveSpec(files, file, spec)).data;
      if (target === undefined) continue;
      if (via === "import()") {
        if (/\/(template-catalogs|saved-templates)\.tsx?$/.test(target)) lazy.push(`${file} -> ${target}`);
      } else if (via !== "new URL") eager.add(target);
    }
  }
  assert.deepEqual([...eager].filter((name) => /\/(template-catalog[^/]*|saved-templates|catalog-dates)\.tsx?$/.test(name)).sort(), [
    "modules/shared/catalog-dates.ts",
    client,
  ]);
  assert.deepEqual(lazy.sort(), [
    "modules/app-shell/ui/lazy-views.tsx -> modules/templates/ui/saved-templates.tsx",
    `${client} -> modules/templates/template-catalogs.ts`,
  ]);
});

test("the gallery and offline creation share the pending and loaded catalog for each language", async () => {
  assert.equal(loadedCatalog("en"), undefined);
  const pending = loadCatalog("en");
  assert.equal(loadCatalog("en"), pending);
  const catalog = await pending;
  assert.equal(loadedCatalog("en"), catalog);
  assert.equal(await loadCatalog("en"), catalog);
  assert.equal(loadedCatalog("de"), undefined);
  const german = await loadCatalog("de");
  assert.notEqual(german.project.name, catalog.project.name);
  assert.equal(loadedCatalog("en"), catalog);
});
