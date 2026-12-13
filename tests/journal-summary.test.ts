import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity, Page } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-journal-summary-"));
const { run, id, one } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { rollJournal } = await import("../modules/journal/journal");
const { journalSettings } = await import("../modules/journal/journal-extras");
const { existingSummary } = await import("../modules/journal/journal-summary");
const { enterContentLocale } = await import("../modules/platform/content-locale");
// German texts expected: content outside of a request in German, not in the default language.
enterContentLocale("de");

// "Tage in der Seitenleiste" and the month summary of a journal (#49).
const person = async (name: string) => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${uid}@example.test`);
  return { id: uid, name, email: `${uid}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } satisfies Identity;
};
const user = await person("Jana");
const wid = await createWorkspace(user.id, "Journal");
const space = (await bootstrap(user, wid)).spaces[0].id;
const journalId = createdResult(await command(user, { action: "page.create", workspaceId: wid, spaceId: space, title: "Mein Journal", kind: "journal" })).id;
const journal = async () => (await one<Page>("SELECT * FROM pages WHERE id=?", journalId))!;
const summaryResult = z.object({ id: z.string(), existing: z.boolean() });
const write = async (pageId: string, html: string) => await run("UPDATE documents SET state=NULL,html=? WHERE page_id=?", html, pageId);
const html = async (pageId: string) => String((await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", pageId))!.html);
const tasks = (...items: [string, boolean][]) =>
  `<ul data-type="taskList">${items.map(([text, done]) => `<li data-type="taskItem" data-checked="${done}"><p>${text}</p></li>`).join("")}</ul>`;

test("the sidebar setting: recent by default, stored with the journal's options, sent with the bootstrap", async () => {
  assert.equal((await journalSettings(journalId)).options.sidebar, "recent");
  assert.deepEqual((await bootstrap(user, wid)).journalSidebar, {});
  const result = z.object({ options: z.unknown() }).parse(await command(user, { action: "journal.settings", pageId: journalId, options: { sidebar: "grouped" } }));
  assert.deepEqual(result.options, { place: true, events: true, completed: true, keepCompleted: false, create: "auto", sidebar: "grouped", carried: "top", carriedHeading: "", carry: "move", dayTitleFormat: "long", dayTitleCustom: "", eventsOff: [], eventDates: {} });
  assert.deepEqual((await bootstrap(user, wid)).journalSidebar, { [journalId]: "grouped" });
  // Other options keep it.
  await command(user, { action: "journal.settings", pageId: journalId, options: { place: false } });
  assert.equal((await journalSettings(journalId)).options.sidebar, "grouped");
  await assert.rejects(async () => await command(user, { action: "journal.settings", pageId: journalId, options: { sidebar: "everything" } }));
  assert.equal((await journalSettings(journalId)).options.sidebar, "grouped");
  await command(user, { action: "journal.settings", pageId: journalId, options: { sidebar: "recent", place: true } });
  assert.deepEqual((await bootstrap(user, wid)).journalSidebar, {});
});

test("a month summary: numbers, highlights, open tasks and links to the days – once", async () => {
  const first = (await rollJournal(user, await journal(), "2026-09-29", "2026-09-29")).dayId;
  await write(first, `<p>Umzug geplant und Kisten gepackt.</p>${tasks(["Kisten besorgen", true], ["Strom ummelden", false])}`);
  await command(user, { action: "journal.entry", pageId: first, entry: { values: { mood: 4 }, place: "Leipzig" } });
  const second = (await rollJournal(user, await journal(), "2026-09-30", "2026-09-30")).dayId;
  await write(second, `<p>Erster Abend in der neuen Wohnung.</p>${tasks(["Strom ummelden", false], ["Lampen aufhängen", true])}`);
  const october = (await rollJournal(user, await journal(), "2026-10-01", "2026-10-01")).dayId;
  // The open task moved on to 1 October; something written there too.
  await write(october, `${await html(october)}<p>Oktober</p>`);

  const created = summaryResult.parse(await command(user, { action: "journal.summary", pageId: journalId, month: "2026-09" }));
  assert.equal(created.existing, false);
  const page = (await one<Page>("SELECT * FROM pages WHERE id=?", created.id))!;
  // A normal sub page of the journal, not a day.
  assert.equal(page.parent_id, journalId);
  assert.equal(page.journal_date, null);
  assert.equal(page.kind, "document");
  assert.equal(page.title, "Monatszusammenfassung September 2026");
  const body = await html(created.id);
  assert.match(body, /2 Tage/);
  assert.match(body, /2 erledigt/);
  assert.match(body, /Höhepunkte/);
  assert.match(body, /Stimmung:<\/strong> Ø 🙂 4/);
  assert.match(body, /Leipzig/);
  assert.match(body, /Kisten besorgen/);
  assert.match(body, /Lampen aufhängen/);
  // Still open: it moved on to 1 October, written down on 30 September; as
  // text (no second task item), linked to the day it is on now.
  assert.match(body, /1 noch offen/);
  assert.match(body, /Noch offen<\/h2><ul><li><p>Strom ummelden · seit 2026-09-30 \(Mi\) · <a href="\/#page=([^"]+)">/);
  assert.equal(body.match(/Strom ummelden · seit [^<]+<a href="\/#page=([^"]+)"/)![1], october);
  assert.doesNotMatch(body, /data-type="taskItem"/);
  // Every day linked, with the start of its text; October stays out.
  assert.ok(body.includes(`href="/#page=${first}"`));
  assert.ok(body.includes(`href="/#page=${second}"`));
  assert.doesNotMatch(body, new RegExp(`<a href="/#page=${october}">[^<]*</a> – Oktober`));
  assert.match(body, /Erster Abend in der neuen Wohnung/);

  // Asked again: the existing page, nothing new.
  const count = async () => Number((await one<{ n: number }>("SELECT COUNT(*) n FROM pages WHERE parent_id=? AND journal_date IS NULL", journalId))!.n);
  const before = await count();
  assert.deepEqual(await command(user, { action: "journal.summary", pageId: journalId, month: "2026-09" }), { id: created.id, existing: true });
  assert.equal(await count(), before);
  assert.equal(await existingSummary(user, await journal(), "2026-09"), created.id);
  assert.equal(await existingSummary(user, await journal(), "2026-08"), null);
  // On purpose a fresh one; the new one is remembered.
  const again = summaryResult.parse(await command(user, { action: "journal.summary", pageId: journalId, month: "2026-09", again: true }));
  assert.equal(again.existing, false);
  assert.notEqual(again.id, created.id);
  assert.equal(await existingSummary(user, await journal(), "2026-09"), again.id);
  // In the trash: a new one may be made.
  await command(user, { action: "page.delete", pageId: again.id });
  assert.equal(await existingSummary(user, await journal(), "2026-09"), null);
  assert.equal((summaryResult.parse(await command(user, { action: "journal.summary", pageId: journalId, month: "2026-09" }))).existing, false);
});

test("a month without days, wrong input, readers", async () => {
  const empty = createdResult(await command(user, { action: "journal.summary", pageId: journalId, month: "2026-07" }));
  assert.match(await html(empty.id), /keine Einträge/);
  await assert.rejects(async () => await command(user, { action: "journal.summary", pageId: journalId, month: "2026-13" }));
  const day = (await one<{ id: string }>("SELECT id FROM pages WHERE parent_id=? AND journal_date IS NOT NULL LIMIT 1", journalId))!.id;
  await assert.rejects(async () => await command(user, { action: "journal.summary", pageId: day, month: "2026-09" }), /kein Journal/);
  const reader = await person("Rita");
  await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,'viewer')", wid, reader.id);
  await assert.rejects(async () => await command(reader, { action: "journal.summary", pageId: journalId, month: "2026-09" }));
});
