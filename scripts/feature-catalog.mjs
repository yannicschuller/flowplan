#!/usr/bin/env node
// Writes feature-catalog.json in the repository root from
// lib/feature-assistant/catalog.ts (#836) – the building blocks, the
// assistant's questions and rules, every text in every language. Run it
// after changing a block, a question, a rule or their translations
// (after `npm run i18n`):
//
//   npm run feature-catalog             write feature-catalog.json
//   npm run feature-catalog -- --check  only report whether it is current (exit 1)
//
// Runs with tsx (package.json "feature-catalog"), so the TypeScript module
// loads as is.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const target = fileURLToPath(new URL("../feature-catalog.json", import.meta.url));
const { featureCatalogJson } = await import("../lib/feature-assistant/catalog.ts");
const next = featureCatalogJson();
let current = "";
try {
  current = readFileSync(target, "utf8");
} catch {}
if (process.argv.includes("--check")) {
  if (current === next) console.log("feature-catalog.json is up to date.");
  else {
    console.error("feature-catalog.json is out of date – run `npm run feature-catalog`.");
    process.exit(1);
  }
} else {
  writeFileSync(target, next);
  console.log(current === next ? "feature-catalog.json unchanged." : "feature-catalog.json written.");
}
