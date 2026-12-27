import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createdResult } from "./helpers/created-result";
import type { Identity } from "../modules/shared/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-row-update-"));
const { id, lockFor, one, run, transaction } = await import("../modules/platform/db");
const { bootstrap, command, database } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { enterContentLocale } = await import("../modules/platform/content-locale");
const postgres = !!process.env.DATABASE_URL;
enterContentLocale("de");

async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@test.invalid`);
  return { id: uid, name, email: `${name.toLowerCase()}@test.invalid`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
async function tasks(owner: Identity, titles: string[]) {
  const wid = await createWorkspace(owner.id, "Edits");
  const boot = await bootstrap(owner, wid);
  const pageId = createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, title: "Tasks", kind: "database" })).id;
  const rows: string[] = [];
  for (const title of titles) rows.push(createdResult(await command(owner, { action: "row.create", pageId, cells: { title } })).id);
  return { wid, pageId, rows };
}
async function stored(rowId: string) {
  const row = await one<{ cells: string; version: number }>("SELECT cells,version FROM rows WHERE id=?", rowId);
  assert.ok(row);
  return { cells: JSON.parse(row.cells), version: row.version };
}
const editor = async (wid: string, name: string) => {
  const who = await person(name);
  await run("INSERT INTO members VALUES(?,?,?)", wid, who.id, "editor");
  return who;
};
const backendPid = async () => (postgres ? (await one<{ pid: number }>("SELECT pg_backend_pid() AS pid"))!.pid : 0);
async function untilBlockedBy(pid: number) {
  const giveUp = Date.now() + 20_000;
  while (!(await one("SELECT 1 AS waits FROM pg_stat_activity WHERE ?=ANY(pg_blocking_pids(pid)) LIMIT 1", pid)))
    if (Date.now() > giveUp) throw new Error("the second edit never waited for the first");
}
type Step = () => ReturnType<typeof command>;

async function whileHeld(owner: Identity, before: Step, other: Step, after?: Step) {
  const written = Promise.withResolvers<number>();
  const release = Promise.withResolvers<void>();
  const first = transaction(async () => {
    await before();
    written.resolve(await backendPid());
    await release.promise;
    await after?.();
  }, owner);
  const holder = await Promise.race([written.promise, first.then(() => 0)]);
  const second = other();
  const both = Promise.allSettled([first, second]);
  try {
    if (postgres) await untilBlockedBy(holder);
  } finally {
    release.resolve();
  }
  return (await both).map((r) => (r.status === "rejected" ? String(r.reason) : "saved"));
}

test("two edits of different properties of one record at the same moment both stay", async () => {
  const owner = await person("Owner");
  const { wid, pageId, rows } = await tasks(owner, ["Alpha"]);
  const colleague = await editor(wid, "Editor");
  const rowId = rows[0];
  const outcome = await whileHeld(
    owner,
    () => command(owner, { action: "row.update", pageId, rowId, version: 1, base: { title: "Alpha" }, cells: { title: "Beta" } }, true),
    () => command(colleague, { action: "row.update", pageId, rowId, version: 1, base: { priority: null }, cells: { priority: "Hoch" } }),
  );
  assert.deepEqual(outcome, ["saved", "saved"]);
  const { cells, version } = await stored(rowId);
  assert.equal(cells.title, "Beta");
  assert.equal(cells.priority, "Hoch");
  assert.equal(version, 3);
});

test("two edits of the same property at the same moment: the second is refused", async () => {
  const owner = await person("Owner2");
  const { wid, pageId, rows } = await tasks(owner, ["Alpha"]);
  const colleague = await editor(wid, "Editor2");
  const rowId = rows[0];
  const edit = (title: string) => ({ action: "row.update", pageId, rowId, version: 1, base: { title: "Alpha" }, cells: { title } });
  const outcome = await whileHeld(
    owner,
    () => command(owner, edit("Beta"), true),
    () => command(colleague, edit("Gamma")),
  );
  assert.equal(outcome[0], "saved");
  assert.match(outcome[1], /Datensatz wurde geändert/);
  assert.equal((await stored(rowId)).cells.title, "Beta");
});

test("an edit that creates a tag does not block a transaction that holds the database and then edits the record", async () => {
  const owner = await person("Owner3");
  const { wid, pageId, rows } = await tasks(owner, ["Alpha", "Beta"]);
  const colleague = await editor(wid, "Editor3");
  const { fields, views, version } = await database(pageId);
  await command(owner, { action: "database.update", pageId, version, views, fields: [...fields, { id: "topics", name: "Topics", type: "multiselect", options: [], tagOptions: true }] });
  const databaseVersion = (await database(pageId)).version;
  const outcome = await whileHeld(
    owner,
    () => command(owner, { action: "row.update", pageId, databaseVersion, rowId: rows[0], version: 1, cells: { title: "Alpha 2" } }, true),
    () => command(colleague, { action: "row.update", pageId, rowId: rows[1], version: 1, base: { topics: null }, cells: { topics: ["Neu"] } }),
    () => command(owner, { action: "row.update", pageId, rowId: rows[1], version: 1, base: { title: "Beta" }, cells: { title: "Beta 2" } }, true),
  );
  assert.deepEqual(outcome, ["saved", "saved"]);
  const { cells } = await stored(rows[1]);
  assert.equal(cells.title, "Beta 2");
  assert.deepEqual(cells.topics, ["Neu"]);
});

test("two devices that send edits of the same records in opposite order keep every edit", async () => {
  const owner = await person("Owner4");
  const titles = Array.from({ length: 12 }, (_, i) => `Record ${i}`);
  const { wid, pageId, rows } = await tasks(owner, titles);
  const colleague = await editor(wid, "Editor4");
  const send = async (who: Identity, order: number[], base: (i: number) => object, cells: (i: number) => object) => {
    for (const i of order) await command(who, { action: "row.update", pageId, rowId: rows[i], version: 1, base: base(i), cells: cells(i) });
  };
  const order = titles.map((_, i) => i);
  await Promise.all([
    send(owner, order, (i) => ({ title: titles[i] }), (i) => ({ title: `${titles[i]} new` })),
    send(colleague, order.toReversed(), () => ({ priority: null }), () => ({ priority: "Hoch" })),
  ]);
  for (const i of order) {
    const { cells, version } = await stored(rows[i]);
    assert.equal(cells.title, `${titles[i]} new`);
    assert.equal(cells.priority, "Hoch");
    assert.equal(version, 3);
  }
});

test("the automatic version of a quiet database is made before the record is locked", { skip: !postgres }, async () => {
  const owner = await person("Owner5");
  const { pageId, rows } = await tasks(owner, ["Alpha"]);
  const quiet = "2020-01-01 00:00:00";
  await run("UPDATE rows SET updated_at=? WHERE page_id=?", quiet, pageId);
  await run("UPDATE pages SET updated_at=? WHERE id=?", quiet, pageId);
  await run("DELETE FROM snapshots WHERE page_id=?", pageId);
  let free = "";
  const outcome = await whileHeld(
    owner,
    async () => {
      await run("LOCK TABLE snapshots IN SHARE ROW EXCLUSIVE MODE");
    },
    () => command(owner, { action: "row.update", pageId, rowId: rows[0], version: 1, cells: { title: "Beta" } }),
    async () => {
      free = await transaction(async () => await one("SELECT id FROM rows WHERE id=? FOR UPDATE NOWAIT", rows[0])).then(() => "free", String);
    },
  );
  assert.deepEqual(outcome, ["saved", "saved"]);
  assert.equal(free, "free");
  assert.equal((await stored(rows[0])).cells.title, "Beta");
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM snapshots WHERE page_id=?", pageId))!.n), 1);
});

test("what readers store for a record does not wait for an open edit of that record", { skip: !postgres }, async () => {
  const owner = await person("Owner6");
  const { pageId, rows } = await tasks(owner, ["Alpha"]);
  await run("DELETE FROM row_previews WHERE row_id=?", rows[0]);
  const written = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const edit = transaction(async () => {
    await command(owner, { action: "row.update", pageId, rowId: rows[0], version: 1, cells: { title: "Beta" } }, true);
    written.resolve();
    await release.promise;
  }, owner);
  try {
    await Promise.race([written.promise, edit]);
    await transaction(async () => {
      await run("SET LOCAL lock_timeout='2s'");
      await run("INSERT INTO row_previews(row_id,preview,format) VALUES(?,?,?)", rows[0], "Alpha", 1);
    });
  } finally {
    release.resolve();
  }
  await edit;
  assert.equal((await stored(rows[0])).cells.title, "Beta");
});

test("an edit bound to the database's version that creates a tag takes the tags before the database", { skip: !postgres }, async () => {
  const owner = await person("Owner7");
  const { wid, pageId, rows } = await tasks(owner, ["Alpha"]);
  const { fields, views, version } = await database(pageId);
  await command(owner, { action: "database.update", pageId, version, views, fields: [...fields, { id: "topics", name: "Topics", type: "multiselect", options: [], tagOptions: true }] });
  const databaseVersion = (await database(pageId)).version;
  const outcome = await whileHeld(
    owner,
    () => lockFor(`tags:${wid}`),
    () => command(owner, { action: "row.update", pageId, rowId: rows[0], version: 1, databaseVersion, cells: { topics: ["Fresh"] } }),
    async () => {
      await run("UPDATE databases SET version=version WHERE page_id=?", pageId);
    },
  );
  assert.deepEqual(outcome, ["saved", "saved"]);
  assert.deepEqual((await stored(rows[0])).cells.topics, ["Fresh"]);
});
