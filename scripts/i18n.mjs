#!/usr/bin/env node
// Keeps the language catalogues in locales/ in step with the code.
//
//   npm run i18n              collect every English text, update all catalogues
//   npm run i18n -- --add it  start a catalogue for a new language
//   npm run i18n -- --check   only report what is missing (exit code 0)
//
// The English text of t(de, en), tr(de, en), ct(de, en), translate(…)(…),
// tr(…)(…) and (await serverT())(…) calls is the key; texts with variables get numbered placeholders
// (`Group ${name}` → "Group {0}"). A context after "||" ("Open||status")
// keeps two meanings of one English word apart. The tables of lib/i18n-errors.ts,
// lib/i18n-labels.ts and the saving states in components/i18n.tsx count as
// well. locales/en.json lists all keys (the source for translation tools);
// every other locales/<code>.json maps them to its language, "" meaning not
// translated yet (shown in English).
// locales/reference/de.json gives the German text of every key, for
// translators (generated, not a catalogue).
// locales/generated/en-US.json holds the American spelling of the English
// texts that need one (generated from lib/american-english.mjs).
// locales/generated/short-texts.json holds the German texts of the short
// patterns ("Sum of {0}"), which tell them apart (lib/i18n-catalogs.ts).
// locales/generated/public-texts.json lists the keys that pages opened without
// the app show (sign-in, booking, form, shared page): those load only these
// of a catalogue before the first paint (lib/public-texts.ts).
import { readFileSync, readdirSync, statSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "@babel/parser";
import { americanEnglish } from "../lib/american-english.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
// Repository-relative path with "/" on every platform (TABLE_FILES and the
// key locations use it).
const rel = (file) => relative(root, file).split(sep).join("/");
const localesDir = join(root, "locales");
const TRANSLATORS = new Set(["t", "tr", "ct", "pick", "say", "bad"]);
const CURRIED = new Set(["translate", "tr", "serverT"]);
// Texts of marketplace packages (German and English only), never shown by the app.
const PACKAGE_TEXTS = new Set(["lib/marketplace-official-extra/flowlets.ts"]);
const TABLE_FILES = new Set(["lib/i18n-errors.ts", "lib/i18n-labels.ts", "components/i18n.tsx"]);
// The pages of public-texts.json (lib/public-texts.ts names their addresses).
const PUBLIC_PAGES = ["app/layout.tsx", "app/page.tsx", ...["login", "register", "reset", "book", "forms", "ticket", "collect", "share"].map((dir) => `app/${dir}/`)];
// What they load on demand waits for the whole catalogue (loadView, pageCode)
// – apart from the parts in these files, drawn on the server with the page.
const DRAWN_WITH_PAGE = new Set(["components/public-parts.tsx", "components/public-timeline-lazy.tsx", "components/sign-in-entry.tsx"]);
// The messages of the server: they load after the first paint
// (lib/server-message.ts).
const LATER = new Set(["lib/i18n-errors.ts"]);

function files(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "node_modules" ? [] : files(path);
    return /\.(ts|tsx)$/.test(name) && !name.endsWith(".d.ts") ? [path] : [];
  });
}
// The text of a string or template literal, variables as {0}, {1} …
function text(node) {
  if (!node) return null;
  if (node.type === "StringLiteral") return node.value;
  if (node.type === "TemplateLiteral")
    return node.quasis.map((q, i) => (i ? `{${i - 1}}` : "") + q.value.cooked).join("");
  return null;
}
const keys = new Map(); // key → first place it occurs
const german = new Map(); // key → the German text next to it (first one found)
const germans = new Map(); // key → every German text next to it
const sources = new Map(); // file → its keys, whether it runs in the browser, what it loads
function add(key, file, node, de = null, pattern = null) {
  if (!key || !/\p{L}/u.test(key.replace(/\{\d+\}/g, ""))) return;
  if (!keys.has(key)) keys.set(key, `${rel(file)}:${node.loc.start.line}`);
  sources.get(rel(file)).keys.add(key);
  if (de && !german.has(key)) german.set(key, de);
  for (const text of [de, pattern]) if (text) germans.set(key, (germans.get(key) || new Set()).add(text));
}
// /^„(.+)“ ist gesperrt\.$/ → "„{0}“ ist gesperrt."; null where a part has no
// fixed text (alternatives, optional groups).
function regexText(source) {
  let n = 0;
  const plain = source.replace(/^\^|\$$/g, "").replace(/\((?!\?)[^()|]*\)(?![?*+{])/g, () => `\0${n++}\0`).replace(/\\([.()[\]{}*+?^$|/\\])/g, "\x01$1");
  if (/(?<!\x01)[()[\]{}*+?^$|\\]/.test(plain) || /(?<!\x01)\./.test(plain)) return null;
  return plain.replaceAll("\x01", "").replace(/\0(\d+)\0/g, "{$1}");
}
function walk(node, visit) {
  if (!node || typeof node.type !== "string") return;
  visit(node);
  for (const key of Object.keys(node)) {
    if (key === "loc" || key === "leadingComments" || key === "trailingComments") continue;
    const value = node[key];
    if (Array.isArray(value)) for (const child of value) walk(child, visit);
    else if (value && typeof value.type === "string") walk(value, visit);
  }
}
// The repository files a file loads, without types and, apart from
// DRAWN_WITH_PAGE, without the parts that come on demand.
const fileOf = (name, by) => {
  const path = name.startsWith("@/") ? join(root, name.slice(2)) : name.startsWith(".") ? join(dirname(by), name) : "";
  return path && ["", ".ts", ".tsx", "/index.ts", "/index.tsx"].map((end) => path + end).find((p) => /\.tsx?$/.test(p) && existsSync(p));
};
function loads(ast, file) {
  const names = new Set();
  const onDemand = new Set();
  walk(ast.program, (node) => {
    const specifiers = node.specifiers ?? [];
    if (/^(Import|ExportNamed|ExportAll)Declaration$/.test(node.type) && node.source && node.importKind !== "type" && node.exportKind !== "type" && !(specifiers.length && specifiers.every((s) => (s.importKind ?? s.exportKind) === "type")))
      names.add(node.source.value);
    if (node.type === "CallExpression" && /^(loadView|pageCode)$/.test(node.callee.name) && !DRAWN_WITH_PAGE.has(rel(file))) walk(node, (inner) => inner.type === "ImportExpression" && onDemand.add(inner));
    if (node.type === "ImportExpression" && !onDemand.has(node) && node.source.type === "StringLiteral") names.add(node.source.value);
  });
  return [...names].map((name) => fileOf(name, file)).filter(Boolean).map(rel);
}
for (const file of ["components", "lib", "app"].flatMap((d) => files(join(root, d)))) {
  if (PACKAGE_TEXTS.has(rel(file))) continue;
  const ast = parse(readFileSync(file, "utf8"), {
    sourceType: "module",
    plugins: ["typescript", ...(file.endsWith(".tsx") ? ["jsx"] : [])],
  });
  const table = TABLE_FILES.has(rel(file));
  sources.set(rel(file), { keys: new Set(), inBrowser: ast.program.directives.some((d) => d.value.value === "use client"), loads: loads(ast, file) });
  walk(ast.program, (node) => {
    // Tables marked "// i18n-table: 1" (English at that tuple index; several
    // indexes allowed) or "// i18n-table: values" (English object values).
    const marker = node.leadingComments?.map((c) => c.value.match(/i18n-table:\s*([\w ]+?)\s*(?:–|$)/)?.[1]).find(Boolean);
    if (marker && (node.type === "VariableDeclaration" || node.type === "ExportNamedDeclaration"))
      walk(node, (inner) => {
        if (marker === "values") {
          if (inner.type === "ObjectProperty" && inner.value.type === "StringLiteral") add(inner.value.value, file, inner.value);
          return;
        }
        if (inner.type !== "ArrayExpression") return;
        for (const index of marker.split(/\s+/).map(Number)) {
          // German sits just before the English ("[German, English]").
          const value = text(inner.elements[index]);
          if (value !== null) add(value, file, inner.elements[index], index > 0 ? text(inner.elements[index - 1]) : null);
        }
      });
    if (node.type === "CallExpression" && node.arguments.length >= 2) {
      const callee = node.callee;
      const named = callee.type === "Identifier" && TRANSLATORS.has(callee.name);
      // translate(locale)(de, en), tr(locale)(de, en), (await serverT())(de, en)
      const factory = callee.type === "AwaitExpression" ? callee.argument : callee;
      const curried = factory?.type === "CallExpression" && factory.callee.type === "Identifier" && CURRIED.has(factory.callee.name);
      if (named || curried) {
        const de = text(node.arguments[0]), en = text(node.arguments[1]);
        if (de !== null && en !== null) add(en, file, node.arguments[1], de);
      }
    }
    // { de: "Frage", en: "Question" }
    if (node.type === "ObjectExpression") {
      const prop = (name) => node.properties.find((p) => p.type === "ObjectProperty" && ((p.key.type === "Identifier" && p.key.name === name) || (p.key.type === "StringLiteral" && p.key.value === name)));
      const de = prop("de"), en = prop("en");
      if (de && en && text(de.value) !== null && text(en.value) !== null) add(text(en.value), file, en.value, text(de.value));
    }
    if (!table) return;
    // "German": "English"
    if (node.type === "ObjectProperty" && node.value.type === "StringLiteral" && (node.key.type === "StringLiteral" || node.key.type === "Identifier"))
      add(node.value.value, file, node.value, node.key.type === "StringLiteral" ? node.key.value : null);
    // [/^German (.+)$/, "English $1"]
    if (node.type === "ArrayExpression" && node.elements.length === 2 && node.elements[0]?.type === "RegExpLiteral" && node.elements[1]?.type === "StringLiteral")
      add(node.elements[1].value.replace(/\$(\d)/g, (_, n) => `{${Number(n) - 1}}`), file, node.elements[1], null, regexText(node.elements[0].pattern));
  });
}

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
// "Open||status": the English text is the part before "||" (lib/i18n.ts).
if (!check) write(join(localesDir, "en.json"), Object.fromEntries(sorted.map((k) => [k, k.split("||")[0]])));
// The German text next to each key, for translators (translate.flowplan.org
// shows it beside the English source); "" where the code has none, e.g.
// English-only tables. Not a catalogue: generated, never edited by hand.
if (!check) {
  mkdirSync(join(localesDir, "reference"), { recursive: true });
  write(join(localesDir, "reference", "de.json"), Object.fromEntries(sorted.map((k) => [k, german.get(k) ?? ""])));
}
// "English (US)": only the texts that differ, by rule – never edited by hand.
// The English text shows for every other one.
if (!check) {
  mkdirSync(join(localesDir, "generated"), { recursive: true });
  const american = sorted.map((k) => [k, americanEnglish(k.split("||")[0])]).filter(([k, us]) => us !== k.split("||")[0]);
  write(join(localesDir, "generated", "en-US.json"), Object.fromEntries(american));
}
// Patterns with fewer than six letters of fixed text (lib/i18n-catalogs.ts, `strict`).
if (!check) {
  const letters = (key) => (key.replace(/\{\d+\}/g, "").match(/\p{L}/gu) || []).length;
  const short = sorted.filter((k) => k.includes("{0}") && letters(k) < 6 && germans.has(k));
  write(join(localesDir, "generated", "short-texts.json"), Object.fromEntries(short.map((k) => [k, [...germans.get(k)].sort()])));
}
// What the browser shows of the public pages: from each page over the files the
// server runs to the "use client" files, and everything those load.
if (!check) {
  const reach = (start, enter) => {
    const found = new Set(start);
    for (const file of found) if (enter(file)) for (const next of sources.get(file)?.loads ?? []) found.add(next);
    return [...found];
  };
  const pages = [...sources.keys()].filter((file) => PUBLIC_PAGES.some((page) => file === page || (page.endsWith("/") && file.startsWith(page) && file.endsWith("/page.tsx"))));
  const inBrowser = (file) => sources.get(file)?.inBrowser;
  const shown = reach(reach(pages, (file) => !inBrowser(file)).filter(inBrowser), (file) => !LATER.has(file));
  const wanted = new Set(shown.filter((file) => !LATER.has(file)).flatMap((file) => [...(sources.get(file)?.keys ?? [])]));
  write(join(localesDir, "generated", "public-texts.json"), sorted.filter((k) => wanted.has(k)));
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
  const next = Object.fromEntries(sorted.map((k) => [k, typeof current[k] === "string" ? current[k] : ""]));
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
if (added) console.log(`\nNext: add "${added}" to LANGUAGES in lib/i18n.ts and to the loaders in lib/i18n-catalogs-server.ts.`);
