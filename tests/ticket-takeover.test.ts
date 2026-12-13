// Keeping existing running numbers as ticket numbers (#1087): parsing and
// the plan (modules/database-model/ticket-takeover.ts), converting a property, the CSV
// import's numbers, "Nächste Nummer", rights and versions
// (modules/database-model/ticket-numbers.ts, modules/api/api.ts). Plain SQL: runs on SQLite and, with
// DATABASE_URL, on PostgreSQL.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity } from "../modules/shared/types";
import { mcpResult, toolResult, type McpArguments } from "./helpers/mcp-response";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-takeover-"));
const { id, run, one, all } = await import("../modules/platform/db");
const { command, database, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { resolveTicket } = await import("../modules/database-model/ticket-refs");
const { assignTicketNumbers, parseTicketNumber, planTicketNumbers } = await import("../modules/database-model/ticket-takeover");
const { applyMapping, chooseTarget, importTicketNumbers, proposeMapping, ticketColumnValues } = await import("../modules/databases/import-mapping");
const { handleMcpMessage } = await import("../modules/mcp/mcp");
const { identityFromApiToken } = await import("../modules/auth/api-tokens");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@test.invalid`);
  return { id: uid, name, email: `${name}@test.invalid`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await user("owner"),
  viewer = await user("viewer");
const wid = await createWorkspace(owner.id, "Migration");
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
const boot = await bootstrap(owner, wid);
const act = async <Input extends { action: string }>(body: Input, who: Identity = owner): Promise<any> => await command(who, body);
const db = async (title: string) => createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, kind: "database", title })).id;
// A database with a text property "Nr" and records with these values.
async function withValues(title: string, values: unknown[], type: "text" | "number" = "text") {
  const pageId = await db(title);
  const d = await database(pageId);
  const fields: Field[] = [d.fields[0], { id: "nr", name: "Nr", type }];
  await act({ action: "database.update", pageId, version: d.version, fields, views: d.views });
  const ids: string[] = [];
  for (const [i, value] of values.entries())
    ids.push((await act({ action: "row.create", pageId, cells: { [d.fields[0].id]: `R${i}`, nr: value } })).id);
  return { pageId, ids, title: d.fields[0].id };
}
const numberOf = async (rowId: string) => Number((await one<{ number: number }>("SELECT number FROM rows WHERE id=?", rowId))!.number);
const toTicket = async (pageId: string, prefix: string | undefined, takeover?: { fieldId: string; copyName?: string }, who: Identity = owner) => {
  const d = await database(pageId);
  const fields = d.fields.map((f) => (f.id === "nr" ? ({ id: "nr", name: f.name, type: "id", ...(!!prefix && { prefix }) } satisfies Field) : f));
  return await act({ action: "database.update", pageId, version: d.version, fields, views: d.views, ...(!!takeover && { ticketTakeover: takeover }) }, who);
};

test("values read as ticket numbers: plain, with zeros or a prefix", () => {
  assert.deepEqual(parseTicketNumber("17"), { number: 17, prefix: "" });
  assert.deepEqual(parseTicketNumber(" 0042 "), { number: 42, prefix: "" });
  assert.deepEqual(parseTicketNumber("PRJ-17"), { number: 17, prefix: "PRJ" });
  assert.deepEqual(parseTicketNumber("prj-0007"), { number: 7, prefix: "PRJ" });
  assert.deepEqual(parseTicketNumber(23), { number: 23, prefix: "" });
  for (const bad of ["", "0", "abc", "PRJ-", "-17", "17a", "1.5", "12345678", "PRJ_17", "Ä-3", 1.5, 0, -3, 10_000_000, null, undefined, true])
    assert.equal(parseTicketNumber(bad), null, String(bad));
  assert.deepEqual(parseTicketNumber("9999999"), { number: 9_999_999, prefix: "" });
});

test("the plan: first of a number keeps it, invalid and repeated ones get new numbers after the highest", () => {
  const plan = planTicketNumbers(["17", "0042", "PRJ-17", "", "x", "5", 42]);
  assert.deepEqual(plan.numbers, [17, 42, null, null, null, 5, null]);
  assert.equal(plan.taken, 3);
  assert.equal(plan.invalid, 2);
  assert.equal(plan.duplicates, 2);
  assert.equal(plan.highest, 42);
  // Mixed prefixes ("" and PRJ): none offered.
  assert.equal(plan.prefix, null);
  assert.deepEqual(assignTicketNumbers(plan), [17, 42, 43, 44, 45, 5, 46]);
  // From a floor above the highest.
  assert.deepEqual(assignTicketNumbers(planTicketNumbers(["3", ""]), 10), [3, 11]);
  // A uniform prefix is offered; numbers other records have count as duplicates.
  const prj = planTicketNumbers(["PRJ-1", "prj-2", "PRJ-3"], (n) => n === 2);
  assert.equal(prj.prefix, "PRJ");
  assert.deepEqual(prj.numbers, [1, null, 3]);
  assert.equal(prj.duplicates, 1);
});

test("converting a text property keeps its numbers, the old values and continues after the highest", async () => {
  const { pageId, ids } = await withValues("Altdaten", ["17", "0042", "PRJ-17", "", "x", "5"]);
  // Preview first: nothing changes.
  const before = await Promise.all(ids.map(numberOf));
  const numbers = await act({ action: "ticket.numbers", pageId, fieldId: "nr" });
  assert.deepEqual(numbers.preview, { taken: 3, invalid: 2, duplicates: 1, highest: 42, prefix: null });
  assert.equal(numbers.next, 7);
  assert.deepEqual(await Promise.all(ids.map(numberOf)), before);
  const versions = Number((await one<{ n: number }>("SELECT COUNT(*) AS n FROM snapshots WHERE page_id=?", pageId))!.n);
  const result = await toTicket(pageId, "ALT", { fieldId: "nr", copyName: "Nr (alt)" });
  assert.deepEqual(result.ticketNumbers, { taken: 3, invalid: 2, duplicates: 1, highest: 45 });
  assert.deepEqual(await Promise.all(ids.map(numberOf)), [17, 42, 43, 44, 45, 5]);
  // The old values in the copy, right after the ticket number.
  const d = await database(pageId);
  const copy = d.fields[d.fields.findIndex((f) => f.id === "nr") + 1];
  assert.equal(copy.id, result.copyField);
  assert.equal(copy.name, "Nr (alt)");
  assert.equal(copy.type, "text");
  const cells = await Promise.all(ids.map(async (rid) => JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rid))!.cells)[copy.id] ?? ""));
  assert.deepEqual(cells, ["17", "0042", "PRJ-17", "", "x", "5"]);
  // A version of the database before the change.
  assert.ok(Number((await one<{ n: number }>("SELECT COUNT(*) AS n FROM snapshots WHERE page_id=?", pageId))!.n) > versions);
  // New records continue after the highest; references follow the numbers.
  const next = (await act({ action: "row.create", pageId, cells: {} })).id;
  assert.equal(await numberOf(next), 46);
  assert.equal((await resolveTicket(owner, wid, "ALT-42"))!.rowId, ids[1]);
  assert.equal((await resolveTicket(owner, wid, "ALT-43"))!.rowId, ids[2]);
  // The search indexes the records again (their ID changed).
  assert.ok(Number((await one<{ n: number }>("SELECT COUNT(*) AS n FROM search_dirty WHERE page_id=?", pageId))!.n) >= ids.length);
});

test("a number property converts too; without copy the old values stay only in the version", async () => {
  const { pageId, ids } = await withValues("Zahlen", [3, 1, 3, null], "number");
  const result = await toTicket(pageId, undefined, { fieldId: "nr" });
  assert.equal(result.copyField, undefined);
  assert.deepEqual(await Promise.all(ids.map(numberOf)), [3, 1, 4, 5]);
  assert.equal((await database(pageId)).fields.length, 2);
});

test("a uniform prefix of the values is offered when it is free", async () => {
  const { pageId } = await withValues("Projekt", ["PRJ-1", "PRJ-2"]);
  assert.equal((await act({ action: "ticket.numbers", pageId, fieldId: "nr" })).preview.prefix, "PRJ");
  // Taken by another database: not offered.
  const other = await db("Andere");
  const d = await database(other);
  await act({ action: "database.update", pageId: other, version: d.version, fields: [...d.fields, { id: "key", name: "ID", type: "id", prefix: "PRJ" }], views: d.views });
  assert.equal((await act({ action: "ticket.numbers", pageId, fieldId: "nr" })).preview.prefix, null);
});

test("a takeover only for a text or number property that becomes the ticket number", async () => {
  const { pageId } = await withValues("Falsch", ["1"]);
  const d = await database(pageId);
  // Still text: refused.
  await assert.rejects(
    async () => await act({ action: "database.update", pageId, version: d.version, fields: d.fields, views: d.views, ticketTakeover: { fieldId: "nr" } }),
    /Text- oder Zahl-Eigenschaft/,
  );
  await assert.rejects(async () => await act({ action: "ticket.numbers", pageId, fieldId: "missing" }), /Text- oder Zahl-Eigenschaft/);
  // Without the takeover the records keep their numbers, as before.
  const rid = (await all<{ id: string; number: number }>("SELECT id,number FROM rows WHERE page_id=?", pageId))[0];
  await toTicket(pageId, undefined);
  assert.equal(await numberOf(rid.id), Number(rid.number));
});

test("only those who may change the properties: preview, takeover and next number", async () => {
  const { pageId } = await withValues("Rechte", ["9"]);
  await assert.rejects(async () => await act({ action: "ticket.numbers", pageId, fieldId: "nr" }, viewer));
  await assert.rejects(async () => await toTicket(pageId, undefined, { fieldId: "nr" }, viewer));
  await toTicket(pageId, undefined, { fieldId: "nr" });
  await assert.rejects(async () => await act({ action: "ticket.next", pageId, next: 100 }, viewer));
  assert.equal((await act({ action: "ticket.numbers", pageId })).next, 10);
});

test("Nächste Nummer: at least the highest number + 1, then new records continue there", async () => {
  const { pageId, ids } = await withValues("Zähler", ["7", "3"]);
  await toTicket(pageId, undefined, { fieldId: "nr" });
  assert.deepEqual(await Promise.all(ids.map(numberOf)), [7, 3]);
  for (const bad of [7, 0, -1, 2.5, "8", 10_000_000])
    await assert.rejects(async () => await act({ action: "ticket.next", pageId, next: bad }), /nächste Nummer/, String(bad));
  assert.deepEqual(await act({ action: "ticket.next", pageId, next: 1000 }), { next: 1000, highest: 7 });
  assert.equal((await act({ action: "row.create", pageId, cells: {} })).id && (await act({ action: "ticket.numbers", pageId })).next, 1001);
  // Lower again, down to the highest + 1.
  await act({ action: "ticket.next", pageId, next: 1001 });
  const r = (await act({ action: "row.create", pageId, cells: {} })).id;
  assert.equal(await numberOf(r), 1001);
  // Without a ticket number property there is nothing to set.
  const plain = await db("Ohne");
  await assert.rejects(async () => await act({ action: "ticket.next", pageId: plain, next: 5 }), /keine Ticketnummer/);
});

test("a deleted record that comes back keeps its number and the counter follows", async () => {
  const { pageId, ids } = await withValues("Papierkorb", ["50", "2"]);
  await toTicket(pageId, undefined, { fieldId: "nr" });
  await act({ action: "row.delete", pageId, rowId: ids[0] });
  await act({ action: "ticket.next", pageId, next: 3 });
  await act({ action: "row.trash.restore", pageId, trashId: ids[0] });
  assert.equal(await numberOf(ids[0]), 50);
  const r = (await act({ action: "row.create", pageId, cells: {} })).id;
  assert.equal(await numberOf(r), 51);
});

test("restoring the version from before the takeover brings the old numbers back", async () => {
  const { pageId, ids } = await withValues("Zurück", ["30", "10"]);
  const old = await Promise.all(ids.map(numberOf));
  await toTicket(pageId, undefined, { fieldId: "nr" });
  assert.deepEqual(await Promise.all(ids.map(numberOf)), [30, 10]);
  const snapshot = (await one<{ id: string }>("SELECT id FROM snapshots WHERE page_id=? ORDER BY created_at DESC, id LIMIT 1", pageId))!;
  await act({ action: "snapshot.restore", pageId, snapshotId: snapshot.id });
  assert.deepEqual(await Promise.all(ids.map(numberOf)), old);
  assert.equal((await database(pageId)).fields.find((f) => f.id === "nr")!.type, "text");
  // New records continue after the highest number ever restored or counted.
  const r = (await act({ action: "row.create", pageId, cells: {} })).id;
  assert.ok((await numberOf(r)) > Math.max(...old));
});

test("the import mapping: a column into the ticket number, new or existing, with a copy of the values", () => {
  const data = { columns: ["Nr", "Titel"], rows: [{ Nr: "PRJ-5", Titel: "A" }, { Nr: "x", Titel: "B" }] };
  const title: Field = { id: "title", name: "Name", type: "text" };
  const mappings = chooseTarget(chooseTarget(proposeMapping(data, [title], true), 1, { kind: "field", fieldId: "title" }), 0, { kind: "ticket" });
  assert.deepEqual(mappings.map((m) => m.target.kind), ["ticket", "field"]);
  assert.deepEqual(ticketColumnValues(mappings, data), ["PRJ-5", "x"]);
  let n = 0;
  const mapped = applyMapping(mappings, data, [title], () => `id${++n}`, { copyName: "Nr (alt)", prefix: "PRJ" });
  assert.deepEqual(
    mapped.newFields.map((f) => [f.name, f.type, f.prefix]),
    [["Nr", "id", "PRJ"], ["Nr (alt)", "text", undefined]],
  );
  assert.deepEqual(mapped.ticket, { fieldId: "id1", values: ["PRJ-5", "x"] });
  assert.deepEqual(mapped.rows, [{ Name: "A", "Nr (alt)": "PRJ-5" }, { Name: "B", "Nr (alt)": "x" }]);
  // Without a copy: no second property.
  assert.equal(applyMapping(mappings, data, [title], () => "z").newFields.length, 1);
  // An existing ticket number property is filled, no new one.
  const own: Field = { id: "key", name: "ID", type: "id", prefix: "WEB" };
  const existing = applyMapping(chooseTarget(proposeMapping(data, [title, own], true), 0, { kind: "ticket" }), data, [title, own], () => "c");
  assert.deepEqual(existing.newFields.filter((f) => f.type === "id"), []);
  assert.equal(existing.ticket?.fieldId, "key");
  // One column only: choosing it for another skips the first.
  assert.deepEqual(chooseTarget(mappings, 1, { kind: "ticket" }).map((m) => m.target.kind), ["skip", "ticket"]);
  assert.deepEqual(importTicketNumbers(["0042", "", "PRJ-7", "42"]), { numbers: [42, null, 7, 42], floor: 42 });
});

test("the CSV import takes the numbers, in several calls, after the records there are", async () => {
  const pageId = await db("Import");
  const d = await database(pageId);
  const existing = (await act({ action: "row.create", pageId, cells: {} })).id;
  assert.equal(await numberOf(existing), 1);
  const title = d.fields[0].id;
  // Preview against the record there is: 1 is taken.
  const preview = await act({ action: "ticket.numbers", pageId, numbers: ["IMP-1", "IMP-20", "IMP-20", "", "IMP-7"] });
  assert.deepEqual(preview.preview, { taken: 2, invalid: 1, duplicates: 2, highest: 20, prefix: "IMP" });
  // A new ticket number property with the prefix of the values.
  const key = crypto.randomUUID();
  const first = await act({
    action: "rows.import",
    pageId,
    rows: [{ [title]: "a", [key]: 1 }, { [title]: "b", [key]: 20 }, { [title]: "c", [key]: 20 }],
    newFields: [{ id: key, name: "Nr", type: "id", prefix: "IMP" }],
    ticketFloor: 20,
  });
  assert.equal(first.imported, 3);
  assert.equal((await database(pageId)).fields.find((f) => f.id === key)?.prefix, "IMP");
  await act({ action: "rows.import", pageId, rows: [{ [title]: "d", [key]: null }, { [title]: "e", [key]: 7 }], ticketFloor: 20 });
  const byTitle = async (t: string) =>
    Number((await all<{ number: number; cells: string }>("SELECT number,cells FROM rows WHERE page_id=?", pageId)).find((r) => JSON.parse(r.cells)[title] === t)!.number);
  // 1 was taken by the record there (→ new), 20 kept, the second 20 new,
  // empty new, 7 kept; new numbers after the file's highest (20).
  assert.deepEqual(await Promise.all(["a", "b", "c", "d", "e"].map(byTitle)), [21, 20, 22, 23, 7]);
  // The numbers are not stored as values.
  const cells = await all<{ cells: string }>("SELECT cells FROM rows WHERE page_id=?", pageId);
  assert.ok(cells.every((r) => !(key in JSON.parse(r.cells))));
  const next = (await act({ action: "row.create", pageId, cells: {} })).id;
  assert.equal(await numberOf(next), 24);
  // Without ticketFloor the ticket number cells are ignored (as before).
  await act({ action: "rows.import", pageId, rows: [{ [title]: "f", [key]: 500 }] });
  assert.equal(await byTitle("f"), 25);
  // A second ticket number property is refused; a viewer cannot import.
  await assert.rejects(
    async () => await act({ action: "rows.import", pageId, rows: [], newFields: [{ id: crypto.randomUUID(), name: "Nr2", type: "id" }] }),
    /höchstens eine ID-Eigenschaft/,
  );
  await assert.rejects(async () => await act({ action: "rows.import", pageId, rows: [{ [title]: "g", [key]: 600 }], ticketFloor: 600 }, viewer));
});

test("update_property (MCP): keepNumbers and nextNumber; the properties list nextNumber", async () => {
  const { pageId, ids } = await withValues("Werkzeug", ["WKZ-4", "WKZ-2"]);
  const { token } = await act({ action: "token.create", name: "MCP", scope: "write" });
  const mcpUser = (await identityFromApiToken(`Bearer ${token}`))!;
  const call = async (name: string, args: McpArguments) => {
    const reply = await handleMcpMessage(mcpUser, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
    const result = mcpResult(reply, 1, toolResult);
    return { error: !!result.isError, text: result.content[0].text };
  };
  const answer = await call("update_property", { databaseId: pageId, property: "Nr", type: "id", prefix: "WKZ", keepNumbers: true, nextNumber: 10 });
  assert.equal(answer.error, false, answer.text);
  assert.deepEqual(await Promise.all(ids.map(numberOf)), [4, 2]);
  const { property, properties }: { property: { nextNumber?: number }; properties: { name: string; type: string }[] } = JSON.parse(answer.text);
  assert.equal(property.nextNumber, 10);
  assert.ok(properties.some((f) => f.name === "Nr (old)" || f.name === "Nr (alt)"));
  // Only on the conversion of a text or number property.
  assert.equal((await call("update_property", { databaseId: pageId, property: "Nr", keepNumbers: true })).error, true);
  // Too low a next number is refused.
  assert.equal((await call("update_property", { databaseId: pageId, property: "Nr", nextNumber: 3 })).error, true);
});
