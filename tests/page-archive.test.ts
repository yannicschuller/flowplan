// Archived pages, the content manager and verified pages (#806).
import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-archive-"));
const { id, run, one } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { searchWorkspace, termMatches, refreshSearchIndex, recentlyVisited } = await import("../modules/search/search-index");
const { listContent } = await import("../modules/documents/content-manager");
const { archivedPageIds } = await import("../modules/document-model/page-archive");
const { myTasks } = await import("../modules/tasks/doc-tasks");
const { processPageReviews } = await import("../modules/documents/page-review");
const { verificationOf } = await import("../modules/documents/page-verification");
const { englishMessage } = await import("../modules/i18n/i18n-errors");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@test.invalid`);
  return { id: uid, name, email: `${name}@test.invalid`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await user("owner"),
  editor = await user("editor"),
  viewer = await user("viewer");
const wid = await createWorkspace(owner.id, "Archive");
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
const act = async <Input extends { action: string }>(body: Input, who = owner) => await command(who, body);
const bulkResult = z.object({ count: z.number(), skipped: z.number().optional() });
const spaceId = (await bootstrap(owner, wid)).spaces[0].id;
const create = async (title: string, parentId?: string) =>
  createdResult(await act({ action: "page.create", workspaceId: wid, spaceId, title, ...(!!parentId && { parentId }) })).id;
const row = async (pid: string) =>
  (await one<{ archived_at: string | null; archived_by: string | null; parent_id: string | null; verified_at: string | null; verified_by: string | null }>(
    "SELECT archived_at,archived_by,parent_id,verified_at,verified_by FROM pages WHERE id=?",
    pid,
  ))!;
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

const handbook = await create("Handbuch Zebrafisch");
const chapter = await create("Kapitel Zebrafisch", handbook);
const section = await create("Abschnitt Zebrafisch", chapter);
const other = await create("Andere Seite");

test("archiving takes the sub-pages along; viewers may not; restoring brings them back together", async () => {
  await assert.rejects(async () => await act({ action: "page.archive", pageId: handbook }, viewer), /Berechtigung/);
  const archived = z.object({ archived: z.array(z.string()) }).parse(await act({ action: "page.archive", pageId: handbook }, editor));
  assert.deepEqual(new Set(archived.archived), new Set([handbook, chapter, section]));
  for (const pid of [handbook, chapter, section]) {
    const r = await row(pid);
    assert.ok(r.archived_at);
    assert.equal(r.archived_by, editor.id);
  }
  assert.equal((await row(other)).archived_at, null);
  await assert.rejects(async () => await act({ action: "page.archive", pageId: handbook }), /schon archiviert/);
  // Still readable: the page itself opens, the bootstrap carries it marked.
  const boot = await bootstrap(viewer, wid);
  assert.ok(boot.pages.find((p) => p.id === chapter)?.archived_at);
  // An audit entry per command.
  assert.ok(await one("SELECT 1 FROM audit WHERE action='page.archive' AND resource_id=?", handbook));
  await assert.rejects(async () => await act({ action: "page.unarchive", pageId: handbook }, viewer), /Berechtigung/);
  const restored = z.object({ restored: z.array(z.string()) }).parse(await act({ action: "page.unarchive", pageId: handbook }));
  assert.deepEqual(new Set(restored.restored), new Set([handbook, chapter, section]));
  for (const pid of [handbook, chapter, section]) assert.equal((await row(pid)).archived_at, null);
  assert.equal((await row(chapter)).parent_id, handbook);
  await assert.rejects(async () => await act({ action: "page.unarchive", pageId: handbook }), /nicht archiviert/);
  assert.equal(englishMessage("Die Seite ist nicht archiviert."), "The page is not archived.");
});

test("a sub-page archived on its own stays archived; restored without its parent it goes to the top of the space", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  await act({ action: "page.archive", pageId: section });
  t.mock.timers.tick(1100);
  await act({ action: "page.archive", pageId: handbook });
  await act({ action: "page.unarchive", pageId: handbook });
  assert.equal((await row(chapter)).archived_at, null);
  assert.ok((await row(section)).archived_at, "archived before, on its own");
  await act({ action: "page.unarchive", pageId: section });
  assert.equal((await row(section)).parent_id, chapter);
  // The parent archived (or in the trash) meanwhile: back at the top of the space.
  await act({ action: "page.archive", pageId: section });
  t.mock.timers.tick(1100);
  await act({ action: "page.archive", pageId: chapter });
  await act({ action: "page.unarchive", pageId: section });
  assert.equal((await row(section)).parent_id, null);
  await act({ action: "page.unarchive", pageId: chapter });
  await act({ action: "page.move", pageId: section, targetId: chapter, placement: "inside" });
  assert.equal((await row(section)).parent_id, chapter);
});

test("archived pages leave the default search, recent visits, the AI's word search and My tasks", async () => {
  await refreshSearchIndex();
  const titles = async (options: { archived?: boolean } = {}) => (await searchWorkspace(owner, wid, "Zebrafisch", options)).map((r) => r.id).sort();
  assert.deepEqual(await titles(), [handbook, chapter, section].sort());
  assert.equal((await termMatches(wid, ["zebrafisch"], { limit: 20 })).length >= 3, true);
  await run("INSERT INTO search_visits(user_id,page_id,row_id,visits,last_at) VALUES(?,?,?,?,?)", owner.id, chapter, "", "[]", Date.now());
  assert.ok((await recentlyVisited(owner, wid)).some((r) => r.id === chapter));
  await act({ action: "page.archive", pageId: handbook });
  assert.deepEqual(await titles(), []);
  assert.deepEqual(await titles({ archived: true }), [handbook, chapter, section].sort());
  // Advanced queries too.
  assert.deepEqual((await searchWorkspace(owner, wid, "title:Zebrafisch")).map((r) => r.id), []);
  assert.deepEqual((await termMatches(wid, ["zebrafisch"], { limit: 20 })).filter((r) => [handbook, chapter, section].includes(r.page_id)), []);
  assert.ok(!(await recentlyVisited(owner, wid)).some((r) => r.id === chapter));
  assert.deepEqual([...(await archivedPageIds(wid))].sort(), [handbook, chapter, section].sort());
  await act({ action: "page.unarchive", pageId: handbook });
  assert.equal((await titles()).length, 3);
});

test("tasks of archived pages leave My tasks", async () => {
  const listed = async () => (await myTasks(owner, wid)).map((t) => t.pageId);
  await run(
    "INSERT INTO doc_tasks(id,page_id,row_id,idx,text,checked,assignee,due,updated_at,workspace_id) VALUES(?,?,?,?,?,?,?,?,?,?)",
    id(),
    chapter,
    "",
    0,
    "Aufgabe",
    0,
    owner.id,
    day(1),
    Date.now(),
    wid,
  );
  assert.ok((await listed()).includes(chapter));
  await act({ action: "page.archive", pageId: chapter });
  assert.ok(!(await listed()).includes(chapter));
  await act({ action: "page.unarchive", pageId: chapter });
  assert.ok((await listed()).includes(chapter));
});

test("pages.bulk archives a selection page by page, skipping what the person may not change", async () => {
  const locked = await create("Nur für den Besitzer");
  await run("INSERT INTO grants(resource_id,user_id,role,resource_kind,workspace_id) VALUES(?,?,?,?,?)", locked, editor.id, "viewer", "page", wid);
  const result = bulkResult.parse(await act({ action: "pages.bulk", workspaceId: wid, operation: "archive", pageIds: [handbook, chapter, other, locked] }, editor));
  assert.equal(result.count, 2, "handbook (with chapter) and other");
  assert.equal(result.skipped, 1);
  assert.ok((await row(chapter)).archived_at);
  assert.equal((await row(locked)).archived_at, null);
  const back = bulkResult.parse(await act({ action: "pages.bulk", workspaceId: wid, operation: "unarchive", pageIds: [handbook, other] }, editor));
  assert.equal(back.count, 2);
  assert.equal((await row(chapter)).archived_at, null);
  // Owner and review date for many pages at once.
  const set = bulkResult.parse(await act({ action: "pages.bulk", workspaceId: wid, operation: "owner", pageIds: [handbook, other], ownerId: editor.id }));
  assert.equal(set.count, 2);
  await act({ action: "pages.bulk", workspaceId: wid, operation: "review", pageIds: [handbook, other], reviewAt: day(-3) });
  assert.equal((await one<{ review_at: string }>("SELECT review_at FROM pages WHERE id=?", other))!.review_at, day(-3));
  await assert.rejects(async () => await act({ action: "pages.bulk", workspaceId: wid, operation: "owner", pageIds: [other], ownerId: id() }), /Mitglied/);
});

test("the content manager: filters, permissions and pagination", async () => {
  // Overdue: the two pages given a past review date above.
  const overdue = await listContent(owner, { workspaceId: wid, filter: "overdue" });
  assert.deepEqual(overdue.items.map((i) => i.id).sort(), [handbook, other].sort());
  assert.equal(overdue.items[0].ownerName, "editor");
  // Unowned: pages without one (not the two with the editor).
  const unowned = await listContent(owner, { workspaceId: wid, spaceId, filter: "unowned" });
  assert.ok(unowned.items.some((i) => i.id === chapter));
  assert.ok(!unowned.items.some((i) => i.id === other));
  // The owner left the workspace: unowned again.
  await run("DELETE FROM members WHERE workspace_id=? AND user_id=?", wid, editor.id);
  const left = await listContent(owner, { workspaceId: wid, filter: "unowned" });
  assert.ok(left.items.find((i) => i.id === other)?.ownerGone);
  await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
  // Stale: not edited for N months.
  await run("UPDATE pages SET updated_at='2020-01-01 00:00:00' WHERE id=?", section);
  const stale = await listContent(owner, { workspaceId: wid, filter: "stale", months: 6 });
  assert.deepEqual(stale.items.map((i) => i.id), [section]);
  assert.deepEqual(stale.items[0].path, ["Handbuch Zebrafisch", "Kapitel Zebrafisch"]);
  // Archived: each archived page once, with its sub-pages counted.
  await act({ action: "page.archive", pageId: handbook });
  const archived = await listContent(viewer, { workspaceId: wid, spaceId, filter: "archived" });
  assert.deepEqual(archived.items.map((i) => i.id), [handbook]);
  assert.equal(archived.items[0].subPages, 2);
  assert.equal(archived.items[0].editable, false);
  assert.equal(archived.items[0].archivedBy, "owner");
  // Archived pages are not stale, unowned or overdue.
  assert.ok(!(await listContent(owner, { workspaceId: wid, filter: "overdue" })).items.some((i) => i.id === handbook));
  await act({ action: "page.unarchive", pageId: handbook });
  // Who may open which list.
  await assert.rejects(async () => await listContent(editor, { workspaceId: wid, filter: "stale" }), /Besitzer des Arbeitsbereichs/);
  await assert.rejects(async () => await listContent(viewer, { workspaceId: wid, spaceId, filter: "stale" }), /verwaltet/);
  await assert.rejects(async () => await listContent(await user("outsider"), { workspaceId: wid, spaceId, filter: "archived" }), /Berechtigung/);
  // Pages.
  const first = await listContent(owner, { workspaceId: wid, filter: "unowned", limit: 1 });
  assert.equal(first.items.length, 1);
  assert.equal(first.next, 1);
  const second = await listContent(owner, { workspaceId: wid, filter: "unowned", limit: 1, offset: 1 });
  assert.notEqual(second.items[0]?.id, first.items[0].id);
});

test("verified pages: the owner's review verifies until the next date, which then expires", async () => {
  await act({ action: "page.owner", pageId: other, ownerId: editor.id });
  await act({ action: "page.review", pageId: other, reviewAt: day(-1), everyDays: 30 });
  // Someone else's review moves the date but does not verify.
  await act({ action: "page.review", pageId: other, done: true });
  assert.equal((await row(other)).verified_at, null);
  await act({ action: "page.review", pageId: other, reviewAt: day(-1) });
  const done = z.object({ verified: z.string() }).parse(await act({ action: "page.review", pageId: other, done: true }, editor));
  assert.equal(done.verified, day(0));
  const verified = await row(other);
  assert.equal(verified.verified_at, day(0));
  assert.equal(verified.verified_by, editor.id);
  const stored = (await one<{ owner_id: string; review_at: string; verified_at: string }>("SELECT owner_id,review_at,verified_at FROM pages WHERE id=?", other))!;
  assert.deepEqual(verificationOf(stored, day(0)), { state: "verified", until: day(30), at: day(0) });
  assert.deepEqual(verificationOf(stored, day(30)), { state: "expired", until: day(30), at: day(0) });
  assert.deepEqual(verificationOf({ ...stored, review_at: null }, day(0)), { state: "verified", until: null, at: day(0) });
  assert.deepEqual(verificationOf({ ...stored, owner_id: null }, day(0)), { state: "none" });
  // The date changed by hand, or another owner: no longer verified.
  await act({ action: "page.review", pageId: other, reviewAt: day(60) });
  assert.equal((await row(other)).verified_at, null);
  await act({ action: "page.review", pageId: other, reviewAt: day(-1) });
  await act({ action: "page.review", pageId: other, done: true }, editor);
  await act({ action: "page.owner", pageId: other, ownerId: owner.id });
  assert.equal((await row(other)).verified_at, null);
});

test("archived pages get no review reminders", async () => {
  await act({ action: "page.owner", pageId: handbook, ownerId: owner.id });
  await act({ action: "page.review", pageId: handbook, reviewAt: day(-2) });
  await act({ action: "page.archive", pageId: handbook });
  await run("UPDATE pages SET review_notified=NULL");
  const before = Number((await one<{ n: number }>("SELECT COUNT(*) n FROM notifications WHERE page_id=?", handbook))!.n);
  await processPageReviews();
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM notifications WHERE page_id=?", handbook))!.n), before);
  assert.ok(!(await bootstrap(owner, wid)).reviewsDue.some((r: { pageId: string }) => r.pageId === handbook));
});

test("archived pages leave the graph; the browser marks a page with its sub-pages at once", async () => {
  const { pageGraph } = await import("../modules/documents/page-graph");
  const { commandOverlay } = await import("../modules/app-shell/optimistic-commands");
  const ids = async () => new Set((await pageGraph(owner, wid)).nodes.map((n: { id: string }) => n.id));
  await act({ action: "page.unarchive", pageId: handbook });
  assert.ok((await ids()).has(chapter));
  await act({ action: "page.archive", pageId: chapter });
  assert.ok(!(await ids()).has(chapter));
  assert.ok(!(await ids()).has(section));
  assert.ok((await ids()).has(handbook));
  await act({ action: "page.unarchive", pageId: chapter });
  // Optimistic: the page and everything below it, back again with unarchive.
  const boot = await bootstrap(owner, wid);
  const archived = commandOverlay({ action: "page.archive", pageId: handbook }, { userId: owner.id, userName: "owner" })!.boot!(boot);
  assert.deepEqual(
    archived.pages.filter((p) => p.archived_at).map((p) => p.id).sort(),
    [handbook, chapter, section].sort(),
  );
  const back = commandOverlay({ action: "page.unarchive", pageId: handbook }, { userId: owner.id, userName: "owner" })!.boot!(archived);
  assert.deepEqual(back.pages.filter((p) => p.archived_at), []);
});

test("verified pages: the same owner or the same review date keeps the badge, a cleared owner removes it", async () => {
  const page = await create("Bestätigt");
  const verifiedBy = async () => (await row(page)).verified_by;
  await act({ action: "page.owner", pageId: page, ownerId: editor.id });
  await act({ action: "page.review", pageId: page, reviewAt: day(-1) });
  // A one-off date: reviewed, it is cleared (review_at NULL).
  await act({ action: "page.review", pageId: page, done: true }, editor);
  assert.equal(await verifiedBy(), editor.id);
  // The same owner again, and no date again (NULL is not distinct from NULL).
  await act({ action: "page.owner", pageId: page, ownerId: editor.id });
  await act({ action: "page.review", pageId: page, reviewAt: null });
  assert.equal((await row(page)).verified_at, day(0));
  assert.equal(await verifiedBy(), editor.id);
  // Another date: no longer confirmed.
  await act({ action: "page.review", pageId: page, reviewAt: day(5) });
  assert.equal(await verifiedBy(), null);
  // The same date again keeps it.
  await run("UPDATE pages SET verified_at=?,verified_by=? WHERE id=?", day(0), editor.id, page);
  await act({ action: "page.review", pageId: page, reviewAt: day(5) });
  assert.equal(await verifiedBy(), editor.id);
  // The owner cleared: gone.
  await act({ action: "page.owner", pageId: page, ownerId: null });
  assert.equal(await verifiedBy(), null);
});
