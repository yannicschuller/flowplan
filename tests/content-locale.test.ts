import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-locale-"));
const { run, id, all, one } = await import("../modules/platform/db");
const { ensureWorkspace } = await import("../modules/workspaces/seed");
const { withContentLocale, localeOfRequest } = await import("../modules/platform/content-locale");
const { isAutoDayTitle, dayTitle } = await import("../modules/journal/journal-title");
const { offeredLocalesOnly } = await import("./helpers/offered-locales");

const user = async (name: string) => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${uid}@example.test`);
  return uid;
};
const titles = async (uid: string) =>
  (await all<{ title: string }>(
    "SELECT p.title FROM pages p JOIN members m ON m.workspace_id=p.workspace_id WHERE m.user_id=? ORDER BY p.title",
    uid,
  )).map((p) => p.title);

test("the first workspace follows the reader's language", async () => {
  const de = await user("Jana");
  await withContentLocale("de", async () => await ensureWorkspace(de));
  assert.ok((await titles(de)).includes("Willkommen bei K-Note"));
  const en = await user("Jane");
  await withContentLocale("en", async () => await ensureWorkspace(en));
  assert.deepEqual(await titles(en), ["Meeting notes", "Product roadmap", "Team handbook", "Welcome to K-Note"]);
  const fields = JSON.parse(
    (await one<{ fields: string }>(
      "SELECT d.fields FROM databases d JOIN pages p ON p.id=d.page_id JOIN members m ON m.workspace_id=p.workspace_id WHERE m.user_id=?",
      en,
    ))!.fields,
  );
  assert.deepEqual(fields[1].options, ["Not started", "In progress", "Done"]);
});

test("the language of a request: cookie first, then the browser; only Japanese and English", async () => {
  const req = (headers: Record<string, string>) => new Request("http://x/", { headers });
  await offeredLocalesOnly(() => {
    assert.equal(localeOfRequest(req({ cookie: "a=1; flowplan-lang=en", "accept-language": "de" })), "en");
    assert.equal(localeOfRequest(req({ "accept-language": "en-GB" })), "en");
    assert.equal(localeOfRequest(req({ "accept-language": "ja-JP" })), "ja");
    assert.equal(localeOfRequest(req({})), "ja");
    assert.equal(localeOfRequest(req({ "accept-language": "es-ES" })), "ja");
    // German, French … are no longer offered: the next language that is, else Japanese.
    assert.equal(localeOfRequest(req({ "accept-language": "de-DE" })), "ja");
    assert.equal(localeOfRequest(req({ "accept-language": "de-DE,fr;q=0.9,en;q=0.5" })), "en");
    assert.equal(localeOfRequest(req({ cookie: "flowplan-lang=fr", "accept-language": "en-US" })), "en-US");
  });
});

test("journal days keep their automatic title in both languages", () => {
  assert.equal(dayTitle("2026-10-03", "de"), "Samstag, 3. Oktober 2026");
  assert.ok(isAutoDayTitle(dayTitle("2026-10-03", "en"), "2026-10-03"));
  assert.ok(isAutoDayTitle(dayTitle("2026-10-03", "en-US"), "2026-10-03"));
  assert.ok(isAutoDayTitle(dayTitle("2026-10-03", "ru"), "2026-10-03"));
  assert.ok(!isAutoDayTitle("Urlaub", "2026-10-03"));
});

test("Titel des Tages: long by default, the ISO date on request, both count as automatic (#560)", async () => {
  const { automaticDayTitle } = await import("../modules/journal/journal-title");
  assert.equal(dayTitle("2026-11-26", "en"), "Thursday, 26 November 2026");
  assert.equal(dayTitle("2026-11-26", "en", "long"), "Thursday, 26 November 2026");
  assert.equal(dayTitle("2026-11-26", "de", "iso"), "2026-11-26");
  // Whatever the journal's choice now: both forms are untouched titles.
  for (const title of ["2026-11-26", "Donnerstag, 26. November 2026", "Thursday, 26 November 2026"]) {
    assert.ok(isAutoDayTitle(title, "2026-11-26"), title);
    assert.ok(automaticDayTitle(title, "2026-11-26"), title);
  }
  assert.ok(automaticDayTitle(" 2026-11-26 ", "2026-11-26"));
  // Another day's date, or a renamed day, is not.
  assert.ok(!isAutoDayTitle("2026-11-25", "2026-11-26"));
  assert.ok(!automaticDayTitle("2026-11-25", "2026-11-26"));
  assert.ok(!automaticDayTitle("2026-11-26 Urlaub", "2026-11-26"));
});

test("the English template catalog matches the German one", async () => {
  const { templateCatalog } = await import("../modules/templates/template-catalog");
  const { templateCatalogEn } = await import("../modules/templates/template-catalog-en");
  assert.deepEqual(Object.keys(templateCatalogEn).sort(), Object.keys(templateCatalog).sort());
  for (const [key, de] of Object.entries(templateCatalog)) {
    const en = templateCatalogEn[key];
    assert.equal(en.kind, de.kind, key);
    assert.equal(en.category, de.category, key);
    assert.deepEqual(en.fields?.map((f) => [f.id, f.type]), de.fields?.map((f) => [f.id, f.type]), key);
    assert.deepEqual(en.views?.map((v) => v.id), de.views?.map((v) => v.id), key);
    assert.equal(en.rows?.length, de.rows?.length, key);
    for (const row of en.rows || [])
      for (const [field, value] of Object.entries(row.cells)) {
        const options = en.fields?.find((f) => f.id === field)?.options;
        if (options) for (const v of [value].flat()) assert.ok(options.includes(z.string().parse(v)), `${key}.${field}: ${String(v)}`);
      }
    for (const f of en.fields || [])
      for (const [, name] of (f.formula || "").matchAll(/prop\("([^"]+)"\)/g))
        assert.ok(en.fields!.some((x) => x.name === name), `${key}: ${name}`);
  }
});

test("the demo workspace is in English for English visitors", async () => {
  const { createWorkspace } = await import("../modules/workspaces/seed");
  const { seedDemoShowcase } = await import("../modules/api/demo-content");
  const uid = await user("Guest");
  await withContentLocale("en", async () => {
    const wid = await createWorkspace(uid, "Demo workspace");
    const space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
    await seedDemoShowcase(wid, space, uid);
  });
  const docs = await all<{ title: string; html: string }>(
    "SELECT p.title, d.html FROM pages p JOIN documents d ON d.page_id=p.id JOIN members m ON m.workspace_id=p.workspace_id WHERE m.user_id=?",
    uid,
  );
  assert.ok(docs.some((d) => d.title === "Editor tour"));
  assert.ok(docs.some((d) => d.title === "Welcome to the demo"));
  const german = /\b(und|der|die|das|nicht|Aufgabe|Seite)\b|[äöüß]/;
  for (const doc of docs) assert.ok(!german.test(doc.html.replace(/<[^>]+>/g, " ")), `${doc.title}: ${doc.html.slice(0, 200)}`);
});

test("the demo's cost formula names the fields as they are called in every language", async () => {
  const { createWorkspace } = await import("../modules/workspaces/seed");
  const { seedDemoShowcase } = await import("../modules/api/demo-content");
  const { ensureCatalog } = await import("../modules/i18n/i18n-catalogs-server");
  for (const locale of ["de", "en", "es", "fr", "hi", "pl", "pt", "ru", "zh", "zh-Hant"] as const) {
    await ensureCatalog(locale);
    const uid = await user(`Guest ${locale}`);
    await withContentLocale(locale, async () => {
      const wid = await createWorkspace(uid, "Demo");
      const space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
      await seedDemoShowcase(wid, space, uid);
    });
    const schemas = await all<{ fields: string }>("SELECT ds.fields FROM databases ds JOIN pages p ON p.id=ds.page_id JOIN members m ON m.workspace_id=p.workspace_id WHERE m.user_id=?", uid);
    const costFields = z.array(z.object({ id: z.string(), name: z.string(), formula: z.string().optional() }));
    const fields = schemas.map((s) => costFields.parse(JSON.parse(s.fields))).find((f) => f.some((x) => x.id === "cost"))!;
    const names = [...fields.find((f) => f.id === "cost")!.formula!.matchAll(/prop\("([^"]+)"\)/g)].map((m) => m[1]);
    assert.equal(names.length, 2, locale);
    for (const name of names) assert.ok(fields.some((f) => f.name === name), `${locale}: ${name}`);
  }
});
