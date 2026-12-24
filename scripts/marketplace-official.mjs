#!/usr/bin/env node
// The templates that come with Flowplan as Flowplan Marketplace packages
// (modules/marketplace/marketplace-official.ts): one `<kind>-<id>.flowplan-template` per
// document and database template, whiteboard and workflow gallery template.
//
//   pnpm run marketplace-official <target-dir> [--previews <dir>] [--only <kind>]
//
// <target-dir>, e.g. ../flowplan-marketplace/seed/official. `--previews`: a
// folder with `<kind>-<id>.png` pictures (≤ 1 MB) that go in as
// preview/1.png; the Flowlets bring their own (official-flowlets/_previews).
// `--only flowlet` writes the packages of one kind and leaves the others:
// every changed file is a new version of its template. The output is
// deterministic: a file is only written when its content changed, files of templates that no longer exist are listed
// (not deleted). Every package is checked with the server's own reader
// (modules/marketplace/marketplace-package.ts readPackage) before it is written.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const args = process.argv.slice(2);
const target = args.find((a, i) => !a.startsWith("--") && !["--previews", "--only"].includes(args[i - 1]));
if (!target) {
  console.error("Usage: pnpm run marketplace-official <target-dir> [--previews <dir>] [--only <kind>]");
  process.exit(1);
}
const only = args.includes("--only") ? args[args.indexOf("--only") + 1] : null;
const previewDir = args.includes("--previews") ? resolve(args[args.indexOf("--previews") + 1]) : null;
// The libraries open a database on first use: never the real one.
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-official-"));
const root = new URL("..", import.meta.url).pathname;
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
// Registers the data steps the database's opening runs (modules/platform/data-steps-registry.ts).
await import("../modules/api/data-steps.ts");
// Registers how worker threads start (modules/platform/job-worker-registry.ts).
await import("../modules/api/job-worker-start.ts");
const { officialPackages } = await import("../modules/marketplace/marketplace-official.ts");
const { readPackage } = await import("../modules/marketplace/marketplace-package.ts");

const previews = new Map();
if (previewDir)
  for (const name of readdirSync(previewDir))
    if (name.endsWith(".png")) {
      const bytes = readFileSync(join(previewDir, name));
      if (bytes.length <= 1024 * 1024) previews.set(name.replace(/\.png$/, ""), bytes);
      else console.warn(`skipped ${name}: larger than 1 MB`);
    }

const out = resolve(target);
mkdirSync(out, { recursive: true });
const every = await officialPackages(version, previews);
const packages = every.filter((p) => !only || p.kind === only);
if (!packages.length) {
  console.error(`No templates of the kind "${only}".`);
  process.exit(1);
}
const counts = {};
let written = 0;
for (const pkg of packages) {
  await readPackage(pkg.bytes);
  counts[pkg.kind] = (counts[pkg.kind] || 0) + 1;
  const path = join(out, pkg.file);
  if (existsSync(path) && readFileSync(path).equals(pkg.bytes)) continue;
  writeFileSync(path, pkg.bytes);
  written++;
}
const known = new Set(every.map((p) => p.file));
const stale = readdirSync(out).filter((n) => n.endsWith(".flowplan-template") && !known.has(n));
console.log(`${packages.length} packages (${Object.entries(counts).map(([k, n]) => `${k} ${n}`).join(", ")}), ${written} written, ${packages.length - written} unchanged → ${out}`);
if (stale.length) console.log(`not from Flowplan any more: ${stale.join(", ")}`);
process.exit(0);
