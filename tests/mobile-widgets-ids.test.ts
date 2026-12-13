// #1018: widgets with chosen databases ("Mein Tag" with calendars, "Journal
// und Gewohnheiten" with a journal and a habit database) showed "Gerade
// nicht erreichbar". The apps send each widget's id as its settings key
// ("<kind>:<settings as JSON, keys sorted>", iOS FPRequest.key and Android
// configKey): with page and view ids it is longer than 100 characters, and
// the instance refused the whole request (400). Exactly the request the
// apps send, through the route.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { Field, Identity, View } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-widget-ids-"));
const { id, run } = await import("../modules/platform/db");
const { command, bootstrap, database } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { registerMobileDevice } = await import("../modules/mobile/mobile-devices");
const W = await import("../modules/mobile/mobile-widgets");
const route = await import("../app/api/mobile/widgets/[action]/handler");

const TODAY = new Date().toISOString().slice(0, 10);

const uid = id(),
  session = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "saskia", "saskia@example.test");
await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", session, uid, "[]", Date.now() + 3600000);
const user: Identity = { id: uid, name: "saskia", email: "saskia@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
const wid = await createWorkspace(uid, "Mein Tag");
const sid = (await bootstrap(user, wid)).spaces[0].id;
const { deviceToken } = await registerMobileDevice(user, session, { installationId: randomUUID(), platform: "ios" });
const device = (await W.widgetUser(`Bearer ${deviceToken}`))!;

async function makeDatabase(title: string, fields: Field[], views?: (current: View[]) => View[]) {
  const pageId = createdResult(await command(user, { action: "page.create", workspaceId: wid, spaceId: sid, kind: "database", title })).id;
  const current = await database(pageId);
  await command(user, { action: "database.update", pageId, version: current.version, fields, views: views ? views(current.views) : current.views });
  return pageId;
}
const tasks = await makeDatabase(
  "Aufgaben",
  [
    { id: "title", name: "Titel", type: "text" },
    { id: "due", name: "Fällig", type: "date" },
  ],
  (views) => [...views, { id: randomUUID(), name: "Kalender", type: "calendar", filters: [], sorts: [], dateField: "due" }],
);
const appointments = await makeDatabase(
  "Termine",
  [
    { id: "title", name: "Titel", type: "text" },
    { id: "when", name: "Wann", type: "date" },
  ],
  (views) => [...views, { id: randomUUID(), name: "Kalender", type: "calendar", filters: [], sorts: [], dateField: "when" }],
);
await command(user, { action: "row.create", pageId: appointments, cells: { title: "Zahnarzt", when: TODAY } });
const habits = await makeDatabase("Gewohnheiten", [
  { id: "title", name: "Titel", type: "text" },
  { id: "day", name: "Tag", type: "date" },
  { id: "sport", name: "Sport", type: "checkbox" },
]);
const journal = createdResult(await command(user, { action: "page.create", workspaceId: wid, spaceId: sid, kind: "journal", title: "Tagebuch" })).id;

// The settings key as the apps build it: iOS JSONSerialization with
// .sortedKeys, Android configKey (sorted keys, JSON.stringify).
type Settings = Record<string, z.JSONType>;
type Widget = { kind: string; config: Settings };
const sorted = (value: z.JSONType): z.JSONType =>
  Array.isArray(value)
    ? value.map(sorted)
    : z.util.isObject(value)
      ? Object.fromEntries(Object.keys(value).sort().map((k) => [k, sorted(value[k])]))
      : value;
const appKey = (kind: string, config: Settings) => `${kind}:${JSON.stringify(sorted(config))}`;

const widgetReply = z.object({
  widgets: z.array(z.object({ id: z.string(), kind: z.string(), ok: z.boolean(), data: z.object({}).optional() })).optional(),
  error: z.string().optional(),
});
function checkReply<S extends z.ZodObject>(reply: Awaited<ReturnType<Response["json"]>>, schema: S): asserts reply is z.input<S> {
  schema.parse(reply);
}

async function post(widgets: Widget[]) {
  const body = { today: TODAY, zone: "Europe/Berlin", lang: "de", widgets: widgets.map((w) => ({ id: appKey(w.kind, w.config), ...w })) };
  const response = await route.POST(
    new Request("http://localhost/api/mobile/widgets/data?lang=de", {
      method: "POST",
      headers: { authorization: `Bearer ${deviceToken}`, "content-type": "application/json", "accept-language": "de" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ action: "data" }) },
  );
  const reply = await response.json();
  checkReply(reply, widgetReply);
  return { status: response.status, body: reply, ids: body.widgets.map((w) => w.id) };
}

test("My day with chosen calendars and a habit database: 200, every answer under the id the app sent", async () => {
  const calendars = await W.calendarSourceList(device);
  const sources = calendars.filter((c) => c.pageId === tasks || c.pageId === appointments).map((c) => ({ pageId: c.pageId, viewId: c.viewId }));
  assert.equal(sources.length, 2);
  const options = await W.widgetOptions(device, "journal");
  if (options.kind !== "journal") throw new Error("Missing journal options");
  assert.ok(options.habits.some((h) => h.id === habits));
  // FPMyDayConfiguration: the calendar answer, with the tasks and the
  // journal (habits) answers in the same request.
  const myDay: Widget[] = [
    { kind: "calendar", config: { sources, range: "today", tasks: false, max: 10 } },
    { kind: "tasks", config: { source: "mine", filter: "open", max: 10 } },
    { kind: "journal", config: { habitsId: habits } },
  ];
  // FPJournalConfiguration with a journal and a habit database.
  const journalWidget = { kind: "journal", config: { journalId: journal, habitsId: habits } };
  const { status, body, ids } = await post([...myDay, journalWidget]);
  assert.ok(ids[0].length > 100 && ids[3].length > 100, "the ids the apps send are longer than 100 characters");
  assert.equal(status, 200, JSON.stringify(body));
  assert.deepEqual(body.widgets!.map((w) => w.id), ids);
  for (const w of body.widgets!) assert.equal(w.ok, true, `${w.kind}: ${JSON.stringify(w)}`);
  const [calendar, , habitsOnly, both] = body.widgets!;
  // Decodable as the widget reads it (FPJSON): items with type, title, day.
  checkReply(calendar.data, z.object({ items: z.array(z.object({ type: z.string(), title: z.string(), day: z.string() })) }));
  const habitsData = z.object({ habits: z.object({ id: z.string(), items: z.array(z.unknown()) }) });
  checkReply(habitsOnly.data, habitsData);
  checkReply(both.data, habitsData.extend({ journal: z.object({ id: z.string() }) }));
  assert.ok(calendar.data.items.some((i) => i.type === "event" && i.title === "Zahnarzt" && i.day === TODAY));
  assert.equal(habitsOnly.data.habits.id, habits);
  assert.deepEqual(habitsOnly.data.habits.items, [{ fieldId: "sport", name: "Sport", done: false }]);
  assert.equal(both.data.journal.id, journal);
  assert.equal(both.data.habits.id, habits);
});

test("the next appointment widget with chosen calendars ('<pageId>:<viewId>') too", async () => {
  const calendars = (await W.calendarSourceList(device)).map((c) => `${c.pageId}:${c.viewId}`).sort();
  const { status, body } = await post([{ kind: "event", config: { calendars, within: "today", showJoin: true, max: 3 } }]);
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.widgets![0].ok, true);
});
