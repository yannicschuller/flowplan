// The activity of a database record (#1091, modules/databases/row-activity.ts): every
// path that writes a record's cells is captured once by the triggers of
// schema 201 – row.update with coalescing, bulk edits, duplicates, imports,
// My tasks, automations, ticket number takeovers –, readers see only the
// properties and records they may see, retention prunes with the versions,
// and a deleted record's activity comes back with it.
import { parsedJson } from "../modules/shared/json-value";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { Identity } from "../modules/shared/types";
import type { JsonValue } from "../modules/shared/json-value";
import { mcpClient, mcpJson } from "./helpers/mcp-response";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-row-activity-"));
const { run, id, all, one, SCHEMA_VERSION, transaction, sql } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { rowActivity, drainRowActivity, pruneRowActivity, boundValue, COALESCE_MS } = await import("../modules/databases/row-activity");
const { compareFeed } = await import("../modules/databases/record-feed");
const { withRowActivity } = await import("../modules/platform/row-activity-context");
const { handleMcpMessage } = await import("../modules/mcp/mcp");
const { identityFromApiToken } = await import("../modules/auth/api-tokens");
const { openApiDocument } = await import("../modules/api/openapi");
const { USER_REFERENCES } = await import("../modules/auth/account-merge");

const person = async (name: string) => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } satisfies Identity;
};
const anna = await person("Anna");
const ben = await person("Ben");
const wid = await createWorkspace(anna.id, "Team");
await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)", wid, ben.id, "editor");
const space = (await bootstrap(anna, wid)).spaces[0].id;
const act = async <Input extends { action: string }>(user: Identity, body: Input) => z.record(z.string(), parsedJson.optional()).parse(await command(user, body));
const db = z.string().parse((await act(anna, { action: "page.create", workspaceId: wid, spaceId: space, title: "Backlog", kind: "database" })).id);
const FIELDS = [
  { id: "title", name: "Aufgabe", type: "text" },
  { id: "status", name: "Status", type: "select", options: ["Offen", "Erledigt"], optionColors: { Erledigt: "green" } },
  { id: "who", name: "Verantwortlich", type: "person" },
  { id: "due", name: "Fällig", type: "date" },
  { id: "notes", name: "Notizen", type: "text" },
  // Only owners read it.
  { id: "secret", name: "Intern", type: "text", access: { read: "owners", write: "owners" } },
];
{
  const d = (await one<{ version: number; views: string }>("SELECT version,views FROM databases WHERE page_id=?", db))!;
  await act(anna, { action: "database.update", pageId: db, version: d.version, fields: FIELDS, views: JSON.parse(d.views) });
}
const version = async (rowId: string) => Number((await one<{ version: number }>("SELECT version FROM rows WHERE id=?", rowId))!.version);
const update = async (user: Identity, rowId: string, cells: Record<string, JsonValue>) =>
  await act(user, { action: "row.update", pageId: db, rowId, version: await version(rowId), cells });
const create = async (user: Identity, cells: Record<string, JsonValue>) => z.string().parse((await act(user, { action: "row.create", pageId: db, cells })).id);
const entries = async (user: Identity, rowId: string) => (await rowActivity(user, db, rowId)).entries;
const changes = async (user: Identity, rowId: string) => (await entries(user, rowId)).filter((e) => e.kind === "change");
// Entries older than the coalescing window.
const age = async (rowId: string) => await run("UPDATE row_activity SET at=at-? WHERE row_id=?", COALESCE_MS + 1000, rowId);

test("schema 201: the tables, the queue triggers, account merge and deletion know the column", async () => {
  assert.ok(SCHEMA_VERSION >= 201);
  for (const name of ["row_activity_insert", "row_activity_update"])
    assert.ok(
      sql.name === "sqlite"
        ? await one("SELECT 1 FROM sqlite_master WHERE type='trigger' AND name=?", name) // sqlite-only
        : await one("SELECT 1 FROM pg_trigger WHERE tgname LIKE ?", `${name}%`),
      name,
    );
  assert.equal(USER_REFERENCES["row_activity.user_id"], "move");
  assert.match(readFileSync(join(import.meta.dirname, "../modules/auth/account-deletion.ts"), "utf8"), /UPDATE row_activity SET user_id=NULL/);
});

test("created, then changes: readable values, one entry per property and person within two minutes", async () => {
  const rid = await create(anna, { title: "Angebot" });
  let list = await entries(anna, rid);
  assert.deepEqual(list.map((e) => [e.kind, e.actor.name]), [["created", "Anna"]]);
  // Typing: many saves, one entry, from nothing to the last text.
  for (const text of ["H", "Ha", "Hal", "Hallo"]) await update(anna, rid, { notes: text });
  let notes = (await changes(anna, rid)).filter((e) => e.field?.id === "notes");
  assert.equal(notes.length, 1);
  assert.deepEqual([notes[0].from, notes[0].to], [{ kind: "empty" }, { kind: "text", text: "Hallo" }]);
  // Back where it started: the entry goes.
  await update(anna, rid, { notes: "" });
  assert.equal((await changes(anna, rid)).filter((e) => e.field?.id === "notes").length, 0);
  // Option, person and date: their names and colours, the date as stored.
  await update(anna, rid, { status: "Erledigt", who: ben.id, due: "2027-03-01" });
  const byField = Object.fromEntries((await changes(anna, rid)).map((e) => [e.field!.id, e]));
  assert.deepEqual(byField.status.to, { kind: "options", values: [{ name: "Erledigt", color: "green" }] });
  assert.deepEqual(byField.who.to, { kind: "people", values: [{ id: ben.id, name: "Ben" }] });
  assert.deepEqual(byField.due.to, { kind: "date", value: "2027-03-01" });
  assert.equal(byField.status.field?.name, "Status");
  // Someone else: an entry of their own; later: a new one.
  await update(ben, rid, { status: "Offen" });
  await age(rid);
  await update(ben, rid, { status: "Erledigt" });
  const status = (await changes(anna, rid)).filter((e) => e.field?.id === "status");
  assert.deepEqual(status.map((e) => [e.actor.name, z.looseObject({ values: z.array(z.looseObject({ name: z.string() })).optional() }).parse(e.from).values?.[0]?.name, z.looseObject({ values: z.array(z.looseObject({ name: z.string() })) }).parse(e.to).values[0].name]), [
    ["Ben", "Offen", "Erledigt"],
    ["Ben", "Erledigt", "Offen"],
    ["Anna", undefined, "Erledigt"],
  ]);
  // Newest first, with ISO times.
  list = await entries(anna, rid);
  assert.equal(list.at(-1)!.kind, "created");
  assert.ok(list.every((e) => !Number.isNaN(Date.parse(e.at))));
});

test("long texts are shortened when stored and when shown", async () => {
  const long = "x".repeat(5000);
  const stored = boundValue(long)!;
  assert.ok(stored.length < 400);
  const rid = await create(anna, { title: "Lang" });
  await update(anna, rid, { notes: long });
  const [entry] = await changes(anna, rid);
  assert.equal(entry.to?.kind, "text");
  assert.ok(z.looseObject({ text: z.string(), cut: z.boolean().optional() }).parse(entry.to).cut);
  assert.ok(z.looseObject({ text: z.string() }).parse(entry.to).text.length <= 141);
  // A list is cut too.
  assert.ok(JSON.parse(boundValue(Array.from({ length: 500 }, (_, i) => `v${i}`))!).length <= 50);
});

test("hidden properties and private records stay hidden", async () => {
  const rid = await create(anna, { title: "Geheim" });
  await update(anna, rid, { secret: "Gehalt 5000", notes: "offen" });
  assert.deepEqual((await changes(anna, rid)).map((e) => e.field!.id).sort(), ["notes", "secret"]);
  assert.deepEqual((await changes(ben, rid)).map((e) => e.field!.id), ["notes"]);
  assert.ok(!JSON.stringify(await entries(ben, rid)).includes("Gehalt"));
  await act(anna, { action: "row.access", pageId: db, rowId: rid, access: "private", grants: [] });
  await assert.rejects(() => rowActivity(ben, db, rid), (e: { status?: number }) => e.status === 404 || e.status === 403);
  // A relation to a record the reader may not see: counted, not named.
  const other = await create(anna, { title: "Offen sichtbar" });
  const d = (await one<{ version: number; views: string }>("SELECT version,views FROM databases WHERE page_id=?", db))!;
  await act(anna, { action: "database.update", pageId: db, version: d.version, fields: [...FIELDS, { id: "rel", name: "Verknüpft", type: "relation", relationPage: db }], views: JSON.parse(d.views) });
  await update(anna, other, { rel: [rid] });
  const [link] = (await changes(ben, other)).filter((e) => e.field?.id === "rel");
  assert.deepEqual(link.to, { kind: "records", values: [], hidden: 1 });
  const [seen] = (await changes(anna, other)).filter((e) => e.field?.id === "rel");
  assert.deepEqual(z.looseObject({ values: z.array(z.looseObject({ title: z.string() })) }).parse(seen.to).values.map((v) => v.title), ["Geheim"]);
});

test("bulk edits, duplicates, imports and My tasks are captured; an import is one entry", async () => {
  const a = await create(anna, { title: "A" }),
    b = await create(anna, { title: "B" });
  await act(ben, { action: "rows.bulk", pageId: db, operation: "update", rows: [{ id: a, version: await version(a) }, { id: b, version: await version(b) }], cells: { status: "Offen" } });
  for (const rid of [a, b]) assert.deepEqual((await changes(anna, rid)).map((e) => [e.field!.id, e.actor.name]), [["status", "Ben"]]);
  const copy = z.array(z.string()).parse((await act(anna, { action: "rows.bulk", pageId: db, operation: "duplicate", rows: [{ id: a, version: await version(a) }] })).ids)[0];
  const [dup] = await entries(anna, copy);
  assert.equal(dup.kind, "duplicated");
  assert.deepEqual(dup.source, { title: "A", pageId: db, rowId: a });
  await act(anna, { action: "rows.import", pageId: db, rows: [{ title: "Importiert", notes: "aus CSV", status: "Offen" }] });
  const imported = (await one<{ id: string }>("SELECT id FROM rows WHERE page_id=? AND cells LIKE '%Importiert%'", db))!.id;
  assert.deepEqual((await entries(anna, imported)).map((e) => e.kind), ["imported"]);
  // "Zuweisen …" in My tasks (#1089).
  await act(anna, { action: "tasks.batch", items: [{ kind: "record", pageId: db, rowId: b }], op: { kind: "assign", people: [ben.id] } });
  const assigned = (await changes(anna, b)).find((e) => e.field?.id === "who");
  assert.deepEqual(assigned?.to, { kind: "people", values: [{ id: ben.id, name: "Ben" }] });
  assert.equal(assigned?.actor.name, "Anna");
});

test("automations act as their owner and are named; workflow runs are attributed", async () => {
  await act(anna, {
    action: "database.settings",
    pageId: db,
    settings: { automations: [{ id: "a1", name: "Erledigt-Datum", trigger: { type: "changed", field: "status", to: "Erledigt" }, actions: [{ type: "set", field: "due", value: "@today" }] }] },
  });
  const rid = await create(ben, { title: "Auto" });
  await update(ben, rid, { status: "Erledigt" });
  const due = (await changes(anna, rid)).find((e) => e.field?.id === "due");
  assert.equal(due?.automation, "Erledigt-Datum");
  const status = (await changes(anna, rid)).find((e) => e.field?.id === "status");
  assert.equal(status?.automation, undefined);
  assert.equal(status?.actor.name, "Ben");
  await act(anna, { action: "database.settings", pageId: db, settings: { automations: [] } });
  // A write inside a workflow run (modules/workflows/context.ts) counts as it.
  const flow = z.string().parse((await act(anna, { action: "page.create", workspaceId: wid, spaceId: space, title: "Triage", kind: "document" })).id);
  const { withinRun } = await import("../modules/workflows/context");
  await withinRun({ runId: "r1", pageId: flow, depth: 0, mode: "live" }, () => update(anna, rid, { notes: "vom Workflow" }));
  const notes = (await changes(anna, rid)).find((e) => e.field?.id === "notes");
  assert.equal(notes?.automation, "Triage");
});

test("moving and restoring a version; trash and restore bring the activity back", async () => {
  const rid = await create(anna, { title: "Papierkorb" });
  await update(anna, rid, { notes: "vorher" });
  await act(ben, { action: "row.delete", pageId: db, rowId: rid });
  assert.equal((await all("SELECT 1 FROM row_activity WHERE row_id=?", rid)).length, 0);
  await act(anna, { action: "row.trash.restore", trashId: rid });
  const list = await entries(anna, rid);
  assert.deepEqual(list.map((e) => [e.kind, e.actor.name]), [["restored", "Anna"], ["deleted", "Ben"], ["change", "Anna"], ["created", "Anna"]]);
  // A version of the database restored: the records keep their entries.
  const { databaseSnapshot } = await import("../modules/databases/database-operations");
  const { requirePage } = await import("../modules/workspaces/permissions");
  const snapshot = await transaction(async () => await databaseSnapshot(anna, await requirePage(anna, db)));
  await update(anna, rid, { notes: "nachher" });
  await act(anna, { action: "snapshot.restore", pageId: db, snapshotId: snapshot });
  const after = await entries(anna, rid);
  assert.equal(after[0].kind, "restored");
  assert.equal(after[0].version, true);
  assert.ok(after.some((e) => e.kind === "created"));
  assert.ok(after.some((e) => e.kind === "deleted"));
});

test("moved to another database: one entry naming where it came from", async () => {
  const target = z.string().parse((await act(anna, { action: "page.create", workspaceId: wid, spaceId: space, title: "Archiv", kind: "database" })).id);
  const rid = await create(anna, { title: "Umzug" });
  await act(anna, { action: "rows.transfer", pageId: db, targetPageId: target, rowIds: [rid], mode: "move" });
  const [moved] = (await rowActivity(anna, target, rid)).entries;
  assert.equal(moved.kind, "moved");
  assert.deepEqual(moved.source, { title: "Backlog", pageId: db });
});

test("retention: older than the versions and records that are gone", async () => {
  const rid = await create(anna, { title: "Alt" });
  await update(anna, rid, { notes: "1" });
  await drainRowActivity();
  await run("UPDATE row_activity SET at=? WHERE row_id=?", Date.now() - 200 * 86_400_000, rid);
  // 0 keeps everything.
  await transaction(() => pruneRowActivity(0));
  assert.equal((await all("SELECT 1 FROM row_activity WHERE row_id=?", rid)).length, 2);
  await transaction(() => pruneRowActivity(180));
  assert.equal((await all("SELECT 1 FROM row_activity WHERE row_id=?", rid)).length, 0);
  await run("INSERT INTO row_activity(row_id,kind,at) VALUES('gone','created',?)", Date.now());
  await transaction(() => pruneRowActivity(180));
  assert.equal(await one("SELECT 1 FROM row_activity WHERE row_id='gone'"), undefined);
});

test("entries of one second: the creation first, then as written – the same in every page and in the browser's order", async () => {
  const rid = await create(anna, { title: "Gleichzeitig" });
  await update(anna, rid, { status: "Offen" });
  await update(anna, rid, { notes: "Notiz" });
  await update(anna, rid, { due: "2030-01-15" });
  const at = 1_900_000_000_000;
  await run("UPDATE row_activity SET at=? WHERE row_id=?", at, rid);
  // The creation is written last (a merged contact's, an import's).
  await run("DELETE FROM row_activity WHERE row_id=? AND kind='created'", rid);
  await run("INSERT INTO row_activity(row_id,kind,at) VALUES(?,'created',?)", rid, at);
  const name = (e: { kind: string; field?: { id: string } }) => e.field?.id ?? e.kind;
  const newestFirst = ["due", "notes", "status", "created"];
  assert.deepEqual((await entries(anna, rid)).map(name), newestFirst);
  for (const limit of [1, 2, 3]) {
    const pages: Awaited<ReturnType<typeof entries>> = [];
    let before: string | null = null;
    do {
      const page: Awaited<ReturnType<typeof rowActivity>> = await rowActivity(anna, db, rid, { limit, before });
      pages.push(...page.entries);
      before = page.next;
    } while (before);
    assert.deepEqual(pages.map(name), newestFirst, `pages of ${limit}`);
  }
  // A cursor behind the creation leaves nothing.
  const [created] = (await entries(anna, rid)).slice(-1);
  assert.deepEqual((await rowActivity(anna, db, rid, { before: `${at}.${created.id}.c` })).entries, []);
  const shown = (await entries(anna, rid))
    .map((e) => ({ at: Date.parse(e.at), key: `a${e.id}`, source: "activity" as const, seq: Number(e.id), created: e.kind === "created", name: name(e) }))
    .sort(compareFeed);
  assert.deepEqual(shown.map((e) => e.name), [...newestFirst].reverse());
});

test("pages of entries; the API, the MCP tool and the stamping of record writes", async () => {
  const rid = await create(anna, { title: "Viele" });
  for (let i = 0; i < 7; i++) {
    await update(anna, rid, { notes: `n${i}` });
    await age(rid);
  }
  const first = await rowActivity(anna, db, rid, { limit: 3 });
  assert.equal(first.entries.length, 3);
  const second = await rowActivity(anna, db, rid, { limit: 3, before: first.next });
  const third = await rowActivity(anna, db, rid, { limit: 3, before: second.next });
  const all3 = [...first.entries, ...second.entries, ...third.entries];
  assert.equal(all3.length, 8);
  assert.equal(new Set(all3.map((e) => e.id)).size, 8);
  assert.equal(third.next, null);
  await assert.rejects(() => rowActivity(anna, db, rid, { before: "nope" }), /Cursor/);
  // Documented and routed.
  const spec = z.object({ paths: z.record(z.string(), z.object({ get: z.object({ operationId: z.string().optional() }).optional() })) }).parse(openApiDocument());
  assert.equal(spec.paths["/api/pages/{pageId}/rows/{rowId}/activity"]?.get?.operationId, "rowActivity");
  assert.match(readFileSync(join(import.meta.dirname, "../app/api/[...path]/handler.ts"), "utf8"), /path\[4\] === "activity"/);
  // MCP: read tokens may call it.
  const { token } = z.looseObject({ token: z.string() }).parse(await command(anna, { action: "token.create", name: "MCP", scope: "read" }));
  const mcpUser = (await identityFromApiToken(`Bearer ${token}`))!;
  const answer = await mcpClient(handleMcpMessage).call(mcpUser, "record_activity", { databaseId: db, recordId: rid, limit: 2 });
  assert.equal(answer.error, false);
  assert.equal(mcpJson(answer, z.object({ entries: z.array(z.json()) })).entries.length, 2);
  // A write inside withRowActivity is stamped; others are not.
  const other = await create(anna, { title: "Stempel" });
  await withRowActivity({ k: "import" }, () => run("UPDATE rows SET cells=?,updated_by=? WHERE id=?", JSON.stringify({ title: "Stempel", notes: "x" }), anna.id, other));
  await run("UPDATE rows SET cells=?,updated_by=? WHERE id=?", JSON.stringify({ title: "Stempel", notes: "y" }), ben.id, other);
  assert.deepEqual((await entries(anna, other)).map((e) => [e.kind, e.actor.name]), [["change", "Ben"], ["imported", "Anna"], ["created", "Anna"]]);
});
