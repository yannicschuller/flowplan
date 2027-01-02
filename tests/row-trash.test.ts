import { nowText } from "../lib/db-driver/dialect";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";
import { mapAsync } from "../lib/each-async";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(
  join(tmpdir(), "flowplan-rowtrash-"),
);
const { one, run, id } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { command, bootstrap, rows, database } = await import("../lib/api");
const { listRowTrash, expireRowTrash } = await import("../lib/row-trash");
const { replaceRowDocument } = await import("../lib/row-documents");
const { trashCounts } = await import("../lib/trash");
const { keepMissingTrashHeads } = await import("../lib/row-trash-head");
const { statementsOf } = await import("./helpers/statements");
const { database: openDatabase } = await import("../lib/db-driver");

async function account(name: string) {
  const uid = id();
  await run(
    "INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)",
    uid,
    uid,
    name,
    `${name}@example.test`,
  );
  return {
    id: uid,
    name,
    email: `${name}@example.test`,
    groups: [],
    isAdmin: false,
    disabled: 0,
    created_at: "",
  } as Identity;
}
const owner = await account("trash-owner"),
  viewer = await account("trash-viewer");
const wid = await createWorkspace(owner.id, "Papierkorb");
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
const space = (await bootstrap(owner, wid)).spaces[0].id;
const act = async (input: Record<string, unknown>, as = owner) =>
  (await command(as, input)) as { id: string };
const db = async (title: string) =>
  (await act({
    action: "page.create",
    workspaceId: wid,
    spaceId: space,
    title,
    kind: "database",
  })).id;

test("deleted records move to the trash with document and comments and restore under their id", async () => {
  const projects = await db("Projekte"),
    tasks = await db("Aufgaben");
  const d = await database(tasks);
  await command(owner, {
    action: "database.update",
    pageId: tasks,
    version: d.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      {
        id: "project",
        name: "Projekt",
        type: "relation",
        relationPage: projects,
      },
    ],
    views: d.views,
  });
  const project = (await act({
    action: "row.create",
    pageId: projects,
    cells: { title: "Alpha" },
  })).id;
  await act({
    action: "row.create",
    pageId: tasks,
    cells: { title: "Aufgabe", project: [project] },
  });
  await replaceRowDocument(project, "<p>Projektbeschreibung</p>", owner.id);
  await act({
    action: "comment.create",
    pageId: projects,
    rowId: project,
    body: "Wichtig",
  });
  await assert.rejects(
    async () =>
      await act({ action: "row.delete", pageId: projects, rowId: project }, viewer),
    /Berechtigung/,
  );
  await act({ action: "row.delete", pageId: projects, rowId: project });
  assert.equal((await rows(projects)).length, 0);
  const [entry] = await listRowTrash(viewer, wid);
  assert.deepEqual(
    [entry.id, entry.title, entry.pageTitle],
    [project, "Alpha", "Projekte"],
  );
  await assert.rejects(
    async () => await act({ action: "row.trash.restore", trashId: project }, viewer),
    /Berechtigung/,
  );
  await act({ action: "row.trash.restore", trashId: project });
  const [restored] = await rows(projects);
  assert.equal(restored.id, project);
  assert.equal(restored.cells.title, "Alpha");
  assert.match(
    (await one<{ html: string }>(
      "SELECT html FROM row_documents WHERE row_id=?",
      project,
    ))!.html,
    /Projektbeschreibung/,
  );
  assert.equal(
    (await one<{ n: number }>(
      "SELECT COUNT(*) n FROM comments WHERE row_id=?",
      project,
    ))!.n,
    1,
  );
  // The relation from the task resolves again.
  assert.deepEqual((await rows(tasks))[0].cells.project, [project]);
  assert.deepEqual(await listRowTrash(owner, wid), []);
});

test("bulk deletes, purging and expiry", async () => {
  const page = await db("Stapel");
  const ids = await mapAsync(["A", "B"], 
    async (title) => (await act({ action: "row.create", pageId: page, cells: { title } })).id,
  );
  await command(owner, {
    action: "rows.bulk",
    pageId: page,
    operation: "delete",
    rows: ids.map((rid) => ({ id: rid, version: 1 })),
  });
  assert.equal((await listRowTrash(owner, wid)).length, 2);
  await act({ action: "row.trash.purge", trashId: ids[0] });
  assert.equal((await listRowTrash(owner, wid)).length, 1);
  await assert.rejects(
    async () => await act({ action: "row.trash.restore", trashId: ids[0] }),
    /nicht im Papierkorb/,
  );
  await run("UPDATE row_trash SET deleted_at=?", nowText(Date.now() - 3_456_000_000));
  assert.equal(await expireRowTrash(), 1);
  assert.deepEqual(await listRowTrash(owner, wid), []);
});

test("records can be favourited per person", async () => {
  const page = await db("Favoriten");
  const row = (await act({
    action: "row.create",
    pageId: page,
    cells: { title: "Stern" },
  })).id;
  await act(
    { action: "favorite.row", pageId: page, rowId: row, value: true },
    viewer,
  );
  assert.deepEqual((await bootstrap(viewer, wid)).favoriteRows, [
    { pageId: page, rowId: row, icon: "", title: "Stern" },
  ]);
  assert.deepEqual((await bootstrap(owner, wid)).favoriteRows, []);
  await act({ action: "row.delete", pageId: page, rowId: row });
  assert.deepEqual((await bootstrap(viewer, wid)).favoriteRows, []);
});

test("a record restores although a record it was linked to two-way is gone; the dead link is dropped", async () => {
  const projects = await db("Zweiweg-Projekte"),
    tasks = await db("Zweiweg-Aufgaben");
  const d = await database(projects);
  await command(owner, {
    action: "database.update",
    pageId: projects,
    version: d.version,
    views: d.views,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "links", name: "Aufgaben", type: "relation", relationPage: tasks },
    ],
  });
  const t1 = (await act({ action: "row.create", pageId: tasks, cells: { title: "T1" } })).id,
    t2 = (await act({ action: "row.create", pageId: tasks, cells: { title: "T2" } })).id;
  const p = (await act({ action: "row.create", pageId: projects, cells: { title: "P", links: [t1, t2] } })).id;
  const d2 = await database(projects);
  await command(owner, {
    action: "database.update",
    pageId: projects,
    version: d2.version,
    views: d2.views,
    fields: d2.fields,
    relation: { fieldId: "links", enabled: true, name: "Projekte", targetVersion: (await database(tasks)).version },
  });
  await act({ action: "row.delete", pageId: projects, rowId: p });
  await act({ action: "row.delete", pageId: tasks, rowId: t1 });
  await act({ action: "row.trash.restore", trashId: p });
  const [project] = await rows(projects);
  assert.deepEqual(project.cells.links, [t2]);
  const back = (await database(tasks)).fields.find((f) => f.type === "relation")!;
  assert.deepEqual((await rows(tasks)).find((r) => r.id === t2)!.cells[back.id], [p]);
  // The task restores too, without the link.
  await act({ action: "row.trash.restore", trashId: t1 });
  assert.deepEqual((await rows(projects))[0].cells.links, [t2]);
});

test("a restored record keeps its versions, visitor comments and comment reactions", async () => {
  const page = await db("Verlauf");
  const rid = (await act({ action: "row.create", pageId: page, cells: { title: "Mit Verlauf" } })).id;
  await replaceRowDocument(rid, "<p>Erste Fassung</p>", owner.id);
  await act({ action: "row.snapshot", pageId: page, rowId: rid });
  await run(
    "INSERT INTO shared_comments(id,page_id,row_id,name,body) VALUES(?,?,?,?,?)",
    id(), page, rid, "Gast", "Von außen",
  );
  await act({ action: "comment.create", pageId: page, rowId: rid, body: "Intern" });
  const comment = (await one<{ id: string }>("SELECT id FROM comments WHERE row_id=?", rid))!.id;
  await act({ action: "comment.react", pageId: page, commentId: comment, emoji: "👍" });
  const counts = async () => ({
    snapshots: (await one<{ n: number }>("SELECT COUNT(*) n FROM row_snapshots WHERE row_id=?", rid))!.n,
    shared: (await one<{ n: number }>("SELECT COUNT(*) n FROM shared_comments WHERE row_id=?", rid))!.n,
    reactions: (await one<{ n: number }>("SELECT COUNT(*) n FROM comment_reactions WHERE comment_id=?", comment))!.n,
  });
  const before = await counts();
  assert.ok(Number(before.snapshots) >= 1);
  assert.deepEqual([Number(before.shared), Number(before.reactions)], [1, 1]);
  await act({ action: "row.delete", pageId: page, rowId: rid });
  await act({ action: "row.trash.restore", trashId: rid });
  assert.deepEqual(await counts(), before);
  assert.match(
    (await one<{ html: string }>("SELECT html FROM row_snapshots WHERE row_id=? ORDER BY created_at LIMIT 1", rid))!.html,
    /Erste Fassung/,
  );
});

test("a favourite record carries its own icon to the sidebar (#198)", async () => {
  const notes = await db("Notizen mit Symbol");
  const [withIcon, plain] = await mapAsync(["Mit Symbol", "Ohne Symbol"], async (title) =>
    (await act({ action: "row.create", pageId: notes, cells: { title } })).id,
  );
  await run("UPDATE rows SET icon=? WHERE id=?", "🚀", withIcon);
  for (const rowId of [withIcon, plain]) await act({ action: "favorite.row", pageId: notes, rowId, value: true });
  const favourites = (await bootstrap(owner, wid)).favoriteRows || [];
  assert.equal(favourites.find((f) => f.rowId === withIcon)?.icon, "🚀");
  assert.equal(favourites.find((f) => f.rowId === plain)?.icon, "");
});

// A trashed record's payload holds its text and every kept version: the
// lists, the counts and emptying never read it.
const readsPayload = (sql: string) => /^\s*SELECT\b.*\bpayload\b.*\bFROM row_trash\b/s.test(sql);

test("the list of deleted records, its counts and emptying go without the records' contents", async () => {
  await act({ action: "trash.empty", workspaceId: wid } as never);
  const page = await db("Vertraulich");
  const editor = await account("trash-editor"),
    guest = await account("trash-guest"),
    group = id();
  await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
  await run("INSERT INTO members VALUES(?,?,?)", wid, guest.id, "editor");
  await run("INSERT INTO groups(id,workspace_id,name) VALUES(?,?,?)", group, wid, "Team");
  await run("INSERT INTO group_members(group_id,user_id) VALUES(?,?)", group, guest.id);
  const make = async (title: string, access: string, grants: Record<string, string>[] = []) => {
    const rid = (await act({ action: "row.create", pageId: page, cells: { title } })).id;
    await replaceRowDocument(rid, `<p>${title}</p>`, owner.id);
    if (access !== "inherit") await act({ action: "row.access", pageId: page, rowId: rid, access, grants } as never);
    await act({ action: "row.delete", pageId: page, rowId: rid });
    return rid;
  };
  await make("Offen", "inherit");
  await make("Privat", "private", [{ groupId: group, role: "editor" }]);
  await make("Nur lesen", "readonly");
  let heads = true;
  const titles = async (user: Identity) => {
    const { result, statements } = await statementsOf(() => listRowTrash(user, wid));
    // Without a head, one payload at a time.
    assert.deepEqual(statements.filter(readsPayload), heads ? [] : Array(3).fill("SELECT payload FROM row_trash WHERE id=?"));
    return result.map((r) => r.title).sort();
  };
  const seen = async () => {
    assert.deepEqual(await titles(owner), ["Nur lesen", "Offen", "Privat"]);
    assert.deepEqual(await titles(editor), ["Nur lesen", "Offen"]);
    assert.deepEqual(await titles(guest), ["Nur lesen", "Offen", "Privat"]);
    // What "Empty trash" would delete: not the record that is read-only here.
    assert.equal((await trashCounts(owner, wid)).records, 3);
    assert.equal((await trashCounts(editor, wid)).records, 1);
    assert.equal((await trashCounts(guest, wid)).records, 2);
    assert.equal((await trashCounts(viewer, wid)).records, 0);
  };
  await seen();
  // Trashed by a version that kept no head; the retention worker adds it.
  await run("DELETE FROM row_trash_heads");
  heads = false;
  await seen();
  await keepMissingTrashHeads();
  heads = true;
  await seen();
  const emptied = await statementsOf(() => command(editor, { action: "trash.empty", workspaceId: wid }));
  assert.equal((emptied.result as { records: number }).records, 1);
  assert.deepEqual(emptied.statements.filter(readsPayload), []);
  assert.deepEqual(await titles(owner), ["Nur lesen", "Privat"]);
  await act({ action: "trash.empty", workspaceId: wid } as never);
  assert.deepEqual(await titles(owner), []);
});

test("emptying the trash deletes all of its records, not the newest 500", async () => {
  const page = await db("Viele");
  const row = (await act({ action: "row.create", pageId: page, cells: { title: "Muster" } })).id;
  await act({ action: "row.delete", pageId: page, rowId: row });
  for (let i = 0; i < 700; i++)
    await run("INSERT INTO row_trash(id,page_id,workspace_id,title,payload,deleted_by) SELECT ?,page_id,workspace_id,title,payload,deleted_by FROM row_trash WHERE id=?", id(), row);
  assert.equal((await listRowTrash(owner, wid)).length, 500);
  assert.equal((await trashCounts(owner, wid)).records, 701);
  // Their heads are added with a turn for other requests after each.
  let turns = 0;
  let next = setImmediate(function count() {
    turns++;
    next = setImmediate(count);
  });
  await keepMissingTrashHeads();
  clearImmediate(next);
  assert.ok(turns >= 700, String(turns));
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM row_trash t WHERE NOT EXISTS(SELECT 1 FROM row_trash_heads h WHERE h.id=t.id)"))!.n), 0);
  // Restored and deleted again while its old payload was read: its new head stays.
  const head = async () => (await one<{ head: string }>("SELECT head FROM row_trash_heads WHERE id=?", row))!.head;
  const newer = (await head()).replace('"inherit"', '"private"');
  assert.match(newer, /"private"/);
  await run("DELETE FROM row_trash_heads WHERE id=?", row);
  const driver = openDatabase(),
    read = driver.one;
  driver.one = (async (sql: string, ...params: never[]) => {
    const found = await read.call(driver, sql, ...params);
    if (sql.startsWith("SELECT payload FROM row_trash ")) await run("INSERT INTO row_trash_heads(id,head) VALUES(?,?)", row, newer);
    return found;
  }) as never;
  try {
    await keepMissingTrashHeads();
  } finally {
    driver.one = read;
  }
  assert.equal(await head(), newer);
  const { result, statements } = await statementsOf(() => command(owner, { action: "trash.empty", workspaceId: wid }));
  assert.equal((result as { records: number }).records, 701);
  assert.equal(statements.filter((s) => s.startsWith("DELETE FROM page_ink ")).length, 1);
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM row_trash WHERE workspace_id=?", wid))!.n), 0);
});

test("the trash calls a record by its linked record, for each reader those they may open (#2081)", async () => {
  const workspaceId = await createWorkspace(owner.id, "Kundenarbeit");
  await run("INSERT INTO members VALUES(?,?,?)", workspaceId, viewer.id, "viewer");
  const spaceId = (await bootstrap(owner, workspaceId)).spaces[0].id;
  const own = (await act({ action: "space.create", workspaceId, name: "Nur ich", private: true })).id;
  const make = async (title: string, place: string) => (await act({ action: "page.create", workspaceId, spaceId: place, title, kind: "database" })).id;
  const titledBy = async (relationPage: string) => {
    const pageId = await make("Mandate", spaceId);
    const d = await database(pageId);
    await act({ action: "database.update", pageId, version: d.version, fields: [{ id: "title", name: "Kunde", type: "relation", relationPage }], views: [{ ...d.views[0], filters: [], sorts: [] }] });
    return pageId;
  };
  const clients = await make("Kunden", spaceId),
    hidden = await make("Geheime Kunden", own);
  const projects = await titledBy(clients),
    secret = await titledBy(hidden);
  const deleted: string[] = [];
  for (const [from, pageId, title, access] of [
    [clients, projects, "Kunde offen", "inherit"],
    [clients, projects, "Kunde privat", "private"],
    [hidden, secret, "Geheimkunde AG", "inherit"],
  ]) {
    const client = (await act({ action: "row.create", pageId: from, cells: { title } })).id;
    await run("UPDATE rows SET access=? WHERE id=?", access, client);
    const project = (await act({ action: "row.create", pageId, cells: { title: [client] } })).id;
    await act({ action: "row.delete", pageId, rowId: project });
    deleted.push(project);
  }
  // No linked record: no title.
  const empty = (await act({ action: "row.create", pageId: projects, cells: {} })).id;
  await act({ action: "row.delete", pageId: projects, rowId: empty });
  const titles = async (user: Identity) => {
    const list = await listRowTrash(user, workspaceId);
    return [...deleted, empty].map((rowId) => list.find((r) => r.id === rowId)!.title);
  };
  assert.deepEqual(await titles(viewer), ["Kunde offen", "Nicht verfügbar", "Nicht verfügbar", "Ohne Titel"]);
  assert.deepEqual(await titles(owner), ["Kunde offen", "Kunde privat", "Geheimkunde AG", "Ohne Titel"]);
  // Counting or emptying the trash asks for no name; an entry of an older
  // version keeps the title it was stored with.
  assert.deepEqual((await statementsOf(() => trashCounts(owner, workspaceId))).statements.filter((s) => s.startsWith("SELECT id,cells,access,created_by FROM rows")), []);
  await run("UPDATE row_trash SET title='Alter Titel' WHERE id=?", deleted[0]);
  await run("DELETE FROM row_trash_heads WHERE id=?", deleted[0]);
  assert.equal((await titles(viewer))[0], "Alter Titel");
});
