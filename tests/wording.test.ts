// One word per thing (DESIGN.md "Wörter"): the texts of the interface, German
// and English side by side as the code has them, checked for words and forms
// that came back in several places.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "@babel/parser";

type Node = { type: string; loc: { start: { line: number } }; [key: string]: unknown };
type Pair = { file: string; at: string; de: string; en: string };
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) && !e.name.endsWith(".d.ts") ? [join(dir, e.name)] : [],
  );
// A string or template literal, its values as {}.
const text = (node: Node | undefined) =>
  node?.type === "StringLiteral"
    ? String(node.value)
    : node?.type === "TemplateLiteral"
      ? (node.quasis as { value: { cooked: string } }[]).map((q) => q.value.cooked).join("{}")
      : null;
const pairs: Pair[] = [];
function collect(node: unknown, file: string) {
  if (!node || typeof (node as Node).type !== "string") return;
  const n = node as Node;
  if (n.type === "CallExpression") {
    const callee = n.callee as Node & { name?: string; callee?: { name?: string } };
    const [de, en] = (n.arguments as Node[]).map(text);
    if (typeof de === "string" && typeof en === "string" && (/^(t|tr|ct|pick|say)$/.test(callee.name || "") || /^(translate|tr|serverT)$/.test(callee.callee?.name || "")))
      pairs.push({ file, at: `${file}:${n.loc.start.line}`, de, en });
  }
  for (const key of Object.keys(n)) {
    if (key === "loc" || key.endsWith("Comments")) continue;
    const value = n[key];
    for (const child of Array.isArray(value) ? value : [value]) collect(child, file);
  }
}
for (const file of ["components", "lib", "app"].flatMap(files))
  collect(parse(readFileSync(file, "utf8"), { sourceType: "module", plugins: ["typescript", ...(file.endsWith("x") ? (["jsx"] as const) : [])] }).program, file);
const found = (wrong: (pair: Pair) => boolean) => pairs.filter(wrong).map((p) => `${p.at}: ${p.de.slice(0, 80)} | ${p.en.slice(0, 80)}`);

test("the texts are found", () => {
  assert.ok(pairs.length > 10_000, String(pairs.length));
});

test("a row of a database is an „Eintrag“, not a „Datensatz“", () => {
  // DNS records are called that by the providers.
  assert.deepEqual(found((p) => /datens[aä]tz/i.test(p.de) && p.file !== join("components", "domain-wizard.tsx")), []);
});

test("the same German button has the same English name", () => {
  const names: Record<string, string> = {
    "Erneut versuchen": "Try again",
    "Meldung schließen": "Close message",
    "In den Papierkorb": "Move to trash",
    "In den Papierkorb …": "Move to trash …",
    "Seitensymbol ändern …": "Change page icon …",
    "Neuer Eintrag": "New record",
    "Als Eintrag …": "As a record …",
  };
  for (const de of Object.keys(names)) assert.ok(pairs.some((p) => p.de === de), de);
  assert.deepEqual(found((p) => p.de in names && names[p.de] !== p.en), []);
  // Words given up for another one.
  assert.deepEqual(found((p) => /^(Unbenannt|Icon ändern|Icon|Erneut)$/.test(p.de) || /^(Retry|Dismiss message|New row)$/.test(p.en)), []);
});

test("a count has a singular and a plural, no „Seite(n)“", () => {
  assert.deepEqual(found((p) => /(?<!https?)(?<=\p{Ll})\((s|n|en|e|er|es)\)/iu.test(p.de) || /(?<!http)(?<=[a-z])\(e?s\)/.test(p.en)), []);
});

test("a shortcut comes from useKeyboardHints(), not from the text", () => {
  // The overview of the shortcuts, the sample page, and a hint that asks for
  // the system itself.
  const own = new Set([join("components", "keyboard-shortcuts.tsx"), join("lib", "demo-content.ts"), join("lib", "ticket-ref-plugin.ts")]);
  assert.deepEqual(found((p) => /[⌘⌥⇧⌃]|(Strg|Ctrl) ?\+/.test(`${p.de} ${p.en}`) && !own.has(p.file)), []);
});

test("something new is created („erstellen“), never „angelegt“", () => {
  // The words the command search is found by keep the other one.
  assert.deepEqual(found((p) => /\banleg|\bangelegt|\banzulegen|\blege? [^.!?–]* an\b/i.test(p.de) && !p.en.startsWith(p.de)), []);
});

test("Flowplan's notifications are „Benachrichtigungen“; „Mitteilungen“ is a page of macOS", () => {
  assert.deepEqual(found((p) => /mitteilung/i.test(p.de.replace("Systemeinstellungen → Mitteilungen", ""))), []);
});

test("an account is „gesperrt“ / blocked, in no other word", () => {
  // What a directory does over SCIM has that standard's word.
  const scim = new Set([join("components", "admin-directory.tsx"), join("components", "sso-wizard.tsx")]);
  const other = /\b(accounts?|members?|persons?|users?) (is|are|was|has been|have been) (disabled|suspended|deactivated|locked)\b|\b(disable|suspend|deactivate|lock|disabled|suspended|deactivated) (\S+ )?(accounts?|members?|users?)\b/i;
  assert.deepEqual(found((p) => (other.test(p.en) || /\b(deaktiviert|stillgelegt)\w* (Konto|Konten|Mitglied|Person)/.test(p.de)) && !scim.has(p.file)), []);
});

test("a way through the settings starts at Einstellungen / Settings", () => {
  assert.deepEqual(found((p) => /Administration →/.test(`${p.de} ${p.en}`)), []);
});

test("a date in English is written the way of the person's region, not of the plain language code", () => {
  // en alone is American: 12/31/2026 (lib/locale-tag.ts).
  const plain = files("components").flatMap((file) =>
    readFileSync(file, "utf8")
      .split("\n")
      .flatMap((line, i) => (/\.toLocale(Date|Time)String\(locale\b|\.toLocaleString\(locale, \{ ?(date|time)Style/.test(line) ? [`${file}:${i + 1}`] : [])),
  );
  assert.deepEqual(plain, []);
});

test("„…“ after a whole word has a space before it", () => {
  // Shortened words and other systems' menus do not (DESIGN.md).
  assert.deepEqual(found((p) => /\p{L}…$/u.test(p.de) !== /\p{L}…$/u.test(p.en)), []);
});
