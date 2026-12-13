import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { scanImports } from "../scripts/modules/boundaries.mjs";

test("the workspace defers saved templates but keeps built-in templates available offline", () => {
  const shell = readFileSync("modules/app-shell/ui/workspace-app.tsx", "utf8");
  const imports = scanImports(shell).filter((entry) => entry.kind === "runtime");
  const loads = (spec: string) => imports.filter((entry) => entry.spec === spec).map((entry) => entry.via);
  assert.deepEqual(loads("@/modules/templates/ui/saved-templates"), ["import()"]);
  assert.deepEqual(loads("@/modules/templates/template-catalogs"), ["import"]);
});
