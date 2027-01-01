import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity, Page } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-activity-"));
const { run, id, all, one } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { command, bootstrap, pageData } = await import("../lib/api");
const { htmlState } = await import("../lib/document-server");
const { withActivity, visitPage, pageReaders } = await import("../lib/page-activity");
const { withReadMemo } = await import("../lib/read-memo");
const { statementsOf } = await import("./helpers/statement-log");

const person = async (name: string) => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
};
const anna = await person("Anna");
const ben = await person("Ben");
const wid = await createWorkspace(anna.id, "Team");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
const space = (await bootstrap(anna, wid)).spaces[0].id;
const pageId = (
  (await command(anna, { action: "page.create", workspaceId: wid, spaceId: space, title: "Plan", kind: "document" })) as { id: string }
).id;
const open = async (user: Identity) =>
  (await withActivity(user, (await pageData(user, pageId)) as Parameters<typeof withActivity>[1])) as Awaited<ReturnType<typeof withActivity>> & {
    sinceVisit: { editors: string[]; changes: { type: string }[] | null } | null;
    readers: { name: string; current: boolean; self: boolean }[];
    following: boolean;
  };
const sync = async (user: Identity, html: string) => {
  const generation = String((await one<{ generation: string }>("SELECT generation FROM documents WHERE page_id=?", pageId))!.generation);
  await run("UPDATE documents SET state=NULL,html='' WHERE page_id=?", pageId);
  await command(user, {
    action: "document.sync",
    workspaceId: wid,
    pageId,
    generation,
    update: Buffer.from(htmlState(html)).toString("base64"),
  });
};
const changeNotes = async (user: Identity) =>
  await all<{ body: string; read_at: string | null }>(
    "SELECT body,read_at FROM notifications WHERE user_id=? AND kind='change'",
    user.id,
  );

test("the creator follows the page; others choose to", async () => {
  assert.equal((await open(anna)).following, true);
  assert.equal((await open(ben)).following, false);
  await command(ben, { action: "page.follow", pageId, follow: true });
  assert.equal((await open(ben)).following, true);
});

test("followers get one notification per page until they look again", async () => {
  await sync(anna, "<p>Erster Absatz</p><p>Zweiter Absatz</p>");
  assert.equal((await changeNotes(ben)).length, 1);
  assert.match((await changeNotes(ben))[0].body, /Anna hat „Plan“ geändert/);
  // More changes while the notification is unread: still one.
  await run("UPDATE page_edits SET at=at-120000");
  await sync(anna, "<p>Erster Absatz</p><p>Zweiter Absatz geändert</p>");
  assert.equal((await changeNotes(ben)).length, 1);
  // The editor is not told about their own change.
  assert.equal((await changeNotes(anna)).length, 0);
});

test("opening shows what changed since the last visit and marks it read", async () => {
  // Ben opened the page earlier (before Anna's last change).
  await run("UPDATE page_visits SET seen_at=seen_at-600000, html=? WHERE user_id=?", "<p>Erster Absatz</p><p>Zweiter Absatz</p>", ben.id);
  await run("UPDATE page_edits SET at=? WHERE user_id=?", Date.now(), anna.id);
  const first = await open(ben);
  assert.deepEqual(first.sinceVisit?.editors, ["Anna"]);
  assert.ok(first.sinceVisit?.changes?.some((c) => c.type === "changed"));
  assert.ok((await changeNotes(ben)).every((n) => n.read_at), "notification answered");
  // The second look has nothing new.
  assert.equal((await open(ben)).sinceVisit, null);
});

test("readers show who opened the page and whether they saw the latest state", async () => {
  const readers = (await open(anna)).readers;
  const benReader = readers.find((r) => r.name === "Ben")!;
  assert.equal(benReader.self, false);
  assert.equal(benReader.current, true);
  await run("UPDATE page_edits SET at=? WHERE user_id=?", Date.now() + 60_000, anna.id);
  assert.equal((await open(anna)).readers.find((r) => r.name === "Ben")!.current, false);
  // Recently viewed pages on the start page.
  const visits = ((await bootstrap(ben, wid)) as { recentVisits: { pageId: string }[] }).recentVisits;
  assert.equal(visits[0].pageId, pageId);
});

test("unfollowing stops notifications", async () => {
  await command(ben, { action: "page.follow", pageId, follow: false });
  await run("DELETE FROM notifications");
  await run("UPDATE page_edits SET at=at-120000");
  await sync(anna, "<p>Noch einmal</p>");
  assert.equal((await changeNotes(ben)).length, 0);
});

test("changed records since the last visit count only records the person may see (#508)", async () => {
  const db = ((await command(anna, { action: "page.create", workspaceId: wid, spaceId: space, title: "Fälle", kind: "database" })) as { id: string }).id;
  const since = async (user: Identity) =>
    await visitPage(user, (await one<Page>("SELECT * FROM pages WHERE id=?", db))!, null);
  await since(ben);
  await run("UPDATE page_visits SET seen_at=? WHERE user_id=? AND page_id=?", Date.now() - 10_000, ben.id, db);
  for (let i = 0; i < 3; i++) {
    const rowId = ((await command(anna, { action: "row.create", pageId: db, cells: { title: `privat-${i}` } })) as { id: string }).id;
    await command(anna, { action: "row.access", pageId: db, rowId, access: "private", grants: [] });
  }
  await command(anna, { action: "row.create", pageId: db, cells: { title: "offen" } });
  assert.equal((await since(ben))!.rows, 1);
});

test("an unchanged document's visit only moves the time; a changed one keeps the new text", async () => {
  const page = (await one<Page>("SELECT * FROM pages WHERE id=?", pageId))!;
  const row = async () => (await one<{ seen_at: number; html: string | null }>("SELECT seen_at,html FROM page_visits WHERE user_id=? AND page_id=?", ben.id, pageId))!;
  await visitPage(ben, page, "<p>Stand A</p>");
  const first = await row();
  assert.equal(first.html, "<p>Stand A</p>");
  await new Promise((done) => setTimeout(done, 5));
  await visitPage(ben, page, "<p>Stand A</p>");
  const again = await row();
  assert.equal(again.html, "<p>Stand A</p>");
  assert.ok(again.seen_at > first.seen_at);
  await visitPage(ben, page, "<p>Stand B</p>");
  assert.equal((await row()).html, "<p>Stand B</p>");
  // Too large for a baseline: none kept, also when one was kept before.
  await visitPage(ben, page, `<p>${"x".repeat(300_001)}</p>`);
  assert.equal((await row()).html, null);
  await visitPage(ben, page, `<p>${"x".repeat(300_001)}</p>`);
  assert.equal((await row()).html, null);
});

test("who saw a page is read for everybody at once, and names exactly those who may read it", async () => {
  const boss = await person("boss");
  const wid = await createWorkspace(boss.id, "Leser");
  const team = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=? AND visibility='team' LIMIT 1", wid))!.id;
  const closed = id();
  await run("INSERT INTO spaces(id,workspace_id,name,visibility,owner_id) VALUES(?,?,?,?,?)", closed, wid, "Zu", "private", boss.id);
  const below = id();
  await run("INSERT INTO spaces(id,workspace_id,name,visibility,parent_id) VALUES(?,?,?,?,?)", below, wid, "Darunter", "team", closed);
  const make = async (spaceId: string, parentId?: string) =>
    ((await command(boss, { action: "page.create", workspaceId: wid, spaceId, title: "Seite", ...(parentId ? { parentId } : {}) })) as { id: string }).id;
  const open = await make(team);
  const parent = await make(closed);
  const hidden = await make(closed, parent);
  const nested = await make(below);
  const pages = [open, parent, hidden, nested];
  const group = id();
  await run("INSERT INTO groups(id,workspace_id,name) VALUES(?,?,?)", group, wid, "Gruppe");
  await run("INSERT INTO grants(resource_id,user_id,group_id,role,resource_kind,workspace_id) VALUES(?,?,?,?,?,?)", parent, "", group, "viewer", "page", wid);
  const visitor = async (name: string, how: { member?: boolean; guest?: boolean; group?: boolean; grant?: [string, "page" | "space"] }) => {
    const u = await person(name);
    if (how.member || how.guest) await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)", wid, u.id, "editor");
    if (how.guest) await run("INSERT INTO workspace_guests(workspace_id,user_id) VALUES(?,?)", wid, u.id);
    if (how.group) await run("INSERT INTO group_members(group_id,user_id) VALUES(?,?)", group, u.id);
    if (how.grant) await run("INSERT INTO grants(resource_id,user_id,group_id,role,resource_kind,workspace_id) VALUES(?,?,?,?,?,?)", how.grant[0], u.id, "", "viewer", how.grant[1], wid);
    for (const pageId of pages) await run("INSERT INTO page_visits(user_id,page_id,seen_at) VALUES(?,?,?)", u.id, pageId, 1);
    return u;
  };
  const people = {
    member: await visitor("r-member", { member: true }),
    guest: await visitor("r-guest", { guest: true }),
    guestOfPage: await visitor("r-guest-page", { guest: true, grant: [open, "page"] }),
    inGroup: await visitor("r-group", { member: true, group: true }),
    ofSpace: await visitor("r-space", { member: true, grant: [closed, "space"] }),
    gone: await visitor("r-gone", {}),
  };
  const inCall = await visitor("r-call", { member: true });
  const callId = id();
  await run("INSERT INTO calls(id,workspace_id,context_kind,context_id,started_by,started_at) VALUES(?,?,?,?,?,?)", callId, wid, "page", hidden, boss.id, Date.now());
  await run("INSERT INTO call_members(call_id,user_id,client_id,joined_at,seen_at) VALUES(?,?,?,?,?)", callId, inCall.id, id(), Date.now(), Date.now());
  await run("INSERT INTO call_page_shares(call_id,page_id,role,by_id,started_at) VALUES(?,?,?,?,?)", callId, hidden, "viewer", boss.id, Date.now());
  const page = async (pageId: string) => (await one<Page>("SELECT * FROM pages WHERE id=?", pageId))!;
  const { member, guestOfPage, inGroup, ofSpace } = people;
  const expected = new Map([
    [open, [member, guestOfPage, inGroup, ofSpace, inCall]],
    [parent, [inGroup, ofSpace]],
    [hidden, [inGroup, ofSpace, inCall]],
    [nested, [ofSpace]],
  ]);
  const reads = async (pageId: string) => {
    const p = await page(pageId);
    return await statementsOf(async () => await withReadMemo(() => pageReaders(boss, p)));
  };
  for (const [pageId, who] of expected) {
    const { value } = await reads(pageId);
    const names = (list: { name: string }[]) => list.map((r) => r.name).sort();
    assert.deepEqual(names(value), names(who));
    // The same answer as asking about each person alone.
    assert.deepEqual(names(await pageReaders(boss, await page(pageId))), names(who), "without a memo");
  }
  const before = (await reads(hidden)).statements.length;
  for (let i = 0; i < 10; i++) await visitor(`r-more-${i}`, { member: true, group: true });
  const after = await reads(hidden);
  assert.equal(after.value.length, 13);
  assert.equal(after.statements.length, before);
});
