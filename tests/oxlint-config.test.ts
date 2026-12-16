import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { matchesGlob } from "node:path";
import { test } from "node:test";
import tailwind from "oxlint-tailwindcss";
import antiSlop from "../tools/oxlint/anti-slop/index.ts";
import { TAILWIND_CSS } from "../scripts/modules/tailwind-converted.mjs";

for (const mode of ["default", "strict"]) {
  test(`${mode} Oxlint enables every anti-slop and Tailwind rule across source and tests`, () => {
    const args = mode === "strict" ? ["--config", "oxlint.strict.mjs"] : [];
    const config = JSON.parse(execFileSync(process.execPath, ["node_modules/oxlint/bin/oxlint", "--print-config", ...args], { encoding: "utf8" }));
    assert.ok(config.jsPlugins.some((plugin: { name?: string }) => plugin.name === "tailwindcss"));
    assert.ok(config.jsPlugins.some((plugin: { name?: string }) => plugin.name === "anti-slop"));
    for (const [prefix, names] of Object.entries({ "anti-slop": Object.keys(antiSlop.rules), tailwindcss: Object.keys(tailwind.rules) })) {
      for (const name of names) {
        const id = `${prefix}/${name}`;
        const level = [config.rules[id]].flat()[0];
        assert.ok(level === "warn" || level === "deny", id);
        for (const override of config.overrides) {
          const allowed = id === "anti-slop/no-shape-in-symbol-names" || id === "anti-slop/no-runtime-typeof" ? ["warn", "deny", "allow"] : ["warn", "deny"];
          if (id in (override.rules ?? {})) assert.ok(allowed.includes([override.rules[id]].flat()[0]), id);
        }
      }
    }
    for (const file of [
      "modules/example/ui/view.tsx", "modules/example/view.tsx", "tests/unit.test.ts", "tests/browser/page.spec.ts",
      "integrations/n8n/credentials/FlowplanApi.credentials.ts", "integrations/n8n/nodes/Flowplan/Flowplan.node.ts",
    ]) {
      for (const pattern of config.ignorePatterns) assert.ok(!matchesGlob(file, pattern), file);
    }
    assert.ok(config.ignorePatterns.some((pattern: string) => matchesGlob("integrations/n8n/dist/nodes/Flowplan/Flowplan.node.js", pattern)));
    assert.equal(config.settings.tailwindcss.entryPoint, TAILWIND_CSS);
    assert.equal(config.rules["tailwindcss/enforce-logical"][1].direction, "inline");
    assert.equal(config.rules["tailwindcss/enforce-physical"][1].direction, "block");
    assert.ok(config.rules["tailwindcss/no-restricted-classes"][1].classes.length);
    assert.ok(config.rules["tailwindcss/no-borrowed-component-styles"][1].components.length);
  });
}
