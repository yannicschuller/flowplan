import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";

// The personal start page: layout schema and its migration, where a layout
// comes from (workspace, personal default, team default, built-in), and
// what the widgets' data shows to whom (lib/home-layout.ts, lib/home-widgets.ts).
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-home-"));
const { id, one, run } = await import("../lib/db");
const { command, bootstrap } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { htmlState } = await import("../lib/document-server");
const { withContentLocale } = await import("../lib/content-locale");
const S = await import("../lib/home-layout-schema");
const { homeLayout } = await import("../lib/home-layout");
const { homeData, homeAction, homeOptions } = await import("../lib/home-widgets");

const TODAY = new Date().toISOString().slice(0, 10);
async function account(name: string, isAdmin = false) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin, disabled: 0, created_at: "" } as Identity;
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
  ((await command(user, { action: "page.create", workspaceId: w, spaceId: s, title, kind })) as { id: string }).id;
const data = async (user: Identity, widgets: { id: string; kind: string; config?: Record<string, unknown> }[], workspaceId = wid) =>
  (await withContentLocale("en", async () => await homeData(user, { workspaceId, today: TODAY, zone: "UTC", widgets: widgets.map((w) => ({ config: {}, ...w })) }))).widgets as unknown as Result[];
type Result = { ok: boolean; status?: number; error?: string; data?: unknown };
const save = async (user: Identity, layout: unknown, scope = "workspace", workspaceId = wid) => (await command(user, { action: "home.save", workspaceId, scope, layout })) as Awaited<ReturnType<typeof homeLayout>>;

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
  const bad = (layout: unknown) => !S.layoutSchema.safeParse(layout).success;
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
  state = (await command(member, { action: "home.reset", workspaceId: wid })) as typeof state;
  assert.equal(state.source, "team");
  assert.deepEqual(state.layout.widgets.map((w) => w.kind), ["calendar", "notes"]);
  // Notes never travel with a team default.
  assert.equal((state.layout.widgets[1].config as { text: string }).text, "");
  // The personal default wins over the team default.
  state = await save(member, mine, "personal");
  assert.equal(state.source, "personal");
  assert.equal(state.fallbackSource, "team");
  assert.equal((await homeLayout(member, wid)).source, "personal");
  state = (await command(member, { action: "home.reset", workspaceId: wid })) as typeof state;
  assert.equal(state.source, "team");
  await command(owner, { action: "home.default", workspaceId: wid, layout: null });
  assert.equal((await homeLayout(member, wid)).source, "builtin");
  // Not a member: nothing to save.
  await assert.rejects(async () => await save(stranger, mine));
});

test("notes save on their own; the layout stays small", async () => {
  await save(owner, { ...S.defaultLayout(), widgets: [S.makeWidget("notes", "pad"), S.makeWidget("tasks", "t")] });
  await command(owner, { action: "home.note", workspaceId: wid, widgetId: "pad", text: "Buy milk" });
  const state = await homeLayout(owner, wid);
  assert.equal((state.layout.widgets[0].config as { text: string }).text, "Buy milk");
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
  const items = (tasks as { data: { items: { text: string; canEdit: boolean; key: string; index: number }[] } }).data.items;
  assert.equal(items[0].text, "Old task");
  assert.equal(items[0].canEdit, true);
  // A page of another workspace: not here, even when named in the layout.
  const foreign = await page(stranger, otherWid, otherSid, "Foreign");
  const [pinned] = await data(owner, [{ id: "p", kind: "pinned", config: { pageId: foreign } }]);
  assert.equal(pinned.ok, false);
  assert.equal((pinned as { status: number }).status, 404);
  // Strangers get no data for a workspace they are not in.
  await assert.rejects(async () => await data(stranger, [{ id: "t", kind: "tasks" }]));
  // A private page of the owner stays out of the member's activity.
  const privateSpace = ((await command(owner, { action: "space.create", workspaceId: wid, name: "Private", private: true })) as { id: string }).id;
  const secret = await page(owner, wid, privateSpace, "Salary review");
  await command(owner, { action: "page.update", pageId: secret, patch: { title: "Salary review 2" } });
  await run("INSERT INTO page_edits(page_id,user_id,at) VALUES(?,?,?) ON CONFLICT DO NOTHING", secret, owner.id, Date.now());
  const ownerActivity = ((await data(owner, [{ id: "a", kind: "activity" }]))[0] as { data: { items: { pageId: string }[] } }).data.items;
  const memberActivity = ((await data(member, [{ id: "a", kind: "activity" }]))[0] as { data: { items: { pageId: string }[] } }).data.items;
  assert.ok(ownerActivity.some((i) => i.pageId === secret));
  assert.ok(!memberActivity.some((i) => i.pageId === secret));
  const [pinnedSecret] = await data(member, [{ id: "p", kind: "pinned", config: { pageId: secret } }]);
  assert.equal(pinnedSecret.ok, false);
  // The pinned page shows its text to who may read it.
  const [preview] = await data(member, [{ id: "p", kind: "pinned", config: { pageId: doc } }]);
  assert.match((preview as { data: { excerpt: string } }).data.excerpt, /Intro text/);
  // Statistics of the week count only readable pages.
  const stats = ((await data(member, [{ id: "s", kind: "stats" }]))[0] as { data: Record<string, number> }).data;
  assert.equal(typeof stats.pagesEdited, "number");
  // The instance status is for administrators only.
  assert.equal(((await data(owner, [{ id: "i", kind: "instance" }]))[0] as { status: number }).status, 403);
  // Options list only this workspace's calendars and databases.
  assert.ok(Array.isArray(((await homeOptions(owner, { workspaceId: wid, kind: "calendar" })) as { calendars: unknown[] }).calendars));
  await assert.rejects(async () => await homeOptions(owner, { workspaceId: wid, kind: "database", pageId: foreign }));
});

test("the property below the names of the workspace's pages (#2121): a stored choice, values of readable pages only", async () => {
  const propertyId = id();
  // Old layouts have none; a broken one falls back to none, the space stays.
  assert.deepEqual(S.parseLayout([{ id: "p", kind: "pages", size: "s", config: { spaceId: sid } }]).widgets[0].config, { spaceId: sid });
  assert.deepEqual(S.parseLayout([{ id: "p", kind: "pages", size: "s", config: { spaceId: sid, propertyId: "x" } }]).widgets[0].config, { spaceId: sid });
  assert.deepEqual(S.makeWidget("pages", "p").config, {});
  assert.equal(S.asksForData(S.makeWidget("pages", "p")), false);
  assert.equal(S.asksForData(S.makeWidget("pages", "p", { propertyId })), true);
  assert.equal(S.asksForData(S.makeWidget("tasks", "t")), true);
  assert.equal(S.asksForData(S.makeWidget("notes", "n")), false);

  const act = async (user: Identity, input: Record<string, unknown>) => ((await command(user, { workspaceId: wid, ...input })) as { id: string }).id;
  const own = await act(owner, { action: "space.create", name: "Closed", private: true });
  const description = await act(owner, { action: "property.save", name: "Description", type: "text" });
  const ownOnly = await act(owner, { action: "property.save", name: "Closed note", type: "text", spaceId: own });
  const shown = await page(owner, wid, sid, "Macro Geography");
  const empty = await page(owner, wid, sid, "Regions");
  const secret = await page(owner, wid, own, "Salaries");
  const child = await act(owner, { action: "page.create", spaceId: sid, parentId: shown, title: "Below", kind: "document" });
  const set = async (pageId: string, values: Record<string, unknown>) => await command(owner, { action: "page.properties", pageId, values });
  await set(shown, { [description]: "Worlds, Continents" });
  await set(child, { [description]: "not a top-level page" });
  await set(secret, { [description]: "zebrasecret", [ownOnly]: "zebrasecret too" });
  const values = async (user: Identity, config: Record<string, unknown>, workspaceId = wid) => {
    const [result] = await data(user, [{ id: "p", kind: "pages", config }], workspaceId);
    assert.equal(result.ok, true);
    return (result.data as { values: Record<string, unknown> }).values;
  };
  assert.deepEqual(await values(owner, { propertyId: description }), { [shown]: "Worlds, Continents", [secret]: "zebrasecret" });
  assert.deepEqual(await values(owner, { propertyId: description, spaceId: own }), { [secret]: "zebrasecret" });
  assert.deepEqual(await values(owner, { propertyId: ownOnly }), { [secret]: "zebrasecret too" });
  // The member reads neither the page nor the property of the closed space.
  for (const config of [{ propertyId: description }, { propertyId: description, spaceId: own }, { propertyId: ownOnly }, { propertyId: ownOnly, spaceId: own }])
    assert.ok(!JSON.stringify(await values(member, config)).includes("zebra"), JSON.stringify(config));
  assert.deepEqual(await values(member, { propertyId: description }), { [shown]: "Worlds, Continents" });
  assert.equal((await values(member, { propertyId: description }))[empty], undefined);
  // None chosen, another workspace's layout, not a member, a broken id.
  assert.deepEqual(await values(member, {}), {});
  assert.deepEqual(await values(stranger, { propertyId: description }, otherWid), {});
  await assert.rejects(async () => await data(stranger, [{ id: "p", kind: "pages", config: { propertyId: description } }]));
  assert.equal((await data(member, [{ id: "p", kind: "pages", config: { propertyId: "x" } }]))[0].ok, false);
  // Long texts are cut, in the trash nothing is shown.
  await set(shown, { [description]: "word ".repeat(200) });
  assert.ok(String((await values(member, { propertyId: description }))[shown]).length <= 300);
  await command(owner, { action: "page.delete", pageId: shown });
  assert.deepEqual(await values(member, { propertyId: description }), {});
  // A deleted property: no values, no error, the layout stays valid.
  await command(owner, { action: "property.delete", workspaceId: wid, propertyId: description });
  assert.deepEqual(await values(owner, { propertyId: description }), {});
  const state = await save(owner, { ...S.defaultLayout(), widgets: [S.makeWidget("pages", "p", { propertyId: description })] });
  assert.deepEqual(state.layout.widgets[0].config, { propertyId: description });
});

test("ticking off a task and writing into the journal from the start page", async () => {
  const [before] = await data(owner, [{ id: "t", kind: "tasks", config: { filter: "open" } }]);
  const task = (before as { data: { items: { source: string; pageId: string; rowId: string | null; index: number; key: string }[] } }).data.items[0];
  await withContentLocale("en", () => homeAction(owner, { action: "task.complete", ...task, done: true }));
  const [after] = await data(owner, [{ id: "t", kind: "tasks", config: { filter: "open" } }]);
  assert.equal((after as { data: { items: unknown[] } }).data.items.length, 0);
  // Other actions are refused.
  await assert.rejects(() => homeAction(owner, { action: "capture.upload" }));

  const journal = await page(owner, wid, sid, "Diary", "journal");
  await homeAction(owner, { action: "journal.note", journalId: journal, today: TODAY, text: "First line\nsecond line" });
  const [entry] = await data(owner, [{ id: "j", kind: "journal", config: { journalId: journal } }]);
  const shown = (entry as { data: { journal: { written: boolean; excerpt: string } } }).data.journal;
  assert.equal(shown.written, true);
  assert.match(shown.excerpt, /First line/);
  // Behind a PIN: no excerpt, no writing.
  await command(owner, { action: "journal.lock", pageId: journal, pin: "482915" });
  await run("DELETE FROM journal_unlocks WHERE page_id=?", journal);
  const [locked] = await data(owner, [{ id: "j", kind: "journal", config: { journalId: journal } }]);
  const lockedJournal = (locked as { data: { journal: Record<string, unknown> } }).data.journal;
  assert.equal(lockedJournal.locked, true);
  assert.ok(!lockedJournal.excerpt);
  await assert.rejects(() => homeAction(owner, { action: "journal.note", journalId: journal, today: TODAY, text: "sneaky" }));
});

// The Agenda widget's "Month" display (#1495): the entries of the month
// asked for, their counts per day, from the same sources and permissions
// as the list – a calendar in a private space stays the owner's.
test("the agenda's month: one month's entries and marks, within the permissions", async () => {
  const { database } = await import("../lib/api");
  const calendarIn = async (spaceId: string, title: string) => {
    const pageId = ((await command(owner, { action: "page.create", workspaceId: wid, spaceId, kind: "database", title })) as { id: string }).id;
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
  const privateSpace = ((await command(owner, { action: "space.create", workspaceId: wid, name: "Private calendar", private: true })) as { id: string }).id;
  const mine = await calendarIn(privateSpace, "Private calendar");
  await command(owner, { action: "row.create", pageId: mine, cells: { title: "Doctor", when: "2031-03-10" } });

  type Month = { display: string; month: string; from: string; to: string; items: { title: string; day: string; url?: string }[]; counts: Record<string, number>; total: number };
  const month = async (user: Identity, config: Record<string, unknown>) => {
    const [result] = await data(user, [{ id: "m", kind: "calendar", config: { display: "month", tasks: false, ...config } }]);
    assert.equal(result.ok, true, result.error);
    return result.data as Month;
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
  // Calendars that are gone take none of the ten places (#2081): the views
  // here were deleted.
  const gone = Array.from({ length: 12 }, (_, i) => ({ pageId: mine, viewId: `gone-${i}` }));
  assert.deepEqual((await month(owner, { month: "2031-04", sources: [...gone, ...sources] })).items.map((i) => i.title), ["April fool"]);
  // Nor those the person cannot read.
  const hidden = Array.from({ length: 12 }, () => ({ pageId: mine, viewId: "cal" }));
  assert.deepEqual((await month(member, { month: "2031-04", sources: [...hidden, ...sources] })).items.map((i) => i.title), ["April fool"]);
  // The list display is unchanged by it.
  const [list] = await data(owner, [{ id: "l", kind: "calendar", config: { sources } }]);
  assert.equal((list.data as { display?: string }).display, undefined);
});
