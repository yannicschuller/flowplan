// #547, second round: the automatic tidying of empty journal days and
// "Leere Tage suchen" disagreed – days nobody opened stayed although the
// search listed them as empty. One rule now decides both (modules/journal/journal-days.ts
// emptyJournalDay), and it runs whichever way the next day is made: opening
// the journal, a workflow ("An Journaltag anhängen"), the day picker. Here
// the reporter's journals – a template, carried tasks, days made without
// anyone opening them – and a set of variants on which both must agree.
import type { JournalOptions } from "../modules/document-model/journal-options";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity, Page } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-journal-empty-rule-"));
const { id, run, one, all } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { htmlState } = await import("../modules/document-model/document-server");
const { rollJournal, openJournalDay, ensureJournalDay } = await import("../modules/journal/journal");
const { emptyJournalDays } = await import("../modules/journal/journal-days");

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@test.invalid`);
  return { id: uid, name, email: `${name}@test.invalid`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const lena = await account("Lena");
const wid = await createWorkspace(lena.id, "Tagebuch");
const space = (await bootstrap(lena, wid)).spaces[0].id;
const act = async <Input extends { action: string }>(body: Input): Promise<any> => await command(lena, { workspaceId: wid, ...body });
const BERLIN = "Europe/Berlin";

const pageOf = async (pid: string) => (await one<Page>("SELECT * FROM pages WHERE id=?", pid))!;
const trashed = async (pid: string) => !!(await pageOf(pid)).deleted_at;
const html = async (pid: string) => String((await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", pid))?.html || "");
// Written as the editor does (document.sync).
const sync = async (pid: string, body: string) => {
  const generation = String((await one<{ generation: string }>("SELECT generation FROM documents WHERE page_id=?", pid))!.generation);
  await run("UPDATE documents SET state=NULL,html='' WHERE page_id=?", pid);
  await act({ action: "document.sync", pageId: pid, generation, update: Buffer.from(htmlState(body)).toString("base64") });
};
const item = (text: string, checked = false) => `<li data-type="taskItem" data-checked="${checked}"><p>${text}</p></li>`;
const list = (...items: string[]) => `<ul data-type="taskList">${items.join("")}</ul>`;
const shift = (date: string, days: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
// Opening the journal on `date` (the browser sends its zone).
const roll = async (jid: string, date: string) => await rollJournal(lena, await pageOf(jid), date, date, false, { zone: BERLIN });
// "Leere Tage suchen" on `today`, as the browser asks.
const searched = async (jid: string, today: string) => (await emptyJournalDays(lena, await pageOf(jid), today, BERLIN)).map((day) => day.date);
const kept = async (jid: string) =>
  (await all<Page>("SELECT * FROM pages WHERE parent_id=? AND journal_date IS NOT NULL AND deleted_at IS NULL ORDER BY journal_date", jid)).map((d) => d.journal_date);
let n = 0;
async function journal(template = "", options: Partial<JournalOptions> = {}) {
  const jid = createdResult(await act({ action: "page.create", spaceId: space, title: `Journal ${++n}`, kind: "journal" })).id;
  if (template || Object.keys(options).length)
    await act({ action: "journal.settings", pageId: jid, ...(!!template && { template }), ...(Object.keys(options).length > 0 && { options }) });
  return jid;
}
// A task in an ordinary page, ticked off by Lena at `iso`.
async function tickedElsewhere(iso: string) {
  const text = `Woanders erledigt ${++n}`;
  const pid = createdResult(await act({ action: "page.create", spaceId: space, title: `Notizen ${n}`, kind: "document" })).id;
  await sync(pid, list(item(text)));
  await sync(pid, list(item(text, true)));
  await run("UPDATE task_done_log SET at=? WHERE page_id=?", Date.parse(iso), pid);
}

const TEMPLATE = `<h3>Dankbar für</h3><p></p><h3>Routine</h3>${list(item("Meditieren"))}<p></p>`;

// ---- The reporter's journals: days nobody opened ----

for (const carry of ["move", "copy"] as const)
  test(`days made by opening the journal, never opened themselves, go to the trash (${carry})`, async () => {
    const jid = await journal(TEMPLATE, { carry });
    const first = (await roll(jid, "2026-03-01")).dayId;
    await sync(first, `${TEMPLATE}<p>Erster Eintrag</p>${list(item("Steuer"), item("Arzt anrufen"))}`);
    for (let i = 1; i <= 8; i++) await roll(jid, shift("2026-03-01", i));
    assert.deepEqual(await kept(jid), ["2026-03-01", "2026-03-09"]);
    assert.deepEqual(await searched(jid, "2026-03-09"), []);
    // The tasks are still open, on the newest day.
    assert.match(await html((await one<{ id: string }>("SELECT id FROM pages WHERE parent_id=? AND journal_date=?", jid, "2026-03-09"))!.id), /Arzt anrufen/);
  });

test("days a workflow makes every night are judged as well: only the day before stays for the workflow", async () => {
  const jid = await journal(TEMPLATE);
  const first = (await roll(jid, "2026-03-11")).dayId;
  await sync(first, `${TEMPLATE}${list(item("Offen"))}`);
  // "An Journaltag anhängen (heute)" right after midnight, nobody opens the journal.
  for (let i = 1; i <= 6; i++) {
    const date = shift("2026-03-11", i);
    await ensureJournalDay(lena, await pageOf(jid), date, date);
  }
  // The first day holds no own entry: its task moved on; the day before
  // today stays for the workflow (it may still append to it).
  assert.deepEqual(await kept(jid), ["2026-03-16", "2026-03-17"]);
  // Opening the journal later that day judges the day before as well.
  await roll(jid, "2026-03-17");
  assert.deepEqual(await kept(jid), ["2026-03-17"]);
  assert.deepEqual(await searched(jid, "2026-03-17"), []);
});

test("a past day made from the day picker more than a week back and left empty goes at the next new day", async () => {
  const jid = await journal(TEMPLATE);
  const today = (await roll(jid, "2026-03-31")).dayId;
  await sync(today, `${TEMPLATE}<p>Heute</p>`);
  const picked = (await openJournalDay(lena, await pageOf(jid), "2026-03-12", "2026-03-31", "2026-03-31", BERLIN)).dayId;
  assert.deepEqual(await searched(jid, "2026-03-31"), ["2026-03-12"]);
  await roll(jid, "2026-04-01");
  assert.ok(await trashed(picked));
  assert.deepEqual(await searched(jid, "2026-04-01"), []);
});

test("a day whose only task moved on is empty, as the search sees it", async () => {
  const jid = await journal();
  // A task captured into the day (widget, quick capture), nothing else.
  const day = (await roll(jid, "2026-04-02")).dayId;
  await sync(day, list(item("Rückruf")));
  const next = (await roll(jid, "2026-04-03")).dayId;
  assert.ok(await trashed(day), await html(day));
  assert.doesNotMatch(await html(day), /Rückruf/);
  assert.match(await html(next), /Rückruf/);
});

test("the day before a person took back out of the trash stays when the next day begins", async () => {
  const jid = await journal();
  const day = (await roll(jid, "2026-04-11")).dayId;
  await roll(jid, "2026-04-12");
  assert.ok(await trashed(day));
  // Back from the trash; the day after it was empty and went as well.
  await act({ action: "page.restore", pageId: day });
  const dayAfter = (await one<{ id: string }>("SELECT id FROM pages WHERE parent_id=? AND journal_date=?", jid, "2026-04-12"))!.id;
  await run("DELETE FROM pages WHERE id=?", dayAfter);
  await roll(jid, "2026-04-13");
  assert.ok(!(await trashed(day)), "kept on purpose");
});

// ---- "Tage mit erledigten Aufgaben behalten" ----

test("keeping days with completed tasks is off by default, also for journals stored before it, and is saved", async () => {
  const { journalSettings } = await import("../modules/journal/journal-extras");
  const jid = await journal("", { carry: "copy" });
  assert.equal((await journalSettings(jid)).options.keepCompleted, false);
  // Options stored before the setting existed.
  await run("UPDATE journal_settings SET options=? WHERE page_id=?", JSON.stringify({ completed: true, carry: "move" }), jid);
  assert.equal((await journalSettings(jid)).options.keepCompleted, false);
  await act({ action: "journal.settings", pageId: jid, options: { keepCompleted: true } });
  assert.equal((await journalSettings(jid)).options.keepCompleted, true);
  assert.equal((await journalSettings(jid)).options.carry, "move");
  await assert.rejects(act({ action: "journal.settings", pageId: jid, options: { keepCompleted: "yes" } }));
});

test("switching it on later keeps a done-that-day day the search had listed; off again, the next day tidies it", async () => {
  const jid = await journal();
  const day = (await roll(jid, "2026-05-04")).dayId;
  await tickedElsewhere("2026-05-04T10:00:00Z");
  await ensureJournalDay(lena, await pageOf(jid), "2026-05-05", "2026-05-05");
  assert.deepEqual(await searched(jid, "2026-05-05"), ["2026-05-04"]);
  await act({ action: "journal.settings", pageId: jid, options: { keepCompleted: true } });
  assert.deepEqual(await searched(jid, "2026-05-05"), []);
  await roll(jid, "2026-05-06");
  assert.ok(!(await trashed(day)));
  await act({ action: "journal.settings", pageId: jid, options: { keepCompleted: false } });
  await roll(jid, "2026-05-07");
  assert.ok(await trashed(day));
});

// ---- Both ways, one rule ----

type Variant = { name: string; template?: string; options?: Partial<JournalOptions>; set: (day: string, jid: string, date: string) => Promise<void>; empty: boolean };
const variants: Variant[] = [
  { name: "nothing at all", set: async () => {}, empty: true },
  { name: "the template only", template: TEMPLATE, set: async () => {}, empty: true },
  { name: "the template with spaces and empty lines", template: TEMPLATE, set: async (day) => await sync(day, `${TEMPLATE.replace("<p></p>", "<p>&nbsp; </p>")}<p></p><p></p>`), empty: true },
  { name: "only an empty task", set: async (day) => await sync(day, `${list(item(""))}<p></p>`), empty: true },
  { name: "only a task that moves on", set: async (day) => await sync(day, list(item("Weiterziehen"))), empty: true },
  { name: "only a task that is copied on", options: { carry: "copy" }, set: async (day) => await sync(day, list(item("Kopiert"))), empty: false },
  { name: "text", template: TEMPLATE, set: async (day) => await sync(day, `${TEMPLATE}<p>Ein Satz</p>`), empty: false },
  { name: "a template task ticked off", template: TEMPLATE, set: async (day) => await sync(day, TEMPLATE.replace(item("Meditieren"), item("Meditieren", true))), empty: false },
  { name: "a tracker value", set: async (day) => { await act({ action: "journal.entry", pageId: day, entry: { values: { mood: 3 } } }); }, empty: false },
  { name: "a comment", set: async (day) => { await run("INSERT INTO comments(id,page_id,author_id,body) VALUES(?,?,?,?)", id(), day, lena.id, "Notiz"); }, empty: false },
  { name: "a new title", set: async (day) => { await run("UPDATE pages SET title='Urlaub' WHERE id=?", day); }, empty: false },
  { name: "a title in other capitals", set: async (day) => { await run("UPDATE pages SET title=lower(title) WHERE id=?", day); }, empty: true },
  { name: "a favourite", set: async (day) => { await run("INSERT INTO favorites(user_id,page_id) VALUES(?,?)", lena.id, day); }, empty: false },
  {
    name: "a link from another page",
    set: async (day) => {
      const pid = createdResult(await act({ action: "page.create", spaceId: space, title: `Verweis ${++n}`, kind: "document" })).id;
      await sync(pid, `<p><a href="/#page=${day}">Der Tag</a></p>`);
    },
    empty: false,
  },
  // Records anywhere in the workspace: a relation to the day (cells), a
  // link in their content or in their document.
  { name: "a record that names it", set: async (day) => await record({ cells: JSON.stringify({ rel: [day] }) }), empty: false },
  { name: "a link in a record's content", set: async (day) => await record({ content: `<p><a href="/#page=${day}">Tag</a></p>` }), empty: false },
  { name: "a link in a record's document", set: async (day) => await record({ document: `<p><a href="/#page=${day}">Tag</a></p>` }), empty: false },
  { name: "a record that names another day", set: async () => await record({ cells: JSON.stringify({ rel: [id()] }), content: "<p>#page=</p>" }), empty: true },
  // "Tage mit erledigten Aufgaben behalten" (option keepCompleted, off by
  // default): only with it on does "An diesem Tag erledigt" keep a day.
  { name: "a task done elsewhere that day", set: async (_day, _jid, date) => await tickedElsewhere(`${date}T10:00:00Z`), empty: true },
  { name: "a task done elsewhere, days with completed tasks kept", options: { keepCompleted: true }, set: async (_day, _jid, date) => await tickedElsewhere(`${date}T10:00:00Z`), empty: false },
  { name: "a task done elsewhere, kept but the list switched off", options: { keepCompleted: true, completed: false }, set: async (_day, _jid, date) => await tickedElsewhere(`${date}T10:00:00Z`), empty: true },
  { name: "a task done elsewhere another day, days with completed tasks kept", options: { keepCompleted: true }, set: async (_day, _jid, date) => await tickedElsewhere(`${shift(date, -3)}T10:00:00Z`), empty: true },
];
// A record (a row of some page of the workspace), with a document of its own when given.
async function record(input: { cells?: string; content?: string; document?: string }) {
  const pid = createdResult(await act({ action: "page.create", spaceId: space, title: `Sammlung ${++n}`, kind: "document" })).id;
  const rid = id();
  await run("INSERT INTO rows(id,page_id,cells,content) VALUES(?,?,?,?)", rid, pid, input.cells ?? "{}", input.content ?? "");
  if (input.document)
    await run("INSERT INTO row_documents(row_id,state,html,generation) VALUES(?,?,?,?)", rid, htmlState(input.document), input.document, "1");
}
let base = "2026-06-01";
for (const variant of variants)
  test(`the tidying and the search agree: a day with ${variant.name} ${variant.empty ? "is empty" : "stays"}`, async () => {
    const date = base;
    base = shift(base, 3);
    // Two journals alike: one where the next day is opened (the automatic
    // tidying judges), one where a workflow makes it (hands on the tasks,
    // never judges the day before) and the search looks.
    const verdicts: boolean[] = [];
    for (const way of ["roll", "search"] as const) {
      const jid = await journal(variant.template, variant.options);
      const day = (await roll(jid, date)).dayId;
      await variant.set(day, jid, date);
      if (way === "roll") {
        await roll(jid, shift(date, 1));
        verdicts.push(await trashed(day));
      } else {
        await ensureJournalDay(lena, await pageOf(jid), shift(date, 1), shift(date, 1));
        verdicts.push((await searched(jid, shift(date, 1))).includes(date));
      }
    }
    assert.deepEqual(verdicts, [variant.empty, variant.empty], `automatic, search: ${verdicts.join(", ")}`);
  });
