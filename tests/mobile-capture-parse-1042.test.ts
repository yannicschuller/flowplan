// The capture sheet of the mobile apps reads the shorthand of its title as
// "Aufgabe hinzufügen …" does (flowplan#1042): POST /api/mobile/capture/parse
// for the 📅/🔁/🔔 chips while typing (modules/tasks/task-draft-due.ts captureDraft),
// and capture.note / capture.task with `parse` saving the same reading into
// a database or a document. Without `parse` the title stays as typed.
import { test } from "node:test";
import { z } from "zod";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { Field, Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-capture-parse-"));
const { id, one, all, run } = await import("../modules/platform/db");
const { command, bootstrap, database } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { registerMobileDevice } = await import("../modules/mobile/mobile-devices");
const { withContentLocale } = await import("../modules/platform/content-locale");
const W = await import("../modules/mobile/mobile-widgets");
const { widgetAction } = await import("../modules/mobile/mobile-widget-actions");
const { captureDraft } = await import("../modules/tasks/task-draft-due");
const route = await import("../app/api/mobile/capture/[action]/handler");

const day = (offset: number) => new Date(Date.now() + offset * 864e5).toISOString().slice(0, 10);
const today = day(0);
const tomorrow = day(1);

const uid = id(),
  session = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Lime", "lime@example.test");
await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", session, uid, "[]", Date.now() + 3600000);
const lime: Identity = { id: uid, name: "Lime", email: "lime@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
const { deviceToken } = await registerMobileDevice(lime, session, { installationId: randomUUID(), platform: "android" });
const device = (await W.widgetUser(`Bearer ${deviceToken}`))!;
const wid = await createWorkspace(uid, "Team");
const sid = (await bootstrap(lime, wid)).spaces[0].id;

const backlog = createdResult(await command(lime, { action: "page.create", workspaceId: wid, spaceId: sid, kind: "database", title: "Backlog" })).id;
{
  const current = await database(backlog);
  const fields: Field[] = [
    { id: "title", name: "Title", type: "text" },
    { id: "due", name: "Due", type: "date" },
  ];
  await command(lime, { action: "database.update", pageId: backlog, version: current.version, fields, views: current.views });
}
const plan = createdResult(await command(lime, { action: "page.create", workspaceId: wid, spaceId: sid, title: "Plan", kind: "document" })).id;
const act = (body: Record<string, string | boolean>) => withContentLocale("en", () => widgetAction(device, body));
const cells = async (rowId: string): Promise<{ title?: string; due?: string }> => JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rowId))!.cells);

test("the draft: title without the shorthand, and the three chips as task.add reads them", () => {
  const draft = captureDraft("Call Anna tomorrow 3pm every Friday !1h", { today, locale: "en" });
  assert.equal(draft.title, "Call Anna");
  assert.deepEqual(draft.due, { date: tomorrow, time: "15:00", fromRepeat: false });
  assert.equal(draft.repeat?.freq, "weekly");
  assert.deepEqual(draft.repeat?.weekdays, [5]);
  assert.equal(draft.repeat?.rule, "weekly/1/d=5");
  assert.deepEqual(draft.reminder, { at: `${tomorrow}T14:00`, offset: 60 });
  assert.deepEqual(
    draft.chips.map((c) => [c.kind, c.raw]),
    [
      ["date", "tomorrow 3pm"],
      ["repeat", "every Friday"],
      ["reminder", "!1h"],
    ],
  );
  // German; a repeat alone gives its first day; plain text gives nothing.
  const german = captureDraft("Rasen mähen jeden Montag", { today, locale: "de" });
  assert.equal(german.title, "Rasen mähen");
  assert.equal(german.due?.fromRepeat, true);
  assert.deepEqual(captureDraft("Just a thought", { today, locale: "en" }), { title: "Just a thought", due: null, repeat: null, reminder: null, chips: [] });
  // "!" without a date stays text, as in My tasks.
  assert.equal(captureDraft("Hello !", { today, locale: "en" }).reminder, null);
});

test("POST /api/mobile/capture/parse: only with the device token, the draft as JSON", async () => {
  const post = (body: { text: string; today: string; locale?: string }, authorization?: string) =>
    route.POST(
      new Request("http://localhost/api/mobile/capture/parse", {
        method: "POST",
        headers: { "content-type": "application/json", ...(!!authorization && { authorization }) },
        body: JSON.stringify(body),
      }),
      { params: Promise.resolve({ action: "parse" }) },
    );
  assert.equal((await post({ text: "Pay rent tomorrow", today })).status, 401);
  const response = await post({ text: "Pay rent tomorrow !", today, locale: "en-GB" }, `Bearer ${deviceToken}`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const body: ReturnType<typeof captureDraft> = await response.json();
  assert.deepEqual(body, captureDraft("Pay rent tomorrow !", { today, locale: "en" }));
  assert.equal(body.title, "Pay rent");
  assert.deepEqual(body.reminder, { at: `${tomorrow}T09:00`, offset: 0 });
  // A language the parser does not read: English and German words still work.
  const polish: ReturnType<typeof captureDraft> = await (await post({ text: "Rachunek morgen", today, locale: "pl" }, `Bearer ${deviceToken}`)).json();
  assert.equal(polish.due?.date, tomorrow);
  assert.equal((await post({ text: "x".repeat(301), today }, `Bearer ${deviceToken}`)).status, 400);
});

test("capture.task with parse into a database: the record's title, due date, repeat and reminder", async () => {
  const saved = await act({ action: "capture.task", targetId: backlog, title: "Call Anna tomorrow every Friday !1h", text: "Ask about the offer", parse: true, today, locale: "en", zone: "Europe/Berlin" });
  const rowId = z.string().parse(saved.rowId);
  assert.ok(rowId);
  const row = await cells(rowId);
  assert.equal(row.title, "Call Anna");
  assert.equal(String(row.due).slice(0, 10), tomorrow);
  const reminders = await all<{ row_id: string; note: string; time_zone: string }>("SELECT row_id,note,time_zone FROM page_reminders WHERE page_id=?", backlog);
  assert.deepEqual(reminders.map((r) => [r.row_id, r.note, r.time_zone]), [[rowId, "Call Anna", "Europe/Berlin"]]);
  // Tomorrow 08:00 in Berlin: an hour before 09:00, the time of a day without one.
  assert.ok(z.string().safeParse(saved.reminder).success);
  assert.match((await one<{ repeat: string }>("SELECT repeat FROM rows WHERE id=?", rowId))!.repeat, /weekly/, "the record repeats");
});

test("'Due today' wins over a date in the text; without parse the title stays as typed", async () => {
  const over = await act({ action: "capture.task", targetId: backlog, title: "Report Friday", parse: true, today, locale: "en", due: today });
  assert.equal(String((await cells(z.string().parse(over.rowId))).due).slice(0, 10), today);
  assert.equal((await cells(z.string().parse(over.rowId))).title, "Report");
  const raw = await act({ action: "capture.task", targetId: backlog, title: "Report tomorrow !" });
  assert.equal((await cells(z.string().parse(raw.rowId))).title, "Report tomorrow !");
  assert.equal((await cells(z.string().parse(raw.rowId))).due, undefined);
});

test("capture.task with parse into a document: a task with its due date and repeat", async () => {
  await act({ action: "capture.task", targetId: plan, title: "Water plants tomorrow every Monday", parse: true, today, locale: "en" });
  const task = await one<{ text: string; due: string | null }>("SELECT text,due FROM doc_tasks WHERE page_id=? ORDER BY idx DESC LIMIT 1", plan);
  assert.equal(task?.text, "Water plants");
  assert.equal(task?.due, tomorrow);
  const html = (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", plan))!.html;
  assert.match(html, /weekly\/1\/d=1/);
  // A note into a document stays a sub page, its title as typed.
  const note = await act({ action: "capture.note", targetId: plan, title: "Idea for tomorrow", parse: true, today, locale: "en" });
  assert.equal((await one<{ title: string }>("SELECT title FROM pages WHERE id=?", z.string().parse(note.pageId)))?.title, "Idea for tomorrow");
});

test("quick capture in the app opens its own sheet; browsers and older apps keep the dialog", async () => {
  const { nativeQuickCapture } = await import("../modules/ui/native-app");
  const global: { window?: object } = globalThis;
  assert.equal(nativeQuickCapture(), false, "no window: the dialog");
  let opened = 0;
  try {
    global.window = { FlowplanApp: { platform: "android", version: "1.3.1" } };
    assert.equal(nativeQuickCapture(), false, "an older app: the dialog");
    global.window = { FlowplanApp: { platform: "android", version: "1.3.2", quickCapture: () => opened++ } };
    assert.equal(nativeQuickCapture(), true);
    assert.equal(opened, 1);
    global.window = {
      FlowplanApp: {
        quickCapture: () => {
          throw new Error("gone");
        },
      },
    };
    assert.equal(nativeQuickCapture(), false, "a failing bridge: the dialog");
  } finally {
    delete global.window;
  }
});
