import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

test("Oxlint accepts only exact selector names from imported stylesheets until the definition is removed", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "flowplan-oxlint-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  for (const dir of ["scripts/modules", "src/routes", "modules/ui/ui"]) mkdirSync(join(cwd, dir), { recursive: true });
  for (const dir of ["node_modules", ".claude", "tools"]) symlinkSync(resolve(dir), join(cwd, dir), "junction");
  for (const file of [".oxlintrc.json", "oxlint.strict.mjs", "scripts/modules/boundaries.mjs", "scripts/modules/tailwind-converted.mjs", "scripts/modules/oxlint-tailwindcss.mjs"]) {
    copyFileSync(file, join(cwd, file));
  }
  const route = "src/routes/__root.tsx";
  writeFileSync(join(cwd, route), `import "@/modules/ui/ui/tailwind.css"
    import "@/modules/ui/ui/legacy.css"
    import "@/modules/ui/ui/unused.css?raw"
    export const node = <div className="lint-known lint-knwon lint-unused lint-content lint-partial hover:lint-known sr-only p-2" />`);
  writeFileSync(join(cwd, "modules/ui/ui/tailwind.css"), `@import "tailwindcss/theme.css" layer(theme); @import "tailwindcss/utilities.css" layer(utilities) source(none); @source not inline("sr-only");`);
  writeFileSync(join(cwd, "modules/ui/ui/legacy.css"), '@import "./live.css" layer(legacy);');
  writeFileSync(join(cwd, "modules/ui/ui/unused.tsx"), 'import "./unused.css"');
  writeFileSync(join(cwd, "modules/ui/ui/unused.css"), ".lint-unused { display: block }");
  const sheet = join(cwd, "modules/ui/ui/live.css");
  const other = `.sr-only, [class*="lint-partial"] { content: ".lint-content" } /* .lint-knwon {} */`;
  writeFileSync(sheet, `@media screen { .parent.lint-known:hover { color: red } } ${other}`);

  function check(args: string[], expected: string[]) {
    const output = execFileSync(process.execPath, ["node_modules/oxlint/bin/oxlint", ...args, "--format=json", route], { cwd, encoding: "utf8" });
    const diagnostics: { code: string; message: string }[] = JSON.parse(output).diagnostics;
    const unknown = diagnostics.filter((d) => d.code === "tailwindcss(no-unknown-classes)");
    assert.deepEqual(unknown.map((d) => d.message.split('"')[1]).sort(), expected.toSorted());
    assert.ok(diagnostics.some((d) => d.code === "tailwindcss(no-restricted-classes)" && d.message.includes("sr-only")));
  }
  const invalid = ["lint-knwon", "lint-unused", "lint-content", "lint-partial", "hover:lint-known", "sr-only"];
  check([], invalid);
  check(["--config", "oxlint.strict.mjs"], invalid);
  writeFileSync(sheet, other);
  check([], [...invalid, "lint-known"]);

  // Linting a file without classes must not parse even an imported sheet.
  writeFileSync(sheet, ".unfinished {");
  writeFileSync(join(cwd, "plain.ts"), "export const value = 1;");
  execFileSync(process.execPath, ["node_modules/oxlint/bin/oxlint", "plain.ts"], { cwd });
  const result = spawnSync(process.execPath, ["node_modules/oxlint/bin/oxlint", "--format=default", route], { cwd, encoding: "utf8" });
  assert.notEqual(result.status, 0);
  assert.match(result.stdout + result.stderr, /Unclosed block/);
});
