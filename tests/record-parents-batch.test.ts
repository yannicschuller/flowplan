// The records pages sit below, for the sidebar (modules/databases/record-pages.ts,
// recordParents): read with a few statements for all records, not two per
// record, and exactly what the record-by-record check gave – private,
// read-only and inherited records, record grants to a person and to a
// group, the record's creator, guests, a database shared in a call,
// records in the trash or gone, a database the person cannot read.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity, Page, Row } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-record-parents-"));
// Counts the SQL statements (modules/platform/runtime-metrics.ts).
process.env.FLOWPLAN_METRICS_LOOP = "1";
const { id, run, one, all } = await import("../modules/platform/db");
const { startRuntimeMetrics } = await import("../modules/platform/runtime-metrics");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { setWorkspaceModules } = await import("../modules/feature-modules/workspace-modules");
const { recordParents } = await import("../modules/databases/record-pages");
const { rowRole } = await import("../modules/record-access/row-access");
const { withReadMemo } = await import("../modules/platform/read-memo");
const { cellText } = await import("../modules/shared/cell-text");
const store = await import("../modules/calls/store");
const pageShare = await import("../modules/calls/page-share");
startRuntimeMetrics();

const metrics: typeof globalThis & { flowplanRuntimeMetrics?: { sqlCount: number } } = globalThis;
// Statements are counted on SQLite only (modules/platform/db.ts).
const statements = () => metrics.flowplanRuntimeMetrics?.sqlCount ?? 0;

// recordParents as it was: one statement for each record and database.
async function recordByRecord(user: Identity, pages: Page[]) {
  const wanted = new Map<string, string>();
  for (const p of pages) if (p.parent_row_id && p.parent_id && !p.deleted_at) wanted.set(p.parent_row_id, p.parent_id);
  const byId = new Map(pages.map((p) => [p.id, p]));
  const out: { pageId: string; rowId: string; title: string; icon: string }[] = [];
  for (const [rowId, pageId] of wanted) {
    const database = byId.get(pageId);
    if (!database || database.kind !== "database") continue;
    const row = await one<{ id: string; cells: string; icon: string | null; access: string; created_by: string | null }>(
      "SELECT id,cells,icon,access,created_by FROM rows WHERE id=? AND page_id=?",
      rowId,
      pageId,
    );
    if (!row || !(await rowRole(user, database, row))) continue;
    const fields: Field[] = JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", pageId))?.fields || "[]");
    const cells: Row["cells"] = JSON.parse(row.cells);
    out.push({ pageId, rowId, title: cellText(cells[fields[0]?.id || "title"]) || "", icon: row.icon || "" });
  }
  return out;
}

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${uid}@example.com`);
  return { id: uid, name, email: `${uid}@example.com`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await user("Owner"),
  viewer = await user("Viewer"),
  editor = await user("Editor"),
  grantee = await user("Grantee"),
  grouped = await user("Grouped"),
  guest = await user("Guest"),
  caller = await user("Caller"),
  wid = await createWorkspace(owner.id, "Records");
for (const [who, role] of [[viewer, "viewer"], [editor, "editor"], [grantee, "viewer"], [grouped, "editor"], [guest, "viewer"], [caller, "viewer"]] as const)
  await run("INSERT INTO members VALUES(?,?,?)", wid, who.id, role);
await run("INSERT INTO workspace_guests(workspace_id,user_id) VALUES(?,?)", wid, guest.id);
const group = id();
await run("INSERT INTO groups(id,workspace_id,name) VALUES(?,?,?)", group, wid, "Team");
await run("INSERT INTO group_members(group_id,user_id) VALUES(?,?)", group, grouped.id);
await setWorkspaceModules(owner, { workspaceId: wid, turnOn: ["calls"] });
const team = (await bootstrap(owner, wid)).spaces[0].id;
const secret = createdResult(await command(owner, { action: "space.create", workspaceId: wid, name: "Leitung", private: true })).id;

const page = async (spaceId: string, extra: { title?: string; kind?: Page["kind"]; parentId?: string; parentRowId?: string } = {}) =>
  createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId, title: "Seite", ...extra })).id;
async function database(spaceId: string, title: string, firstField = "title") {
  const db = await page(spaceId, { kind: "database", title });
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify([{ id: firstField, name: "Name", type: "text" }, { id: "title", name: "Other", type: "text" }]), db);
  return db;
}
async function record(db: string, title: string, access = "inherit", by = owner, icon = "") {
  const rid = id();
  await run("INSERT INTO rows(id,page_id,cells,created_by,access,icon) VALUES(?,?,?,?,?,?)", rid, db, JSON.stringify({ title: `${title} (other)`, name: title }), by.id, access, icon);
  await page(spaceId(db), { parentId: db, parentRowId: rid, title: `Below ${title}` });
  return rid;
}
const spaces = new Map<string, string>();
const spaceId = (db: string) => spaces.get(db)!;

const tasks = await database(team, "Tasks", "name");
spaces.set(tasks, team);
const notes = await database(team, "Notes");
spaces.set(notes, team);
const board = await database(secret, "Board", "name");
spaces.set(board, secret);
await record(tasks, "Open", "inherit", owner, "🚀");
const priv = await record(tasks, "Private");
await run("INSERT INTO row_grants(row_id,user_id,group_id,role) VALUES(?,?,?,?)", priv, grantee.id, "", "viewer");
const forGroup = await record(tasks, "For the group", "private");
await run("INSERT INTO row_grants(row_id,user_id,group_id,role) VALUES(?,?,?,?)", forGroup, "", group, "editor");
await run("UPDATE rows SET access='private' WHERE id=?", priv);
await record(tasks, "Read only", "readonly");
await record(tasks, "Own private", "private", editor);
await record(notes, "Note");
await record(notes, "Hidden note", "private");
await record(board, "Board card");
await record(board, "Board private", "private");
// A record in the trash with a sub-page kept outside it, and a record gone
// (its sub-page left to the database).
const trashed = await record(notes, "Trashed");
await command(owner, { action: "row.delete", pageId: notes, rowId: trashed });
await run("UPDATE pages SET deleted_at=NULL WHERE parent_row_id=?", trashed);
const gone = await record(notes, "Gone");
await run("DELETE FROM rows WHERE id=?", gone);
// A record id named below another database than its own.
const elsewhere = await record(notes, "Elsewhere");
await run("UPDATE pages SET parent_id=? WHERE parent_row_id=?", tasks, elsewhere);
// The secret space's board shared in a call with Caller.
const room = await page(team, { title: "Besprechung", kind: "document" });
const mc = id();
const { call } = await store.joinCall(owner, { kind: "page", id: room }, mc);
await pageShare.startPageShare(owner, call.id, mc, { page: board, role: "viewer" });
await store.joinCall(caller, { kind: "page", id: room }, id());

const storedPages = async () => await all<Page>("SELECT * FROM pages WHERE workspace_id=? ORDER BY position,id", wid);
const people = { owner, viewer, editor, grantee, grouped, guest, caller };

test("the same records as checked one by one, for every person and page list", async () => {
  const everything = await storedPages();
  for (const [name, who] of Object.entries(people)) {
    const sidebar = (await bootstrap(who, wid)).pages;
    for (const [list, pages] of [["sidebar", sidebar], ["all pages", everything]] as const) {
      const expected = await withReadMemo(() => recordByRecord(who, pages));
      assert.deepEqual(await withReadMemo(() => recordParents(who, pages)), expected, `${name}, ${list}, in a memo`);
      assert.deepEqual(await recordParents(who, pages), await recordByRecord(who, pages), `${name}, ${list}, without a memo`);
    }
  }
  const titles = (await recordParents(grantee, everything)).map((r) => r.title).sort();
  assert.deepEqual(titles, ["Note (other)", "Open", "Private", "Read only"]);
  assert.equal((await recordParents(owner, everything)).find((r) => r.title === "Open")?.icon, "🚀");
  assert.ok((await recordParents(caller, everything)).some((r) => r.title === "Board card"), "a call's share reads the board");
  assert.ok(!(await recordParents(viewer, everything)).some((r) => r.title === "Board card"));
  assert.ok((await recordParents(grouped, everything)).some((r) => r.title === "For the group"));
});

test("a constant number of statements, whatever the number of records", { skip: !metrics.flowplanRuntimeMetrics && "no statement counter" }, async () => {
  for (let i = 0; i < 60; i++) await record([tasks, notes, board][i % 3], `Bulk ${i}`, i % 4 === 0 ? "private" : "inherit");
  const pages = await storedPages();
  await withReadMemo(async () => {
    // The person's role on the databases, known before (the bootstrap reads it).
    await bootstrap(viewer, wid);
    const before = statements();
    const records = await recordParents(viewer, pages);
    const used = statements() - before;
    assert.ok(records.length > 25);
    assert.ok(used <= 6, `${used} statements for ${records.length} records`);
  });
});

// A grant revoked by another request of this process while the batched
// lookup (modules/workspaces/permissions.ts, restrictedGrantsOf) waits for
// its second chunk of 500 databases: the first chunk's grant must neither
// be answered nor remembered for the rest of the request.
test("a grant revoked between two chunks is not answered or remembered", async () => {
  const { beforeStatements } = await import("./helpers/statement-hook");
  const { restrictedGrants, restrictedGrantsOf } = await import("../modules/workspaces/permissions");
  const revoked = await record(tasks, "Revoked", "private");
  await run("INSERT INTO row_grants(row_id,user_id,group_id,role) VALUES(?,?,?,?)", revoked, viewer.id, "", "viewer");
  let chunk = 0;
  const restore = beforeStatements(async (sql) => {
    if (/row_grants/.test(sql) && /\binner join\b/i.test(sql) && ++chunk === 2) await run("DELETE FROM row_grants WHERE row_id=?", revoked);
  });
  try {
    // The database first, then 500 more (unknown ids: no records).
    const ids = [tasks, ...Array.from({ length: 500 }, () => id())];
    await withReadMemo(async () => {
      const answered = await restrictedGrantsOf(viewer, ids);
      assert.ok(chunk >= 2, "read in two chunks");
      assert.equal(answered.get(tasks)?.get(revoked), undefined, "answered");
      assert.equal((await restrictedGrants(viewer, tasks)).get(revoked), undefined, "remembered");
    });
  } finally {
    restore();
  }
});

// Writes between the chunks of every attempt: the third attempt read its
// chunks with a write in between as well (here the revocation itself), so
// no grant it read is answered – the lookup fails with an error the caller
// retries (HTTP 503), and nothing is remembered.
test("a lookup that never reads its chunks without a write in between answers no grant", async () => {
  const { beforeStatements } = await import("./helpers/statement-hook");
  const { restrictedGrants, restrictedGrantsOf, RightsChangedError } = await import("../modules/workspaces/permissions");
  const revoked = await record(tasks, "Revoked again", "private");
  await run("INSERT INTO row_grants(row_id,user_id,group_id,role) VALUES(?,?,?,?)", revoked, viewer.id, "", "viewer");
  let chunk = 0;
  const restore = beforeStatements(async (sql) => {
    if (!/row_grants/.test(sql) || !/\binner join\b/i.test(sql) || ++chunk % 2) return;
    // Unrelated writes in attempts 1 and 2, the revocation in attempt 3.
    if (chunk === 6) await run("DELETE FROM row_grants WHERE row_id=?", revoked);
    else await run("UPDATE pages SET title=title WHERE id=?", tasks);
  });
  try {
    const ids = [tasks, ...Array.from({ length: 500 }, () => id())];
    await withReadMemo(async () => {
      let answered: Awaited<ReturnType<typeof restrictedGrantsOf>> | undefined;
      await assert.rejects(async () => {
        answered = await restrictedGrantsOf(viewer, ids);
      }, RightsChangedError);
      assert.equal(new RightsChangedError().status, 503);
      assert.equal(answered, undefined, "no grant answered");
      assert.equal(chunk, 6, "three attempts of two chunks");
      restore();
      assert.equal((await restrictedGrants(viewer, tasks)).get(revoked), undefined, "remembered");
    });
  } finally {
    restore();
  }
});
