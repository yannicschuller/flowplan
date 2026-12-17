import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { localeTag, pickLocale, textLocale, translate, weekStart } from "../modules/i18n/i18n";
import { offeredLocalesOnly } from "./helpers/offered-locales";
import type { JsonValue } from "../modules/shared/json-value";

test("the language: the reader's choice first, then the browser, Japanese otherwise; only ja and en", () =>
  offeredLocalesOnly(() => {
    assert.equal(pickLocale("en", "de-DE,de;q=0.9"), "en");
    assert.equal(pickLocale("ja", "en-US"), "ja");
    assert.equal(pickLocale(null, "de-AT,de;q=0.9,en;q=0.8"), "en");
    assert.equal(pickLocale(undefined, "en-GB,en;q=0.9,de;q=0.8"), "en");
    assert.equal(pickLocale(undefined, "fr-FR,fr;q=0.9,de;q=0.8"), "ja");
    assert.equal(pickLocale(undefined, "it-IT,es;q=0.9"), "ja");
    assert.equal(pickLocale("fr", "de-DE"), "ja");
    assert.equal(pickLocale(undefined, "en;q=0.5,ja;q=0.9"), "ja");
    assert.equal(pickLocale("xx", null), "ja");
    assert.equal(pickLocale(undefined, "ru-RU,ru;q=0.9,en;q=0.8"), "en");
    assert.equal(pickLocale("ru", "de-DE"), "ja");
    assert.equal(translate("en")("Anmelden", "Sign in"), "Sign in");
  }));

test("US English: chosen for US browsers, English texts with US dates and Sunday first", () => {
  // Automatic: only a US browser gets it; other English stays British.
  assert.equal(pickLocale(undefined, "en-US,en;q=0.9"), "en-US");
  assert.equal(pickLocale(undefined, "en-us"), "en-US");
  assert.equal(pickLocale(undefined, "de-DE,de;q=0.9,en-US;q=0.8"), "de");
  for (const header of ["en-GB,en;q=0.9", "en-AU", "en-CA,en;q=0.9", "en", "en-IN"]) assert.equal(pickLocale(undefined, header), "en", header);
  // A choice made before (cookie or profile "en") keeps British English.
  assert.equal(pickLocale("en", "en-US,en;q=0.9"), "en");
  assert.equal(pickLocale("en-US", "de-DE"), "en-US");
  // The texts are the English ones, with or without a context.
  assert.equal(textLocale("en-US"), "en");
  assert.equal(textLocale("fr"), "fr");
  assert.equal(translate("en-US")("Anmelden", "Sign in"), "Sign in");
  assert.equal(translate("en-US")("Offen", "Open||status"), "Open");
  // Dates: 6 November 2026.
  const day = new Date(Date.UTC(2026, 10, 6, 12));
  const short = (locale: "en" | "en-US") => day.toLocaleDateString(localeTag(locale), { timeZone: "UTC" });
  assert.equal(short("en-US"), "11/6/2026");
  assert.equal(short("en"), "06/11/2026");
  assert.equal(weekStart("en-US"), "sunday");
  for (const locale of ["de", "en", "fr", "zh", "ru", "es", "hi"] as const) assert.equal(weekStart(locale), "monday", locale);
});

test("server messages have an English version, with values kept", async () => {
  const { englishMessage } = await import("../modules/i18n/i18n-errors");
  assert.equal(englishMessage("Seite nicht gefunden."), "Page not found.");
  assert.equal(
    englishMessage("Speicherkontingent des Arbeitsbereichs erschöpft (12,5 MB von 10 MB belegt)."),
    "The workspace's storage quota is used up (12.5 MB of 10 MB used).",
  );
  assert.equal(englishMessage("Eigenschaft „Status“ wurde nicht gefunden."), "Property “Status” was not found.");
  assert.equal(englishMessage("Something else"), "Something else");
});

test("storage messages carry their numbers in the reader's notation (#769)", async () => {
  const { englishMessage, localizedMessage, localNumbers } = await import("../modules/i18n/i18n-errors");
  const { registerCatalog } = await import("../modules/i18n/i18n-catalogs");
  const { readFileSync } = await import("node:fs");
  registerCatalog("fr", JSON.parse(readFileSync(new URL("../locales/fr.json", import.meta.url), "utf8")));
  assert.equal(localNumbers("1.234,5 MB", "en"), "1,234.5 MB");
  assert.equal(localNumbers("5000", "en-US"), "5,000");
  assert.equal(localNumbers("0,3 MB", "fr"), "0,3 MB");
  const full = "Dein Speicher ist voll (1.234,5 MB von 5000 MB belegt).";
  assert.equal(englishMessage(full), "Your storage is full (1,234.5 MB of 5,000 MB used).");
  assert.equal(localizedMessage(full, "en"), "Your storage is full (1,234.5 MB of 5,000 MB used).");
  assert.equal(localizedMessage(full, "de"), full);
  const french = localizedMessage(full, "fr");
  assert.match(french, /^Votre stockage est plein/);
  assert.ok(french.includes((1234.5).toLocaleString("fr-FR")), french);
  assert.ok(!french.includes("1.234,5"), french);
  assert.equal(
    englishMessage("Dein Speicher reicht dafür nicht (12,5 MB von 100 MB belegt, benötigt zusätzlich 1.024 MB)."),
    "Your storage is not enough for this (12.5 MB of 100 MB used, 1,024 MB more needed).",
  );
  assert.equal(
    englishMessage("Speicherkontingent des Arbeitsbereichs reicht nicht (2.048 MB von 2048 MB belegt, benötigt zusätzlich 0,5 MB)."),
    "The workspace's storage quota is not enough (2,048 MB of 2,048 MB used, 0.5 MB more needed).",
  );
});

test("every German HttpError or Error message has an English version", async () => {
  const { englishMessage } = await import("../modules/i18n/i18n-errors");
  const { readdirSync, readFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const files = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [],
    );
  const missing = [];
  // modules/<module>/ui/… is client code (was components/), the rest of a module server code (was lib/).
  for (const file of [...files("modules").filter((f) => f.split(/[\\/]/)[2] !== "ui"), ...files("app")])
    // Plain Errors too: they reach the reader through API answers and job states.
    for (const [, text] of readFileSync(file, "utf8").matchAll(/new (?:HttpError\(\s*\d+,|Error\()\s*"([^"]+)"/g))
      if (
        /[äöüß]|\b(nicht|Nicht|kein\w*|Keine?|Bitte|Ungültig\w*|Unbekannt\w*|unbekannt\w*|fehlt|gefunden|eine?|braucht|brauchen|erfordert|verweist|Zuerst|Nur|Zu|der|die|das|Der|Die|Das|Dies\w*|Ein)\b/.test(text) &&
        englishMessage(text) === text
      )
        missing.push(`${file}: ${text}`);
  assert.deepEqual(missing, []);
});

test("notifications are shown in the reader's language", async () => {
  const { englishMessage } = await import("../modules/i18n/i18n-errors");
  assert.equal(englishMessage("Ada hat dich in einem Kommentar in „Plan“ erwähnt"), "Ada mentioned you in a comment in “Plan”");
  assert.equal(englishMessage("Ada hat dich in „Plan“ erwähnt"), "Ada mentioned you in “Plan”");
  assert.equal(englishMessage("Ada kommentiert „Plan“"), "Ada commented on “Plan”");
  assert.equal(englishMessage("Heute fällig: Bericht (Plan) („Woche“)"), "Due today: Bericht (Plan) (“Woche”)");
});

test("server catalogues load on first use: English before, the language after, once", async (t) => {
  const { ensureCatalog, catalogScript } = await import("../modules/i18n/i18n-catalogs-server");
  const { registeredCatalog } = await import("../modules/i18n/i18n-catalogs");
  // Nothing loaded at start (cleanup.mjs only sets up the loader) …
  assert.equal(registeredCatalog("zh"), undefined);
  // … a synchronous text before the catalogue is English, not an error …
  const warnings = t.mock.method(console, "warn");
  try {
    assert.equal(translate("zh")("Anmelden", "Sign in"), "Sign in");
    translate("zh")("Abmelden", "Sign out");
  } finally {
    warnings.mock.restore();
  }
  const warned = warnings.mock.calls.map((call) => call.arguments.join(" "));
  assert.equal(warned.length, 1, "logged once");
  assert.match(warned[0], /"zh"/);
  // … and the miss loads it; ensureCatalog hands out the same one.
  const catalog = await ensureCatalog("zh");
  assert.ok(catalog && registeredCatalog("zh") === catalog);
  assert.equal(await ensureCatalog("zh-CN"), catalog);
  assert.notEqual(translate("zh")("Anmelden", "Sign in"), "Sign in");
  assert.equal(await ensureCatalog("de"), null);
  assert.equal(await ensureCatalog("en-US"), null);
  // The browser's script, versioned by its content.
  const script = await catalogScript("zh");
  assert.ok(script && /^[0-9a-f]{12}$/.test(script.version) && script.body.includes("flowplanCatalogs"));
  assert.equal(await catalogScript("de"), null);
  assert.equal(await catalogScript("xx"), null);
});

test("further languages come from catalogues keyed by the English text", async () => {
  const { ensureCatalog } = await import("../modules/i18n/i18n-catalogs-server");
  await ensureCatalog("fr");
  const t = translate("fr");
  assert.equal(t("Anmelden", "Sign in"), "Se connecter");
  // Texts with variables are matched as patterns, the values kept.
  assert.equal(t("Gruppe Rot", "Group Rot"), "Groupe Rot");
  assert.equal(t("x", "Ada mentioned you in “Plan”"), "Ada vous a mentionné dans « Plan »");
  // Not in the catalogue: English.
  assert.equal(t("Gibt es nicht", "Does not exist"), "Does not exist");
  // German server messages reach French readers through their English version.
  const { localizedMessage } = await import("../modules/i18n/i18n-errors");
  assert.equal(localizedMessage("Seite nicht gefunden.", "fr"), "Page introuvable.");
  assert.equal(localizedMessage("Eigenschaft „Status“ wurde nicht gefunden.", "fr"), "La propriété « Status » est introuvable.");
});

test("Russian is not offered but keeps its catalogue, ru-RU dates and the English docs", async () => {
  const { LOCALES, LANGUAGES, IN_TRANSLATION, docsLanguage, isLocale } = await import("../modules/i18n/i18n");
  await offeredLocalesOnly(() => assert.ok(!LOCALES.includes("ru") && !isLocale("ru")));
  assert.equal(LANGUAGES.ru.name, "Русский");
  assert.equal(localeTag("ru"), "ru-RU");
  assert.equal(textLocale("ru"), "ru");
  assert.deepEqual([...IN_TRANSLATION], []);
  assert.equal(docsLanguage("ru"), "en");
  await (await import("../modules/i18n/i18n-catalogs-server")).ensureCatalog("ru");
  const t = translate("ru");
  assert.equal(t("Anmelden", "Sign in"), "Войти");
  const { localizedMessage } = await import("../modules/i18n/i18n-errors");
  assert.equal(localizedMessage("Seite nicht gefunden.", "ru"), "Страница не найдена.");
});

// Spanish (#1244): one neutral Spanish for Spain and Latin America, dates
// and numbers in es-ES. The fork offers only Japanese and English: Spanish
// keeps its catalogue (like Russian) and every Spanish browser gets Japanese.
test("Spanish is not offered but keeps its catalogue, es-ES dates and the English docs", async () => {
  const { LOCALES, LANGUAGES, docsLanguage, isLocale, decimalComma } = await import("../modules/i18n/i18n");
  await offeredLocalesOnly(() => {
    assert.ok(!LOCALES.includes("es") && !isLocale("es"));
    for (const header of ["es", "es-ES", "es-419", "es-MX", "es-AR,es;q=0.9", "es_CO"]) assert.equal(pickLocale(undefined, header), "ja", header);
    assert.equal(pickLocale(undefined, "it-IT,es-US;q=0.9,en;q=0.5"), "en");
    assert.equal(pickLocale("es", "de-DE"), "ja");
  });
  assert.equal(LANGUAGES.es.name, "Español");
  assert.equal(localeTag("es"), "es-ES");
  assert.equal(textLocale("es"), "es");
  assert.equal(docsLanguage("es"), "en");
  assert.ok(decimalComma("es"));
  const { SERVER_CATALOGS, ensureCatalog } = await import("../modules/i18n/i18n-catalogs-server");
  assert.ok(SERVER_CATALOGS.includes("es"));
  await ensureCatalog("es");
  assert.equal(translate("es")("Anmelden", "Sign in"), "Iniciar sesión");
});

// Hindi: standard Hindi in Devanagari, polite "आप"; dates and numbers in
// hi-IN (Indian digit grouping, decimal point). The fork offers only Japanese
// and English: Hindi keeps its catalogue (like Spanish) and every Hindi
// browser gets Japanese.
test("Hindi is not offered but keeps its catalogue, hi-IN dates and the English docs", async () => {
  const { LOCALES, LANGUAGES, docsLanguage, isLocale, decimalComma } = await import("../modules/i18n/i18n");
  await offeredLocalesOnly(() => {
    assert.ok(!LOCALES.includes("hi") && !isLocale("hi"));
    for (const header of ["hi", "hi-IN", "hi-in", "hi_IN"]) assert.equal(pickLocale(undefined, header), "ja", header);
    assert.equal(pickLocale(undefined, "hi-IN,hi;q=0.9,en;q=0.8"), "en");
    assert.equal(pickLocale(undefined, "en-US;q=0.5,hi;q=0.9"), "en-US");
    assert.equal(pickLocale(undefined, "en-IN,en;q=0.9"), "en");
    assert.equal(pickLocale("hi", "de-DE"), "ja");
  });
  assert.equal(LANGUAGES.hi.name, "हिन्दी");
  assert.equal(LANGUAGES.hi.flag, "🇮🇳");
  assert.equal(localeTag("hi"), "hi-IN");
  assert.equal(textLocale("hi"), "hi");
  assert.equal(docsLanguage("hi"), "en");
  assert.ok(!decimalComma("hi"));
  assert.equal((1234567.5).toLocaleString(localeTag("hi")), "12,34,567.5");
  const { SERVER_CATALOGS, ensureCatalog } = await import("../modules/i18n/i18n-catalogs-server");
  assert.ok(SERVER_CATALOGS.includes("hi"));
  await ensureCatalog("hi");
  assert.equal(translate("hi")("Anmelden", "Sign in"), "साइन इन करें");
  // Export file names keep Devanagari vowel signs (marks, not letters).
  const { exportName } = await import("../modules/shared/export-name");
  assert.equal(exportName("बैठक की योजना"), "बैठक की योजना");
});

test("catalogues keep the placeholders of their texts (missing translations are only reported)", async () => {
  const { readdirSync, readFileSync } = await import("node:fs");
  const english = Object.keys(JSON.parse(readFileSync("locales/en.json", "utf8")));
  const marks = (text: string) => (text.match(/\{\d+\}/g) || []).sort().join();
  for (const file of readdirSync("locales").filter((f) => f !== "en.json" && f.endsWith(".json"))) {
    const catalog = z.record(z.string(), z.string()).parse(JSON.parse(readFileSync(`locales/${file}`, "utf8")));
    const broken = Object.entries(catalog).filter(([key, value]) => value && marks(key) !== marks(value));
    assert.deepEqual(broken, [], `${file}: placeholders differ`);
    const missing = english.filter((key) => !catalog[key]);
    if (missing.length) console.log(`${file}: ${missing.length} of ${english.length} texts not translated yet (shown in English) – pnpm run i18n --check --missing`);
  }
});

test("the German reference for translators lists exactly the keys of en.json", async () => {
  const { readFileSync } = await import("node:fs");
  const english = Object.keys(JSON.parse(readFileSync("locales/en.json", "utf8")));
  const reference = z.record(z.string(), z.string()).parse(JSON.parse(readFileSync("locales/reference/de.json", "utf8")));
  assert.deepEqual(Object.keys(reference), english, "pnpm run i18n writes locales/reference/de.json");
  assert.equal(reference.Close, "Schließen");
});

test("the English texts carry no German words", async () => {
  const { readFileSync } = await import("node:fs");
  // Lower-case word lists are search keywords in both languages.
  const german = /[äöüß]|\b(Uhrzeit|Gespeichert|Speichern|ziehen|unbegrenzt|fehlgeschlagen|vorher|Strg|Ohne Gruppe|offen|aktuell)\b/;
  const leaked = Object.keys(JSON.parse(readFileSync("locales/en.json", "utf8"))).filter(
    (key) => !/^[\p{Ll}\s]+$/u.test(key) && german.test(key),
  );
  assert.deepEqual(leaked, []);
});

test("label helpers rendered in English carry no German words", async () => {
  const en = translate("en");
  const german = /[äöüß]|\b(Uhrzeit|Gespeichert|Speichern|Ohne|offen|ziehen|vorher|Laden|Hinweis|Tipp|Wichtig|Warnung|Achtung|Zuletzt)\b/;
  const { SAVE_STATUSES, saveStatusLabel, saveStatusOf } = await import("../modules/document-model/save-status");
  const { reminderLabel, TIMED_OFFSETS, ALL_DAY_OFFSETS } = await import("../modules/database-model/date-reminder-options");
  const { databaseGroups } = await import("../modules/database-model/database-groups");
  const { templateCategoryLabels, templateCategoryIds } = await import("../modules/platform/template-categories");
  const { calloutLabels, calloutDescriptions } = await import("../modules/document-model/callout-types");
  const rendered: string[] = [
    ...SAVE_STATUSES.map((status) => saveStatusLabel(status, en)),
    // Older callers still report German words; the label is English all the same.
    saveStatusLabel(saveStatusOf("Gespeichert")!, en),
    saveStatusLabel(saveStatusOf("Änderungen …")!, en),
    ...TIMED_OFFSETS.map((offset) => reminderLabel(offset, true, en)),
    ...ALL_DAY_OFFSETS.map((offset) => reminderLabel(offset, false, en)),
    ...Object.values(templateCategoryLabels(en)),
    ...Object.values(calloutLabels(en)),
    ...Object.values(calloutDescriptions(en)),
  ];
  const select = { id: "f", name: "Status", type: "select" as const, options: ["Open"] };
  const checkbox = { id: "c", name: "Done", type: "checkbox" as const };
  const person = { id: "p", name: "Owner", type: "person" as const };
  const relation = { id: "r", name: "Project", type: "relation" as const, relationPage: "x" };
  const row = (cells: Record<string, JsonValue | undefined>) =>
    ({ id: "1", page_id: "p", cells, position: 0, created_at: "", updated_at: "", created_by: "", updated_by: "", version: 1 });
  for (const field of [select, checkbox, person, relation])
    for (const group of databaseGroups([row({ p: "ghost", r: "missing" })], field, {}, [], en))
      rendered.push(group.label);
  assert.deepEqual(rendered.filter((text) => german.test(text)), []);
  assert.equal(saveStatusLabel("unsaved", en), "Unsaved changes");
  assert.equal(reminderLabel(60, true, en), "1 hour before");
  assert.equal(templateCategoryLabels(en).knowledge, "Knowledge & documentation");
  assert.ok(templateCategoryIds.includes("knowledge"));
  // The German defaults stay for the server.
  assert.equal(saveStatusLabel("saved", translate("de")), "Gespeichert");
  assert.equal(reminderLabel(60, true), "1 Stunde vorher");
});

test("short patterns do not rewrite whole sentences", () => {
  const t = translate("fr");
  assert.equal(t("3 von 5", "3 of 5"), "3 sur 5");
  assert.equal(t("x", "Name and appearance of the space, your profile"), "Name and appearance of the space, your profile");
});

test("an English word with two meanings gets a context and two translations", () => {
  // "Open" as a state and as an action: English shows the word, French both meanings.
  assert.equal(translate("en")("Offen", "Open||status"), "Open");
  assert.equal(translate("en")("Öffnen", "Open"), "Open");
  assert.equal(translate("fr")("Offen", "Open||status"), "Ouvert");
  assert.equal(translate("fr")("Öffnen", "Open"), "Ouvrir");
  assert.equal(translate("fr")("Ansehen", "View||role"), "Lecture");
  assert.equal(translate("fr")("Ansicht", "View"), "Vue");
  // Without a translation the English word shows, never the context.
  assert.equal(translate("fr")("Etwas", "Something new||context"), "Something new");
  assert.equal(translate("de")("Offen", "Open||status"), "Offen");
});

test("a pattern with more fixed text wins over one with more placeholders", async () => {
  const { registerCatalog, translateCatalog } = await import("../modules/i18n/i18n-catalogs");
  registerCatalog("x-order", {
    "{0} {1} of {2}": "{0} {1} / {2}",
    "{0} of {1}": "{1} : {0}",
    "The beginning of #{0}.": "Début de #{0}.",
  });
  // "{0} {1} of {2}" has the longer regex but only "of" as fixed text.
  assert.equal(translateCatalog("x-order", "The beginning of #launch."), "Début de #launch.");
  assert.equal(translateCatalog("x-order", "Page 3 of 7"), "Page 3 / 7");
});
