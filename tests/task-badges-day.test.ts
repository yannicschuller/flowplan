import { createdResult } from "./helpers/created-result";
// #1112: the sidebar's "Meine Aufgaben" count used the server's day, and its
// tooltip did not say what it counted. Now "today" is the person's day –
// the browser's time zone from the cookie `flowplan-zone` (modules/shared/person-day.ts)
// – and the bootstrap names both parts: `dueTasks` (today and overdue, the
// number shown) and `overdueTasks` of them, with the day as `taskDay`.
process.env.TZ = "UTC"; // The server runs in UTC.
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-task-badges-day-"));
const { run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap, database } = await import("../modules/api/api");
const { taskBadges } = await import("../modules/tasks/task-badges");
const { dayIn, parseZone, zoneFromCookies, zoneCookie, serverToday, ZONE_COOKIE } = await import("../modules/shared/person-day");
const { dueTasksLabel } = await import("../modules/tasks/task-badge-label");

const COPENHAGEN = "Europe/Copenhagen";
const LOS_ANGELES = "America/Los_Angeles";
const at = (iso: string) => new Date(iso).getTime();

test("the person's day around midnight, with the server in UTC", () => {
  // 23:30 in Copenhagen on the 13th (22:30 UTC): the same day everywhere but Los Angeles' afternoon.
  assert.equal(dayIn(COPENHAGEN, at("2026-12-13T22:30:00Z")), "2026-12-13");
  // 00:30 in Copenhagen on the 14th is 23:30 UTC on the 13th: the server still says the 13th.
  assert.equal(dayIn(COPENHAGEN, at("2026-12-13T23:30:00Z")), "2026-12-14");
  assert.equal(serverToday(new Date(at("2026-12-13T23:30:00Z"))), "2026-12-13");
  assert.equal(dayIn(null, at("2026-12-13T23:30:00Z")), "2026-12-13");
  // 23:30 in Los Angeles on the 13th is 07:30 UTC on the 14th: the server is a day ahead.
  assert.equal(dayIn(LOS_ANGELES, at("2026-12-14T07:30:00Z")), "2026-12-13");
  assert.equal(serverToday(new Date(at("2026-12-14T07:30:00Z"))), "2026-12-14");
  // 00:30 in Los Angeles on the 14th: both agree again.
  assert.equal(dayIn(LOS_ANGELES, at("2026-12-14T08:30:00Z")), "2026-12-14");
  // Summer time: Copenhagen is UTC+2, Los Angeles UTC−7.
  assert.equal(dayIn(COPENHAGEN, at("2026-07-01T22:30:00Z")), "2026-07-02");
  assert.equal(dayIn(LOS_ANGELES, at("2026-07-02T06:30:00Z")), "2026-07-01");
});

test("only known zones count; the cookie carries the zone's name", () => {
  assert.equal(parseZone("Europe/Copenhagen"), COPENHAGEN);
  assert.equal(parseZone("UTC"), "UTC");
  assert.equal(parseZone("Etc/GMT%2B5"), "Etc/GMT+5");
  for (const bad of ["", "Mars/Olympus", "../etc", "<script>", "+01:00", "%E0%A4%A", "x".repeat(80)]) assert.equal(parseZone(bad), null, bad);
  // An unknown zone counts the server's day.
  assert.equal(dayIn("Mars/Olympus", at("2026-12-13T23:30:00Z")), "2026-12-13");
  const cookie = zoneCookie("America/Argentina/Buenos_Aires");
  assert.match(cookie, /^flowplan-zone=America%2FArgentina%2FBuenos_Aires; path=\/; max-age=31536000; samesite=lax$/);
  assert.equal(zoneFromCookies(`flowplan-layout=280.0.1.0; ${cookie.split(";")[0]}; other=1`), "America/Argentina/Buenos_Aires");
  assert.equal(zoneFromCookies(`${ZONE_COOKIE}=Nowhere%2FLand`), null);
  assert.equal(zoneFromCookies(null), null);
});

test("the tooltip names both parts, singular and plural, without a zero part", () => {
  const en = (_de: string, english: string) => english;
  const de = (german: string) => german;
  assert.equal(dueTasksLabel(3, 2, en), "1 due today · 2 overdue");
  assert.equal(dueTasksLabel(3, 2, de), "1 heute fällig · 2 überfällig");
  assert.equal(dueTasksLabel(2, 0, en), "2 due today");
  assert.equal(dueTasksLabel(1, 1, en), "1 overdue");
  assert.equal(dueTasksLabel(5, 5, de), "5 überfällig");
  assert.equal(dueTasksLabel(4, 1, en), "3 due today · 1 overdue");
});

const person = async (name: string) => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } satisfies Identity;
};
const anna = await person("Anna");
const ben = await person("Ben");
const wid = await createWorkspace(anna.id, "Team");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
const act = async <Input extends { action: string }>(input: Input, as = anna) => command(as, input);
const space = (await bootstrap(anna, wid)).spaces[0].id;
const mention = `<span data-mention="${ben.id}" class="mention">@Ben</span>`;
const item = (text: string, due: string) => `<li data-type="taskItem" data-checked="false" data-due="${due}"><p>${text} ${mention}</p></li>`;
await act({
  action: "page.import",
  workspaceId: wid,
  spaceId: space,
  title: "Sprint",
  format: "html",
  content: `<ul data-type="taskList">${[item("Twelfth", "2026-12-12"), item("Thirteenth", "2026-12-13"), item("Fourteenth", "2026-12-14"), item("Fifteenth", "2026-12-15")].join("")}</ul>`,
});
// Records of a task database given to Ben: one overdue, one due on the 14th.
const tasks = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "database", title: "Tasks", databaseKind: "empty" })).id;
await act({
  action: "database.update",
  pageId: tasks,
  version: (await database(tasks)).version,
  fields: [
    { id: "title", name: "Title", type: "text" },
    { id: "status", name: "Status", type: "select", options: ["Open", "Done"] },
    { id: "who", name: "Assignee", type: "person", multiPerson: true },
    { id: "due", name: "Due", type: "date" },
  ],
  views: (await database(tasks)).views,
});
for (const [title, due] of [["Record overdue", "2026-12-01"], ["Record fourteenth", "2026-12-14"]])
  await act({ action: "row.create", pageId: tasks, cells: { title, status: "Open", who: [ben.id], due } });

const counts = async (zone?: string) => {
  const b = await bootstrap(ben, wid, zone);
  return { due: b.dueTasks, overdue: b.overdueTasks, day: b.taskDay };
};

test("the split counts on a given day", async () => {
  const on13 = await taskBadges(ben, wid, "2026-12-13");
  const on14 = await taskBadges(ben, wid, "2026-12-14");
  // On the 13th: the 12th and the record of the 1st overdue, the 13th today.
  assert.deepEqual({ due: on13.due, overdue: on13.overdue }, { due: 3, overdue: 2 });
  // On the 14th: the 13th is overdue as well; the 14th and its record today.
  assert.deepEqual({ due: on14.due, overdue: on14.overdue }, { due: 5, overdue: 3 });
});

test("the bootstrap counts on the person's day, not the server's", async (t) => {
  // 00:30 in Copenhagen on the 14th, 23:30 UTC on the 13th, 15:30 in Los Angeles on the 13th.
  t.mock.timers.enable({ apis: ["Date"], now: at("2026-12-13T23:30:00Z") });
  try {
    const server = await counts();
    const copenhagen = await counts(COPENHAGEN);
    const losAngeles = await counts(LOS_ANGELES);
    assert.equal(server.day, "2026-12-13");
    assert.equal(copenhagen.day, "2026-12-14");
    assert.equal(losAngeles.day, "2026-12-13");
    const expected = async (day: string) => {
      const b = await taskBadges(ben, wid, day);
      return { due: b.due, overdue: b.overdue, day };
    };
    assert.deepEqual(copenhagen, await expected("2026-12-14"));
    assert.deepEqual(losAngeles, await expected("2026-12-13"));
    assert.deepEqual(server, await expected("2026-12-13"));
    assert.deepEqual([copenhagen.due, copenhagen.overdue, server.due, server.overdue], [5, 3, 3, 2]);
  } finally {
    t.mock.timers.reset();
  }
  // At 00:30 in Los Angeles on the 14th (08:30 UTC) its day changed as well.
  mock.timers.enable({ apis: ["Date"], now: at("2026-12-14T08:30:00Z") });
  try {
    assert.equal((await counts(LOS_ANGELES)).day, "2026-12-14");
  } finally {
    mock.timers.reset();
  }
});
