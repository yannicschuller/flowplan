#!/usr/bin/env node
// The official Flowlets (official-flowlets/) as complete bundles, one folder
// each, to look at them with the Flowlet command line tool:
//
//   npm run official-flowlets -- <target-dir>
//   node sdk/flowlet-cli/bin/flowlet.mjs dev <target-dir>/<id>
//
// Checks every one like `flowlet check`. The marketplace's packages come
// from scripts/marketplace-official.mjs.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { check } from "../sdk/flowlet-cli/src/check.mjs";

const target = process.argv[2];
if (!target) {
  console.error("Usage: npm run official-flowlets -- <target-dir>");
  process.exit(1);
}
const { extraFlowlets, flowletFiles } = await import("../modules/marketplace/marketplace-official-extra/flowlets.ts");
let failed = false;
for (const { id } of extraFlowlets) {
  const dir = join(resolve(target), id);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  for (const [name, bytes] of flowletFiles(id)) writeFileSync(join(dir, name), bytes);
  const { errors, warnings, size } = check(dir);
  failed ||= errors.length > 0;
  console.log(`${id}: ${errors.length} errors, ${warnings.length} hints, ${Math.round(size / 1024)} KB → ${dir}`);
  for (const line of [...errors.map((e) => `  Error: ${e}`), ...warnings.map((w) => `  Hint: ${w}`)]) console.log(line);
}
process.exit(failed ? 1 : 0);
