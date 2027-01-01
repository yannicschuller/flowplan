// The property type "button" (#2087, lib/record-button.ts): pressing it runs
// the automations and workflows that have it as their trigger, for one
// record, and only for whoever could change that property of that record. It
// has no value anywhere and no reader without an account ever sees it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity } from "../lib/types";
import type { PressResult } from "../lib/record-button";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-button-"));
const { id, run, one, all } = await import("../lib/db");
const { command, database, bootstrap, pageData } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { databaseSettings } = await import("../lib/database-settings");
const { exportArchive, importArchive } = await import("../lib/archive");
const { sharedContent, mutateSharedContent } = await import("../lib/shared-content");
const { saveFormSubmission } = await import("../lib/forms");
const { rowActivity } = await import("../lib/row-activity");
const { graphToAutomation, automationToGraph } = await import("../lib/workflows/legacy");
const { drainWorkflows } = await import("../lib/workflows/queue");
const { addProperty, updateProperty } = await import("../lib/mcp-properties");
const { groupKey } = await import("../lib/database-groups");
const { publicPage } = await import("../lib/publication");
const { RecordButton } = await import("../components/record-button");
const { buttonLabel, pressOutcome, withoutButtonCells } = await import("../lib/record-button");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@test.invalid`);
  return { id: uid, name, email: `${name}@test.invalid`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await user("owner"),
  editor = await user("editor"),
  viewer = await user("viewer"),
  guest = await user("guest"),
  stranger = await user("stranger");
const wid = await createWorkspace(owner.id, "Library"),
  boot = await bootstrap(owner, wid);
await createWorkspace(stranger.id, "Elsewhere");
const space = boot.spaces[0].id as string;
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
await run("INSERT INTO members VALUES(?,?,?)", wid, guest.id, "viewer");
await run("INSERT INTO workspace_guests(workspace_id,user_id) VALUES(?,?)", wid, guest.id);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const act = async (body: Record<string, unknown>, who = owner): Promise<any> => await command(who, body);
const refused = async (body: Record<string, unknown>, status: number, who = owner, message?: RegExp) =>
  await assert.rejects(
    async () => await act(body, who),
    (e: { status?: number; message?: string }) => {
      assert.equal(e.status, status, e.message);
      if (message) assert.match(e.message || "", message);
      return true;
    },
  );
const fields: Field[] = [
  { id: "title", name: "Title", type: "text" },
  { id: "status", name: "Status", type: "select", options: ["New", "Checked", "Approved"] },
  { id: "approve", name: "Approve", type: "button" },
  { id: "close", name: "Close", type: "button", buttonLabel: "Close it", access: { write: "owners" } },
  { id: "hush", name: "Hush", type: "button", access: { read: "owners", write: "owners" } },
  { id: "idle", name: "Idle", type: "button" },
];
const makeDatabase = async (title: string, list = fields) => {
  const pid = (await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "database", title })).id as string;
  const d = await database(pid);
  await act({ action: "database.update", pageId: pid, version: d.version, fields: list, views: d.views });
  return pid;
};
const rule = (fieldId: string, more: Record<string, unknown> = {}) => ({
  id: `r-${fieldId}`, name: `Rule ${fieldId}`, enabled: true, trigger: { type: "button", field: fieldId }, conditions: [], actions: [{ type: "set", field: "status", value: "Approved" }], ...more,
});
const db = await makeDatabase("Books");
const rules = async (automations: unknown[], pageId = db) => await act({ action: "database.settings", pageId, settings: { automations } });
const create = async (cells: Record<string, unknown>, pageId = db, who = owner) => (await act({ action: "row.create", pageId, cells }, who)).id as string;
const cellsOf = async (rid: string) => JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rid))!.cells) as Record<string, unknown>;
const versionOf = async (rid: string) => (await one<{ version: number }>("SELECT version FROM rows WHERE id=?", rid))!.version;
const press = (rowId: string, fieldId = "approve", who = owner, pageId = db): Promise<PressResult> => act({ action: "row.button", pageId, rowId, fieldId }, who);

test("a press runs the button's rule for that record only", async () => {
  await rules([rule("approve"), rule("close", { actions: [{ type: "set", field: "title", value: "Closed" }] })]);
  const a = await create({ title: "A", status: "New" }),
    b = await create({ title: "B", status: "New" });
  const before = await versionOf(a);
  const result = await press(a, "approve", editor);
  assert.equal(result.ran, 1);
  assert.equal(result.used, true);
  assert.equal(pressOutcome(result), "done");
  assert.equal(result.record!.cells.status, "Approved");
  assert.ok(result.record!.version > before);
  assert.equal(result.rowVersion, result.record!.version);
  assert.deepEqual([(await cellsOf(a)).status, (await cellsOf(a)).title, (await cellsOf(b)).status], ["Approved", "A", "New"]);
  // The names of the rules stay with those who set them up.
  assert.doesNotMatch(JSON.stringify(result), /Rule approve/);
});

test("the press is in the record's activity, before what it changed", async () => {
  const rid = await create({ title: "Log", status: "New" });
  await press(rid, "approve", editor);
  const { entries } = await rowActivity(owner, db, rid);
  const pressed = entries.find((e) => e.kind === "pressed")!;
  assert.equal(pressed.field?.name, "Approve");
  assert.equal(pressed.actor.name, "editor");
  assert.ok(entries.findIndex((e) => e.kind === "change") < entries.indexOf(pressed), "newest first: the change came after the press");
  // A hidden button's press is not told to those who may not see the button.
  await rules([rule("approve"), rule("hush")]);
  await press(rid, "hush");
  assert.equal((await rowActivity(owner, db, rid)).entries.filter((e) => e.kind === "pressed").length, 2);
  assert.equal((await rowActivity(editor, db, rid)).entries.filter((e) => e.kind === "pressed").length, 1);
});

test("conditions: nothing runs, and the answer says the button is used", async () => {
  await rules([rule("approve", { conditions: [{ field: "status", op: "eq", value: "Checked" }] })]);
  const rid = await create({ title: "Unchecked", status: "New" });
  const first = await press(rid);
  assert.deepEqual({ ran: first.ran, workflows: first.workflows, used: first.used, record: first.record }, { ran: 0, workflows: 0, used: true, record: undefined });
  assert.equal(pressOutcome(first), "conditions");
  assert.equal((await cellsOf(rid)).status, "New");
  await act({ action: "row.update", pageId: db, rowId: rid, version: await versionOf(rid), cells: { status: "Checked" } });
  assert.equal(pressOutcome(await press(rid)), "done");
});

test("a button no active rule uses says so and changes nothing", async () => {
  await rules([rule("approve", { enabled: false })]);
  const rid = await create({ title: "Idle", status: "New" });
  const version = await versionOf(rid);
  for (const field of ["approve", "idle"]) assert.equal(pressOutcome(await press(rid, field)), "unused");
  assert.equal(await versionOf(rid), version);
  assert.equal((await rowActivity(owner, db, rid)).entries.filter((e) => e.kind === "pressed").length, 0);
});

test("one button starts several rules", async () => {
  await rules([rule("approve"), rule("approve", { id: "second", actions: [{ type: "set", field: "title", value: "Renamed" }] })]);
  const rid = await create({ title: "Two", status: "New" });
  assert.equal((await press(rid)).ran, 2);
  const cells = await cellsOf(rid);
  assert.deepEqual([cells.status, cells.title], ["Approved", "Renamed"]);
});

test("who may not change the property of the record does not press it", async () => {
  await rules([rule("approve"), rule("close"), rule("hush")]);
  const rid = await create({ title: "Rights", status: "New" });
  const body = (fieldId: string, rowId = rid) => ({ action: "row.button", pageId: db, rowId, fieldId });
  await refused(body("approve"), 403, viewer);
  await assert.rejects(async () => await act(body("approve"), guest));
  await assert.rejects(async () => await act(body("approve"), stranger));
  // Locked for editors; hidden: as if it did not exist.
  await refused(body("close"), 403, editor);
  await refused(body("hush"), 404, editor);
  await refused(body("nope"), 404, editor);
  await refused(body("status"), 400, editor, /kein Knopf/);
  // A record only some may open or change.
  await act({ action: "row.access", pageId: db, rowId: rid, access: "readonly", grants: [] });
  await refused(body("approve"), 403, editor);
  await act({ action: "row.access", pageId: db, rowId: rid, access: "private", grants: [] });
  await assert.rejects(async () => await act(body("approve"), editor));
  // A record of another database, one in the trash.
  const other = await makeDatabase("Other");
  await refused(body("approve", await create({ title: "There" }, other)), 404);
  const gone = await create({ title: "Gone", status: "New" });
  await act({ action: "row.delete", pageId: db, rowId: gone, version: await versionOf(gone) });
  await refused(body("approve", gone), 404);
  // A locked page; a database in the trash.
  await act({ action: "page.update", pageId: db, patch: { locked: true } });
  await assert.rejects(async () => await act(body("approve")));
  await act({ action: "page.update", pageId: db, patch: { locked: false } });
  const trashedRow = await create({ title: "There too" }, other);
  await act({ action: "page.delete", pageId: other });
  await assert.rejects(async () => await act({ action: "row.button", pageId: other, rowId: trashedRow, fieldId: "approve" }));
  assert.equal((await cellsOf(rid)).status, "New", "nothing ran");
});

test("no value is ever written to a button", async () => {
  await rules([]);
  const rid = await create({ title: "Value", approve: "x" });
  assert.ok(!("approve" in (await cellsOf(rid))), "row.create");
  await refused({ action: "row.update", pageId: db, rowId: rid, version: await versionOf(rid), cells: { approve: "x" } }, 400);
  await assert.rejects(async () => await act({ action: "rows.bulk", pageId: db, operation: "update", rows: [{ id: rid, version: await versionOf(rid) }], cells: { approve: true } }));
  await act({ action: "rows.import", pageId: db, rows: [{ title: "Imported", approve: "x" }] }).catch(() => {});
  assert.equal((await all<{ cells: string }>("SELECT cells FROM rows WHERE page_id=?", db)).filter((r) => "approve" in JSON.parse(r.cells)).length, 0);
  await act({ action: "form.update", pageId: db, enabled: true, internal: false, anonymous: true });
  await saveFormSubmission(db, null, { title: "Form", approve: "x" }).catch(() => {});
  assert.equal((await all<{ cells: string }>("SELECT cells FROM rows WHERE page_id=?", db)).filter((r) => "approve" in JSON.parse(r.cells)).length, 0);
  // Nor by a rule.
  await assert.rejects(async () => await rules([rule("approve", { actions: [{ type: "set", field: "idle", value: "x" }] })]));
  assert.deepEqual(withoutButtonCells(fields, { title: "T", approve: 1 }), { title: "T" });
});

test("a property with values never becomes a button, nor a button another property", async () => {
  const d = await database(db);
  const changed = (fieldId: string, type: Field["type"]) => d.fields.map((f) => (f.id === fieldId ? { ...f, type } : f));
  const save = (list: Field[]) => ({ action: "database.update", pageId: db, version: d.version, fields: list, views: d.views });
  await refused(save(changed("status", "button")), 400);
  await refused(save(changed("approve", "text")), 400);
  await refused(save([{ id: "title", name: "Title", type: "button" }, ...d.fields.slice(1)]), 400);
  assert.equal(buttonLabel(d.fields.find((f) => f.id === "close")!), "Close it");
  assert.equal(buttonLabel(d.fields.find((f) => f.id === "approve")!), "Approve");
  await assert.rejects(async () => await act(save(d.fields.map((f) => (f.id === "close" ? { ...f, buttonLabel: "x".repeat(41) } : f)))));
  // A rule's trigger names a button that is there.
  await refused({ action: "database.settings", pageId: db, settings: { automations: [rule("status")] } }, 400);
  await assert.rejects(async () => await rules([rule("nope")]));
});

test("a locked column limit refuses a press that would exceed it, and nothing stays", async () => {
  const list = await makeDatabase("Limits");
  const own = await database(list);
  const board = { id: "limits", name: "Board", type: "board", groupBy: "status", filters: [], sorts: [], wip: { [groupKey("Approved")]: { max: 1, lock: true } } };
  await act({ action: "database.update", pageId: list, version: own.version, fields: own.fields, views: [...own.views, board] });
  await rules([rule("approve")], list);
  const first = await create({ title: "1", status: "New" }, list),
    second = await create({ title: "2", status: "New" }, list);
  await press(first, "approve", owner, list);
  await refused({ action: "row.button", pageId: list, rowId: second, fieldId: "approve" }, 409);
  assert.equal((await cellsOf(second)).status, "New");
  assert.equal((await rowActivity(owner, list, second)).entries.filter((e) => e.kind === "pressed").length, 0);
});

test("a rule opens in the canvas and the workflow runs on the press", async () => {
  const graph = automationToGraph(rule("approve") as never, db);
  assert.equal(graph.nodes[0].type, "trigger.record.button");
  assert.deepEqual(graphToAutomation(graph, { id: "r", name: "", enabled: true })?.trigger, { type: "button", field: "approve" });
  await rules([rule("approve"), rule("idle", { actions: [{ type: "set", field: "title", value: "Idle" }] })]);
  const made = await act({ action: "workflow.fromRule", pageId: db, automationId: "r-approve" });
  const activated = await act({ action: "workflow.activate", pageId: made.id });
  assert.equal(activated.ok, true, JSON.stringify(activated.issues));
  const rid = await create({ title: "Flow", status: "New" });
  const result = await press(rid, "approve", editor);
  assert.deepEqual([result.ran, result.workflows, result.used], [0, 1, true]);
  assert.equal((await cellsOf(rid)).status, "Approved");
  await drainWorkflows();
  // Another button does not start it.
  const other = await create({ title: "Other", status: "New" });
  assert.deepEqual([(await press(other, "idle")).ran, (await cellsOf(other)).status], [1, "New"]);
  // The property's settings name it, to those who may open the workflow.
  const seen = (who: Identity) => pageData(who, db) as Promise<{ buttonWorkflows?: Record<string, { id: string }[]> }>;
  assert.deepEqual((await seen(editor)).buttonWorkflows?.approve?.map((w) => w.id), [made.id]);
  assert.equal((await seen(viewer)).buttonWorkflows, undefined);
  await act({ action: "workflow.pause", pageId: made.id });
  assert.equal(pressOutcome(await press(other, "approve")), "unused");
});

test("share links and published pages never show a button, nor press one", async () => {
  await rules([rule("approve")]);
  const rid = await create({ title: "Shared", status: "New" });
  const token = (await act({ action: "share.create", pageId: db, role: "editor", includeChildren: false, name: "Guests" })).token as string;
  const shared = JSON.stringify(await sharedContent(token, db, rid));
  assert.doesNotMatch(shared, /Approve\b(?!d)|Close it|"button"/);
  await assert.rejects(async () => await mutateSharedContent(token, { action: "cells", pageId: db, rowId: rid, version: await versionOf(rid), cells: { approve: 1 } }));
  await assert.rejects(async () => await mutateSharedContent(token, { action: "row.button", pageId: db, rowId: rid, fieldId: "approve" }));
  await act({ action: "page.publish", pageId: db, enabled: true, allowCopy: true });
  const publicToken = (await one<{ public_token: string }>("SELECT public_token FROM pages WHERE id=?", db))!.public_token;
  assert.doesNotMatch(JSON.stringify(await publicPage(publicToken)), /Close it|"button"/);
  const copy = (await act({ action: "publication.copy", token: publicToken, workspaceId: wid, spaceId: space })).id as string;
  assert.deepEqual((await database(copy)).fields.map((f) => f.id), ["title", "status"]);
});

test("duplicates and backups keep the button and its rule together", async () => {
  // (r-approve went on as a workflow above.)
  await rules([rule("approve", { id: "kept" })]);
  const copy = (await act({ action: "page.duplicate", pageId: db })).id as string;
  const check = async (pageId: string) => {
    const d = await database(pageId);
    const trigger = (await databaseSettings(pageId)).automations!.find((a) => a.trigger.type === "button")!.trigger as { field: string };
    assert.equal(d.fields.find((f) => f.id === trigger.field)?.type, "button");
    const rid = await create({ title: "Copy", status: "New" }, pageId);
    await press(rid, trigger.field, owner, pageId);
    assert.equal((await cellsOf(rid)).status, "Approved");
  };
  await rules(((await databaseSettings(copy)).automations || []).map((a) => ({ ...a, enabled: true })), copy);
  await check(copy);
  const target = await createWorkspace(owner.id, "Restored");
  await importArchive(owner, target, await exportArchive(owner, wid));
  const restored = (await one<{ id: string }>("SELECT id FROM pages WHERE workspace_id=? AND title='Books'", target))!.id;
  await rules(((await databaseSettings(restored)).automations || []).map((a) => ({ ...a, enabled: true })), restored);
  await check(restored);
});

test("MCP adds a button and changes its label", async () => {
  const page = (await one<import("../lib/types").Page>("SELECT * FROM pages WHERE id=?", db))!;
  const fieldId = await addProperty(owner, page, { name: "Order", type: "button", buttonLabel: "Order now" });
  const field = async () => (await database(db)).fields.find((f) => f.id === fieldId)!;
  assert.deepEqual([(await field()).type, (await field()).buttonLabel], ["button", "Order now"]);
  await updateProperty(owner, page, "Order", { buttonLabel: "" });
  assert.equal((await field()).buttonLabel, undefined);
  await assert.rejects(async () => await updateProperty(owner, page, "Order", { type: "text" }), /Knopf/);
  await assert.rejects(async () => await updateProperty(owner, page, "Title", { buttonLabel: "x" }), /buttonLabel/);
});

test("checked first, then approved: a checkbox as the rule's condition", async () => {
  const list = await makeDatabase("Checked first", [...fields, { id: "checked", name: "Checked", type: "checkbox" }]);
  await rules([rule("approve", { conditions: [{ field: "checked", op: "eq", value: "true" }] })], list);
  const rid = await create({ title: "A", status: "New" }, list);
  assert.equal(pressOutcome(await press(rid, "approve", owner, list)), "conditions");
  await act({ action: "row.update", pageId: list, rowId: rid, version: await versionOf(rid), cells: { checked: true } });
  assert.equal(pressOutcome(await press(rid, "approve", owner, list)), "done");
  assert.equal((await cellsOf(rid)).status, "Approved");
});

test("the button is a real one, disabled with its reason for who may not press it", () => {
  const html = (more: Record<string, unknown>) =>
    renderToStaticMarkup(createElement(RecordButton, { rowId: "r", field: { id: "b", name: "Approve", type: "button" }, allowed: true, press: async () => null, ...more }));
  assert.match(html({}), /<button type="button" class="button record-button">/);
  assert.match(html({}), /title="Approve"/);
  assert.match(html({ allowed: false, reason: "Only owners" }), /title="Approve · Only owners"><button[^>]* disabled=""/);
});
