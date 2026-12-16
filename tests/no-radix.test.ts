// The fork runs its menus and dialogs on Base UI (modules/ui/ui/dropdown-menu.tsx,
// Modal and ConfirmHost); Radix is gone. Upstream still uses it: a sync
// rewrites its dropdown imports to the facade (redirects.json, "packages"),
// and anything else from @radix-ui that gets in – a new package, a new
// dialog file – fails here, to be mapped or rewritten by hand
// (.claude/skills/sync-upstream/reference.md, "Conflict recipes").
import { z } from "zod";
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

// import … from "@radix-ui/…", import "@radix-ui/…", import("@radix-ui/…"),
// export … from "@radix-ui/…", require("@radix-ui/…").
const RADIX = /(?:\bfrom\s*|\bimport\s*\(\s*|^\s*import\s*|\brequire\s*\(\s*)["']@radix-ui\//m;

const sources = execFileSync("git", ["ls-files", "-z", "--", "*.ts", "*.tsx", "*.js", "*.jsx", "*.mjs", "*.cjs"], { encoding: "utf8", maxBuffer: 1 << 28 })
  .split("\0")
  .filter(Boolean)
  // The sync tool's test feeds it upstream's Radix import lines; this file
  // checks its pattern against such lines.
  .filter((f) => !/(^|\/)node_modules\/|^tests\/(redirect-imports|no-radix)\.test\.ts$/.test(f));

test("no source file imports @radix-ui", () => {
  const offenders = sources.filter((f) => {
    try {
      return RADIX.test(readFileSync(f, "utf8"));
    } catch {
      return false; // deleted in the working tree
    }
  });
  assert.deepEqual(offenders, [], "import the Base UI parts instead (modules/ui/ui/dropdown-menu.tsx, Modal in modules/ui/ui/ui.tsx)");
});

test("package.json depends on no @radix-ui package", () => {
  const packages = z.record(z.string(), z.string()).optional();
  const pkg = z.object({ dependencies: packages, devDependencies: packages, optionalDependencies: packages, peerDependencies: packages }).parse(JSON.parse(readFileSync("package.json", "utf8")));
  const deps = Object.values(pkg).flatMap((group) => Object.keys(group ?? {}));
  assert.deepEqual(
    deps.filter((d) => d.startsWith("@radix-ui/")),
    [],
  );
});

test("the pattern catches every import form and nothing in a comment", () => {
  for (const line of [
    'import * as Dropdown from "@radix-ui/react-dropdown-menu";',
    "import { Root } from '@radix-ui/react-dialog';",
    'import "@radix-ui/react-popover";',
    'const m = await import("@radix-ui/react-tooltip");',
    'export { Slot } from "@radix-ui/react-slot";',
    'const x = require("@radix-ui/react-tabs");',
  ])
    assert.ok(RADIX.test(line), line);
  assert.ok(!RADIX.test("// the API of Radix's DropdownMenu (@radix-ui/react-dropdown-menu 2.2)"));
});
