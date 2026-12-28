#!/usr/bin/env node
// Keeps the language catalogues in locales/ in step with the code.
//
//   pnpm run i18n              collect every English text, update all catalogues
//   pnpm run i18n --add it  start a catalogue for a new language
//   pnpm run i18n --check   only report what is missing (exit code 0)
//
// The English text of t(de, en), tr(de, en), ct(de, en), translate(…)(…),
// tr(…)(…) and (await serverT())(…) calls is the key; texts with variables get numbered placeholders
// (`Group ${name}` → "Group {0}"). A context after "||" ("Open||status")
// keeps two meanings of one English word apart. The tables of modules/i18n/i18n-errors.ts,
// modules/i18n/i18n-labels.ts and the saving states in modules/i18n/ui/i18n.tsx count as
// well. locales/en.json lists all keys (the source for translation tools);
// every other locales/<code>.json maps them to its language, "" meaning not
// translated yet (shown in English).
// locales/reference/de.json gives the German text of every key, for
// translators (generated, not a catalogue). modules/i18n/catalog-parts.json
// says which texts a page loads with which screen (scripts/i18n-parts.mjs);
// --check reports when it is out of date.
// locales/generated/en-US.json holds the American spelling of the English
// texts that need one (generated from modules/i18n/american-english.mjs).
// locales/generated/short-texts.json holds the German texts of the short
// patterns ("Sum of {0}"), which tell them apart (modules/i18n/i18n-catalogs.ts).
import { readFileSync, readdirSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { scanSources } from "./i18n-extract.mjs";
import { catalogParts, committedParts, PARTS_FILE, partsJson } from "./i18n-parts.mjs";
import { z } from "zod";
import { americanEnglish } from "../modules/i18n/american-english.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const localesDir = join(root, "locales");
// The texts and where they occur (scripts/i18n-extract.mjs).
const scan = scanSources(root);
const { keys, german, germans } = scan;

const sorted = [...keys.keys()].sort((a, b) => a.localeCompare(b, "en"));
const args = process.argv.slice(2);
const check = args.includes("--check");
const added = args.includes("--add") ? args[args.indexOf("--add") + 1] : null;
// A language, a regional variant ("pt-BR") or a script variant ("zh-Hant").
if (added && !/^[a-z]{2}(-[A-Z]{2}|-[A-Z][a-z]{3})?$/.test(added)) {
  console.error(`Language code like "it", "pt-BR" or "zh-Hant" expected, got "${added}".`);
  process.exit(1);
}
const write = (path, data) => writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`);
// "Open||status": the English text is the part before "||" (modules/i18n/i18n.ts).
if (!check) write(join(localesDir, "en.json"), Object.fromEntries(sorted.map((k) => [k, k.split("||")[0]])));
// The German text next to each key, for translators (translate.flowplan.org
// shows it beside the English source); "" where the code has none, e.g.
// English-only tables. Not a catalogue: generated, never edited by hand.
if (!check) {
  mkdirSync(join(localesDir, "reference"), { recursive: true });
  // A key with several German texts keeps the one it has (moving a file
  // changes the order the files are read in); else the first one found.
  const referencePath = join(localesDir, "reference", "de.json");
  const previous = existsSync(referencePath) ? JSON.parse(readFileSync(referencePath, "utf8")) : {};
  const reference = (k) => (german.get(k)?.includes(previous[k]) ? previous[k] : (german.get(k)?.[0] ?? ""));
  write(referencePath, Object.fromEntries(sorted.map((k) => [k, reference(k)])));
}
// "English (US)": only the texts that differ, by rule – never edited by hand.
// The English text shows for every other one.
if (!check) {
  mkdirSync(join(localesDir, "generated"), { recursive: true });
  const american = sorted.map((k) => [k, americanEnglish(k.split("||")[0])]).filter(([k, us]) => us !== k.split("||")[0]);
  write(join(localesDir, "generated", "en-US.json"), Object.fromEntries(american));
}
// Patterns with fewer than six letters of fixed text (modules/i18n/i18n-catalogs.ts, `strict`).
if (!check) {
  const letters = (key) => (key.replace(/\{\d+\}/g, "").match(/\p{L}/gu) || []).length;
  const short = sorted.filter((k) => k.includes("{0}") && letters(k) < 6 && germans.has(k));
  write(join(localesDir, "generated", "short-texts.json"), Object.fromEntries(short.map((k) => [k, [...germans.get(k)].sort()])));
}
// Keys whose English stands for several German texts: synonyms, or two meanings
// that need a context ("View||action"). tests/i18n-synonyms.test.ts asks for a
// decision on every new one.
if (!check) {
  const several = sorted.filter((k) => (germans.get(k)?.size ?? 0) > 1);
  write(join(localesDir, "generated", "german-texts.json"), Object.fromEntries(several.map((k) => [k, [...germans.get(k)].sort()])));
}
if (added && !existsSync(join(localesDir, `${added}.json`))) write(join(localesDir, `${added}.json`), {});

const catalogs = readdirSync(localesDir).filter((f) => f.endsWith(".json") && f !== "en.json");
console.log(`${sorted.length} texts in the code.`);
for (const name of catalogs) {
  const path = join(localesDir, name);
  const current = JSON.parse(readFileSync(path, "utf8"));
  const next = Object.fromEntries(sorted.map((k) => [k, z.string().safeParse(current[k]).data ?? ""]));
  const obsolete = Object.keys(current).filter((k) => !keys.has(k));
  const missing = sorted.filter((k) => !next[k]);
  // Placeholders must survive the translation.
  const broken = sorted.filter((k) => next[k] && (k.match(/\{\d+\}/g) || []).sort().join() !== (next[k].match(/\{\d+\}/g) || []).sort().join());
  const done = sorted.length - missing.length;
  console.log(`${name.replace(".json", "")}: ${done}/${sorted.length} translated (${Math.floor((done / sorted.length) * 100)} %)${obsolete.length ? `, ${obsolete.length} no longer used` : ""}${broken.length ? `, ${broken.length} with wrong placeholders` : ""}`);
  if (check) {
    for (const k of broken) console.log(`  placeholders differ: ${JSON.stringify(k)} → ${JSON.stringify(next[k])}`);
    if (args.includes("--missing")) for (const k of missing) console.log(`  missing: ${JSON.stringify(k)}  (${keys.get(k)})`);
  } else write(path, next);
}
// Which screen loads which texts (scripts/i18n-parts.mjs).
const parts = partsJson(catalogParts(scan));
if (!check) writeFileSync(join(root, PARTS_FILE), parts);
else if (committedParts(root) !== parts) console.log(`\n${PARTS_FILE} is not up to date – run pnpm run i18n.`);
if (added) console.log(`\nNext: add "${added}" to LANGUAGES in modules/i18n/i18n.ts and to the loaders in modules/i18n/i18n-catalogs-server.ts.`);
