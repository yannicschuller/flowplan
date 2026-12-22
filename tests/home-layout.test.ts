import { z } from "zod";
import type { ServerWidgetKind } from "../modules/shared/home-layout-schema";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

// The personal start page: layout schema and its migration, where a layout
// comes from (workspace, personal default, team default, built-in), and
// what the widgets' data shows to whom (modules/home/home-layout.ts, modules/home/home-widgets.ts).
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-home-"));
const { id, one, run } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { htmlState } = await import("../modules/document-model/document-server");
const { withContentLocale } = await import("../modules/platform/content-locale");
const S = await import("../modules/shared/home-layout-schema");
const { homeLayout } = await import("../modules/home/home-layout");
const { homeData, homeAction, homeOptions } = await import("../modules/home/home-widgets");

const TODAY = new Date().toISOString().slice(0, 10);
async function account(name: string, isAdmin = false): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin, disabled: 0, created_at: "" };
}
const owner = await account("home-owner"),
  member = await account("home-member"),
  stranger = await account("home-stranger");
const wid = await createWorkspace(owner.id, "Home");
const sid = (await bootstrap(owner, wid)).spaces[0].id;
await run("INSERT INTO members VALUES(?,?,?)", wid, member.id, "editor");
const otherWid = await createWorkspace(stranger.id, "Elsewhere");
const otherSid = (await bootstrap(stranger, otherWid)).spaces[0].id;
const page = async (user: Identity, w: string, s: string, title: string, kind = "document") =>
  createdResult(await command(user, { action: "page.create", workspaceId: w, spaceId: s, title, kind })).id;
type WidgetConfigInput = { pageId?: string; filter?: string; journalId?: string; max?: number; display?: string; month?: string; tasks?: boolean; sources?: { pageId: string; viewId: string }[] };
const data = async (user: Identity, widgets: { id: string; kind: ServerWidgetKind; config?: WidgetConfigInput }[], workspaceId = wid) =>
  (await withContentLocale("en", async () => await homeData(user, { workspaceId, today: TODAY, zone: "UTC", widgets: widgets.map((w) => ({ config: {}, ...w })) }))).widgets;
const layoutResult = z.object({ source: z.string(), fallbackSource: z.string(), layout: z.object({ widgets: z.array(z.object({ id: z.string(), kind: z.string(), config: z.looseObject({}) })) }) });
const activity = z.object({ items: z.array(z.looseObject({ pageId: z.string(), icon: z.string() })) });
const tasksResult = z.object({ items: z.array(z.looseObject({ text: z.string(), canEdit: z.boolean(), source: z.string(), pageId: z.string(), rowId: z.string().nullable(), index: z.number(), key: z.string() })) });
const save = async (user: Identity, layout: ReturnType<typeof S.defaultLayout>, scope = "workspace", workspaceId = wid) => layoutResult.parse(await command(user, { action: "home.save", workspaceId, scope, layout }));

test("the default layout is the start page as it was", async () => {
  const layout = S.defaultLayout();
  assert.equal(layout.version, S.LAYOUT_VERSION);
  assert.deepEqual(layout.widgets.map((w) => w.kind), ["greeting", "recent", "recent", "quick", "pages"]);
  assert.ok(S.layoutSchema.safeParse(layout).success);
  assert.equal((await homeLayout(owner, wid)).source, "builtin");
  assert.equal((await bootstrap(owner, wid)).home?.source, "builtin");
});

test("parseLayout repairs and migrates instead of failing", () => {
  // Version 0: a plain list of widgets.
  const v0 = S.parseLayout([{ id: "t", kind: "tasks", size: "m", config: { filter: "today" } }]);
  assert.equal(v0.version, 1);
  assert.equal(v0.widgets[0].kind, "tasks");
  // Unknown kinds go, broken settings fall back one by one, ids stay unique.
  const repaired = S.parseLayout({
    version: 1,
    widgets: [
      { id: "x", kind: "teleporter", size: "s", config: {} },
      { id: "a", kind: "tasks", size: "huge", config: { filter: "someday", max: 4 } },
      { id: "a", kind: "notes", size: "s", config: { text: "hi" } },
    ],
    appearance: { density: "compact", background: "lava", header: { type: "color", value: "red" } },
  });
  assert.deepEqual(repaired.widgets.map((w) => w.kind), ["tasks", "notes"]);
  assert.equal(repaired.widgets[0].size, "m");
  assert.deepEqual(repaired.widgets[0].config, { source: "mine", filter: "due", max: 4 });
  assert.notEqual(repaired.widgets[0].id, repaired.widgets[1].id);
  assert.equal(repaired.appearance.density, "compact");
  assert.equal(repaired.appearance.background, "none");
  assert.equal(repaired.appearance.header.type, "none");
  // A newer version or garbage: the default.
  assert.equal(S.parseLayout({ version: 99, widgets: [] }).widgets.length, 5);
  assert.equal(S.parseLayout("{not json").widgets.length, 5);
});

test("the strict schema refuses what the editor never sends", () => {
  const ok = S.defaultLayout();
  const bad = (layout: typeof ok) => !S.layoutSchema.safeParse(layout).success;
  assert.ok(bad({ ...ok, widgets: [{ id: "l", kind: "links", size: "s", config: { links: [{ title: "x", url: "javascript:alert(1)" }] } }] }));
  assert.ok(bad({ ...ok, appearance: { ...ok.appearance, header: { type: "image", value: "https://evil.example/x.png", position: 50 } } }));
  assert.ok(bad({ ...ok, appearance: { ...ok.appearance, icon: "<script>" } }));
  assert.ok(bad({ ...ok, widgets: Array.from({ length: S.MAX_HOME_WIDGETS + 1 }, (_, i) => S.makeWidget("notes", `n${i}`)) }));
  assert.ok(!bad({ ...ok, widgets: [S.makeWidget("links", "l", { links: [{ title: "Docs", url: "https://flowplan.org" }, { title: "", url: "mailto:a@b.c" }] })] }));
});

test("layouts per workspace, a personal default, a team default; reset goes back one step", async () => {
  const mine = { ...S.defaultLayout(), widgets: [S.makeWidget("tasks", "t1"), S.makeWidget("notes", "n1")] };
  let state = await save(member, mine);
  assert.equal(state.source, "workspace");
  assert.deepEqual(state.layout.widgets.map((w) => w.id), ["t1", "n1"]);
  assert.equal(state.fallbackSource, "builtin");
  // Another member is not affected.
  assert.equal((await homeLayout(owner, wid)).source, "builtin");
  // Only owners set the team default; members see it once they reset.
  await assert.rejects(async () => await command(member, { action: "home.default", workspaceId: wid, layout: mine }));
  await command(owner, { action: "home.default", workspaceId: wid, layout: { ...S.defaultLayout(), widgets: [S.makeWidget("calendar", "c1"), S.makeWidget("notes", "secret", { text: "owner's note" })] } });
  assert.equal((await homeLayout(member, wid)).source, "workspace");
  state = layoutResult.parse(await command(member, { action: "home.reset", workspaceId: wid }));
  assert.equal(state.source, "team");
  assert.deepEqual(state.layout.widgets.map((w) => w.kind), ["calendar", "notes"]);
  // Notes never travel with a team default.
  assert.equal(z.object({ text: z.string() }).parse(state.layout.widgets[1].config).text, "");
  // The personal default wins over the team default.
  state = await save(member, mine, "personal");
  assert.equal(state.source, "personal");
  assert.equal(state.fallbackSource, "team");
  assert.equal((await homeLayout(member, wid)).source, "personal");
  state = layoutResult.parse(await command(member, { action: "home.reset", workspaceId: wid }));
  assert.equal(state.source, "team");
  await command(owner, { action: "home.default", workspaceId: wid, layout: null });
  assert.equal((await homeLayout(member, wid)).source, "builtin");
  // Not a member: nothing to save.
  await assert.rejects(async () => await command(stranger, { action: "home.save", workspaceId: wid, scope: "workspace", layout: mine }));
});

test("notes save on their own; the layout stays small", async () => {
  await save(owner, { ...S.defaultLayout(), widgets: [S.makeWidget("notes", "pad"), S.makeWidget("tasks", "t")] });
  await command(owner, { action: "home.note", workspaceId: wid, widgetId: "pad", text: "Buy milk" });
  const state = await homeLayout(owner, wid);
  assert.equal(z.object({ text: z.string() }).parse(state.layout.widgets[0].config).text, "Buy milk");
  assert.equal(state.layout.widgets[1].kind, "tasks");
  await assert.rejects(async () => await command(owner, { action: "home.note", workspaceId: wid, widgetId: "t", text: "x" }));
  await assert.rejects(async () => await command(owner, { action: "home.note", workspaceId: wid, widgetId: "pad", text: "x".repeat(S.MAX_NOTE_LENGTH + 1) }));
  // Leaving the workspace removes the layout for it.
  await run("DELETE FROM members WHERE workspace_id=? AND user_id=?", wid, member.id);
  assert.equal(await one("SELECT 1 x FROM home_layouts WHERE user_id=? AND workspace_id=?", member.id, wid), undefined);
  await run("INSERT INTO members VALUES(?,?,?)", wid, member.id, "editor");
});

test("widget data stays in the workspace and follows permissions", async () => {
  const doc = await page(owner, wid, sid, "Plan");
  const generation = String((await one<{ generation: string }>("SELECT generation FROM documents WHERE page_id=?", doc))!.generation);
  await command(owner, {
    action: "document.sync",
    workspaceId: wid,
    pageId: doc,
    generation,
    update: Buffer.from(htmlState(`<p>Intro text</p><ul data-type="taskList"><li data-type="taskItem" data-checked="false" data-due="2020-01-01"><p>Old task</p></li></ul>`)).toString("base64"),
  });
  const [tasks] = await data(owner, [{ id: "t", kind: "tasks" }]);
  assert.equal(tasks.ok, true);
  const items = tasksResult.parse(tasks.data).items;
  assert.equal(items[0].text, "Old task");
  assert.equal(items[0].canEdit, true);
  // A page of another workspace: not here, even when named in the layout.
  const foreign = await page(stranger, otherWid, otherSid, "Foreign");
  const [pinned] = await data(owner, [{ id: "p", kind: "pinned", config: { pageId: foreign } }]);
  assert.equal(pinned.ok, false);
  assert.equal(pinned.status, 404);
  // Strangers get no data for a workspace they are not in.
  await assert.rejects(async () => await data(stranger, [{ id: "t", kind: "tasks" }]));
  // A private page of the owner stays out of the member's activity.
  const privateSpace = createdResult(await command(owner, { action: "space.create", workspaceId: wid, name: "Private", private: true })).id;
  const secret = await page(owner, wid, privateSpace, "Salary review");
  await command(owner, { action: "page.update", pageId: secret, patch: { title: "Salary review 2" } });
  await run("INSERT INTO page_edits(page_id,user_id,at) VALUES(?,?,?) ON CONFLICT DO NOTHING", secret, owner.id, Date.now());
  const ownerActivity = activity.parse((await data(owner, [{ id: "a", kind: "activity" }]))[0].data).items;
  const memberActivity = activity.parse((await data(member, [{ id: "a", kind: "activity" }]))[0].data).items;
  assert.ok(ownerActivity.some((i) => i.pageId === secret));
  assert.ok(!memberActivity.some((i) => i.pageId === secret));
  const [pinnedSecret] = await data(member, [{ id: "p", kind: "pinned", config: { pageId: secret } }]);
  assert.equal(pinnedSecret.ok, false);
  // The pinned page shows its text to who may read it.
  const [preview] = await data(member, [{ id: "p", kind: "pinned", config: { pageId: doc } }]);
  assert.match(z.object({ excerpt: z.string() }).parse(preview.data).excerpt, /Intro text/);
  // Statistics of the week count only readable pages.
  const stats = z.object({ pagesEdited: z.number() }).parse((await data(member, [{ id: "s", kind: "stats" }]))[0].data);
  assert.equal(Number.isFinite(stats.pagesEdited), true);
  // The instance status is for administrators only.
  assert.equal((await data(owner, [{ id: "i", kind: "instance" }]))[0].status, 403);
  // Options list only this workspace's calendars and databases.
  assert.ok(Array.isArray(z.object({ calendars: z.array(z.json()) }).parse((await homeOptions(owner, { workspaceId: wid, kind: "calendar" }))).calendars));
  await assert.rejects(async () => await homeOptions(owner, { workspaceId: wid, kind: "database", pageId: foreign }));
});

test("ticking off a task and writing into the journal from the start page", async () => {
  const [before] = await data(owner, [{ id: "t", kind: "tasks", config: { filter: "open" } }]);
  const task = tasksResult.parse(before.data).items[0];
  await withContentLocale("en", () => homeAction(owner, { action: "task.complete", ...task, done: true }));
  const [after] = await data(owner, [{ id: "t", kind: "tasks", config: { filter: "open" } }]);
  assert.equal(tasksResult.parse(after.data).items.length, 0);
  // Other actions are refused.
  await assert.rejects(() => homeAction(owner, { action: "capture.upload" }));

  const journal = await page(owner, wid, sid, "Diary", "journal");
  await homeAction(owner, { action: "journal.note", journalId: journal, today: TODAY, text: "First line\nsecond line" });
  const [entry] = await data(owner, [{ id: "j", kind: "journal", config: { journalId: journal } }]);
  const shown = z.object({ journal: z.object({ written: z.boolean(), excerpt: z.string() }) }).parse(entry.data).journal;
  assert.equal(shown.written, true);
  assert.match(shown.excerpt, /First line/);
  // Behind a PIN: no excerpt, no writing.
  await command(owner, { action: "journal.lock", pageId: journal, pin: "482915" });
  await run("DELETE FROM journal_unlocks WHERE page_id=?", journal);
  const [locked] = await data(owner, [{ id: "j", kind: "journal", config: { journalId: journal } }]);
  const lockedJournal = z.object({ journal: z.object({ locked: z.boolean(), excerpt: z.string().optional() }) }).parse(locked.data).journal;
  assert.equal(lockedJournal.locked, true);
  assert.ok(!lockedJournal.excerpt);
  await assert.rejects(() => homeAction(owner, { action: "journal.note", journalId: journal, today: TODAY, text: "sneaky" }));
});

// The Agenda widget's "Month" display (#1495): the entries of the month
// asked for, their counts per day, from the same sources and permissions
// as the list – a calendar in a private space stays the owner's.
test("the agenda's month: one month's entries and marks, within the permissions", async () => {
  const { database } = await import("../modules/api/api");
  const calendarIn = async (spaceId: string, title: string) => {
    const pageId = createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId, kind: "database", title })).id;
    const current = await database(pageId);
    await command(owner, {
      action: "database.update",
      pageId,
      version: current.version,
      fields: [
        { id: "title", name: "Title", type: "text" },
        { id: "when", name: "When", type: "date" },
      ],
      views: [{ id: "cal", name: "Calendar", type: "calendar", filters: [], sorts: [], dateField: "when" }],
    });
    return pageId;
  };
  const team = await calendarIn(sid, "Team calendar");
  for (const [title, when] of [
    ["Kick-off", "2031-03-03"],
    ["Review", "2031-03-03"],
    ["Offsite", "2031-03-20"],
    ["April fool", "2031-04-01"],
    ["February", "2031-02-28"],
  ])
    await command(owner, { action: "row.create", pageId: team, cells: { title, when } });
  const privateSpace = createdResult(await command(owner, { action: "space.create", workspaceId: wid, name: "Private calendar", private: true })).id;
  const mine = await calendarIn(privateSpace, "Private calendar");
  await command(owner, { action: "row.create", pageId: mine, cells: { title: "Doctor", when: "2031-03-10" } });

  const monthResult = z.object({
    display: z.literal("month"),
    month: z.string(),
    from: z.string(),
    to: z.string(),
    items: z.array(z.looseObject({ title: z.string(), day: z.string(), url: z.string().optional() })),
    counts: z.record(z.string(), z.number()),
    total: z.number(),
  });
  const month = async (user: Identity, config: WidgetConfigInput) => {
    const [result] = await data(user, [{ id: "m", kind: "calendar", config: { display: "month", tasks: false, ...config } }]);
    assert.equal(result.ok, true, result.error);
    return monthResult.parse(result.data);
  };
  const sources = [
    { pageId: team, viewId: "cal" },
    { pageId: mine, viewId: "cal" },
  ];
  const march = await month(owner, { month: "2031-03", sources });
  assert.equal(march.display, "month");
  assert.equal(march.from, "2031-03-01");
  assert.equal(march.to, "2031-03-31");
  assert.deepEqual(march.counts, { "2031-03-03": 2, "2031-03-10": 1, "2031-03-20": 1 });
  assert.deepEqual(march.items.map((i) => i.title).sort(), ["Doctor", "Kick-off", "Offsite", "Review"]);
  assert.ok(march.items.every((i) => i.url?.includes(i.title === "Doctor" ? mine : team)));
  // Another month: only its own entries.
  assert.deepEqual((await month(owner, { month: "2031-04", sources })).items.map((i) => i.title), ["April fool"]);
  // The member sees the team's calendar, not the owner's private one.
  const theirs = await month(member, { month: "2031-03", sources });
  assert.deepEqual(theirs.counts, { "2031-03-03": 2, "2031-03-20": 1 });
  assert.ok(!theirs.items.some((i) => i.title === "Doctor"));
  // No month given: the month of today; a broken one is refused.
  assert.equal((await month(owner, { sources })).month, TODAY.slice(0, 7));
  const [broken] = await data(owner, [{ id: "m", kind: "calendar", config: { display: "month", month: "2031-13" } }]);
  assert.equal(broken.ok, false);
  assert.equal(broken.status, 400);
  // The list display is unchanged by it.
  const [list] = await data(owner, [{ id: "l", kind: "calendar", config: { sources } }]);
  assert.equal(z.looseObject({}).parse(list.data).display, undefined);
});

test("activity: records newest first with their title, who changed them and when", async () => {
  const contacts = await page(owner, wid, sid, "Contacts", "database");
  const fields = z.array(z.object({ id: z.string() })).parse(JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", contacts))!.fields));
  const older = id(),
    newer = id();
  await run("INSERT INTO rows(id,page_id,cells,updated_at,updated_by) VALUES(?,?,?,?,?)", older, contacts, JSON.stringify({ [fields[0].id]: "Ada" }), "2099-01-01 10:00:00", owner.id);
  await run("INSERT INTO rows(id,page_id,cells,updated_at,updated_by) VALUES(?,?,?,?,?)", newer, contacts, JSON.stringify({ [fields[0].id]: "Grace" }), "2099-01-02 10:00:00", member.id);
  const items = activity.parse((await data(owner, [{ id: "a", kind: "activity", config: { max: 3 } }]))[0].data).items;
  assert.deepEqual(items.slice(0, 2), [
    { type: "record", pageId: contacts, rowId: newer, title: "Grace", page: "Contacts", icon: items[0].icon, by: "home-member", mine: false, at: Date.parse("2099-01-02T10:00:00Z") },
    { type: "record", pageId: contacts, rowId: older, title: "Ada", page: "Contacts", icon: items[1].icon, by: "home-owner", mine: true, at: Date.parse("2099-01-01T10:00:00Z") },
  ]);
});
