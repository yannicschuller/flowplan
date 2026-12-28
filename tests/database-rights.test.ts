// What only some people may read or change in a database stays that way when
// pages move into another workspace, when a database rule or workflow runs,
// and when the database's settings are saved.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createdResult } from "./helpers/created-result";
import type { JsonMembers } from "../modules/shared/json-value";
import type { Field, Identity, Row } from "../modules/shared/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-database-rights-"));
const { id, run, one, all, transaction } = await import("../modules/platform/db");
const { command, database } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { databaseSettings } = await import("../modules/databases/database-settings-store");
const { automationToGraph } = await import("../modules/workflows/legacy");
const { processScheduledAutomations } = await import("../modules/workflows/automations");

async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  return { id: uid, name, email: "", groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const refused = async <T>(fn: () => Promise<T>, status: number, message?: RegExp) =>
  await assert.rejects(fn, (e: { status?: number; message?: string }) => e.status === status && (!message || message.test(e.message || "")));

// Olga owns the workspace, Emil edits in it and has one of his own.
const olga = await person("Olga"),
  emil = await person("Emil");
const wid = await createWorkspace(olga.id, "Firma"),
  own = await createWorkspace(emil.id, "Privat");
await run("INSERT INTO members VALUES(?,?,?)", wid, emil.id, "editor");
const spaceOf = async (w: string) => (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=? ORDER BY position LIMIT 1", w))!.id;
const space = await spaceOf(wid),
  ownSpace = await spaceOf(own);
const act = async <Input extends { action: string }>(who: Identity, body: Input) => await command(who, { workspaceId: wid, ...body });
const create = async <Input extends { action: string }>(who: Identity, body: Input) => createdResult(await act(who, body)).id;
const plain: Field[] = [
  { id: "title", name: "Name", type: "text" },
  { id: "status", name: "Status", type: "select", options: ["Open", "Done"] },
  { id: "note", name: "Notiz", type: "text" },
];
const guarded: Field[] = [
  ...plain,
  { id: "salary", name: "Gehalt", type: "text", access: { read: "owners" } },
  { id: "approved", name: "Freigabe", type: "text", access: { write: "owners" } },
];
async function newDatabase(fields: Field[], parentId?: string) {
  const pid = await create(olga, { action: "page.create", spaceId: space, title: "Personal", kind: "database", parentId });
  await act(olga, { action: "database.update", pageId: pid, version: (await database(pid)).version, fields, views: (await database(pid)).views });
  return pid;
}
const newRow = async (who: Identity, pageId: string, cells: Row["cells"]) => await create(who, { action: "row.create", pageId, cells });
const cells = async (rid: string) => JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rid))!.cells);
const update = async (who: Identity, pageId: string, rid: string, patch: Row["cells"]) =>
  await act(who, { action: "row.update", pageId, rowId: rid, version: (await one<{ version: number }>("SELECT version FROM rows WHERE id=?", rid))!.version, cells: patch });
const rules = async (who: Identity, pageId: string, automations: unknown[]) => await act(who, { action: "database.settings", pageId, settings: { automations } });
const carryOff = async (who: Identity, pageId: string) => await act(who, { action: "page.move", pageId, spaceId: ownSpace, parentId: null });
const workspaceOf = async (pageId: string) => (await one<{ workspace_id: string }>("SELECT workspace_id FROM pages WHERE id=?", pageId))!.workspace_id;

test("moving to another workspace: databases with restricted properties only by their owners", async () => {
  const pid = await newDatabase(guarded);
  await refused(() => carryOff(emil, pid), 403, /Nur Besitzer/);
  assert.equal(await workspaceOf(pid), wid);
  // Below another page, and in the trash.
  const top = await create(olga, { action: "page.create", spaceId: space, title: "Projekt", kind: "document" });
  const child = await newDatabase(guarded, top);
  await refused(() => carryOff(emil, top), 403, /Nur Besitzer/);
  await run("UPDATE pages SET deleted_at='2026-01-01 00:00:00' WHERE id=?", child);
  await refused(() => carryOff(emil, top), 403, /Nur Besitzer/);
  // Within the workspace nothing changes: there they stay an editor.
  await run("UPDATE pages SET deleted_at=NULL WHERE id=?", child);
  await act(emil, { action: "page.move", pageId: pid, spaceId: space, parentId: top });
});

test("moving to another workspace: records with rights of their own, also trashed or in versions", async () => {
  const pid = await newDatabase(plain);
  const rid = await newRow(olga, pid, { title: "Geheim" });
  await act(olga, { action: "row.access", pageId: pid, rowId: rid, access: "private", grants: [] });
  await refused(() => carryOff(emil, pid), 403, /Nur Besitzer/);
  await act(olga, { action: "row.delete", pageId: pid, rowId: rid });
  assert.ok(await one("SELECT 1 FROM row_trash WHERE id=?", rid));
  await refused(() => carryOff(emil, pid), 403, /Nur Besitzer/);
  await run("DELETE FROM row_trash WHERE id=?", rid);
  await run("DELETE FROM snapshots WHERE page_id=?", pid);
  const version = (access: string) =>
    JSON.stringify({ database: { fields: plain, views: [] }, rows: [{ id: rid, cells: { title: 'says "access":"private"' }, access }] });
  const sid = id();
  await run("INSERT INTO snapshots(id,page_id,html,title,created_by) VALUES(?,?,?,?,?)", sid, pid, version("private"), "v", olga.id);
  await refused(() => carryOff(emil, pid), 403, /Nur Besitzer/);
  // Nothing restricted any more: an editor of both workspaces moves it.
  await run("UPDATE snapshots SET html=? WHERE id=?", version("inherit"), sid);
  await carryOff(emil, pid);
  assert.equal(await workspaceOf(pid), own);
});

test("the owner still moves such a database", async () => {
  const pid = await newDatabase(guarded);
  await run("INSERT INTO members VALUES(?,?,?)", own, olga.id, "editor");
  await carryOff(olga, pid);
  assert.equal(await workspaceOf(pid), own);
  await run("DELETE FROM members WHERE workspace_id=? AND user_id=?", own, olga.id);
});

const onDone = (actions: unknown[], extra: JsonMembers = {}) => ({ id: "r", name: "Regel", trigger: { type: "changed", field: "status", to: "Done" }, actions, ...extra });

test("rules: an editor's placeholders do not read hidden properties", async () => {
  const pid = await newDatabase(guarded);
  const rule = onDone([{ type: "set", field: "note", value: "{{$trigger.record.fields | json}}" }]);
  await rules(emil, pid, [rule]);
  const rid = await newRow(olga, pid, { title: "A", salary: "4711", status: "Open" });
  await update(emil, pid, rid, { status: "Done" });
  let note: string = (await cells(rid)).note;
  assert.match(note, /Done/);
  assert.doesNotMatch(note, /4711/);
  // The trigger's other values: what the record had before.
  const stored = (await databaseSettings(pid)).automations![0];
  const trigger = automationToGraph(stored, pid, guarded).nodes[0].id;
  await rules(emil, pid, [onDone([{ type: "set", field: "note", value: `{{${trigger} | json}}` }])]);
  await update(emil, pid, rid, { status: "Open" });
  await update(olga, pid, rid, { status: "Done", salary: "4712" });
  note = (await cells(rid)).note;
  assert.match(note, /Done/);
  assert.doesNotMatch(note, /471[12]|salary/);
  // Messages of notifications as well.
  await rules(emil, pid, [onDone([{ type: "notify", to: emil.id, message: "Neu: {{$trigger.record.fields.salary}}" }])]);
  await update(emil, pid, rid, { status: "Open" });
  await update(emil, pid, rid, { status: "Done" });
  const notes = await all<{ body: string }>("SELECT body FROM notifications WHERE user_id=? AND kind='automation'", emil.id);
  assert.ok(notes.length);
  assert.ok(notes.every((n) => !/471/.test(n.body)));
});

test("rules: the owner's own rule may use them, also when an editor triggers it", async () => {
  const pid = await newDatabase(guarded);
  await rules(olga, pid, [onDone([{ type: "set", field: "note", value: "{{$trigger.record.fields.salary}}" }, { type: "set", field: "approved", value: "ja" }], { conditions: [{ field: "salary", op: "notempty", value: "" }] })]);
  const rid = await newRow(olga, pid, { title: "A", salary: "4711", status: "Open" });
  // The editor saves other settings, and switches the rule off and on: still the owner's rule.
  const [stored] = (await databaseSettings(pid)).automations!;
  await rules(emil, pid, [{ ...stored, enabled: false }]);
  await rules(emil, pid, [stored]);
  await update(emil, pid, rid, { status: "Done" });
  assert.deepEqual([(await cells(rid)).note, (await cells(rid)).approved], ["4711", "ja"]);
  // Changed by the editor, it would be theirs: refused, for what they may not use.
  await refused(() => rules(emil, pid, [{ ...stored, name: "Meine" }]), 400, /unbekannte Eigenschaft/);
});

test("rules: saving refuses what the person may not read or change, special values too", async () => {
  const pid = await newDatabase(guarded);
  for (const value of ["x", "@clear", "@today", "@actor", "", null]) {
    await refused(() => rules(emil, pid, [onDone([{ type: "set", field: "approved", value }])]), 403, /Freigabe/);
    await refused(() => rules(emil, pid, [onDone([{ type: "set", field: "salary", value }])]), 400, /unbekannte Eigenschaft/);
  }
  const note = [{ type: "set", field: "note", value: "x" }];
  await refused(() => rules(emil, pid, [onDone(note, { trigger: { type: "changed", field: "salary", to: "1" } })]), 400, /unbekannte Eigenschaft/);
  await refused(() => rules(emil, pid, [onDone(note, { conditions: [{ field: "salary", op: "eq", value: "1" }] })]), 400, /unbekannte Eigenschaft/);
  await refused(() => rules(emil, pid, [onDone([{ type: "notify", to: "field:salary", message: "" }])]), 400, /unbekannte Eigenschaft/);
  const daily = { id: "d", trigger: { type: "schedule", freq: "daily", interval: 1, time: "00:00", timeZone: "UTC" } };
  await refused(() => rules(emil, pid, [{ ...daily, actions: [{ type: "create", cells: { approved: "ja" } }] }]), 403, /Freigabe/);
  // Other settings do not name them either.
  await refused(() => act(emil, { action: "database.settings", pageId: pid, settings: { done: { field: "salary", values: ["1"] } } }), 400, /unbekannte Eigenschaft/);
  await act(olga, { action: "database.settings", pageId: pid, settings: { done: { field: "salary", values: ["1"] } } });
  // Set by the owner, they are no obstacle to the editor's settings.
  await act(emil, { action: "database.settings", pageId: pid, settings: { pointsField: null } });
});

test("a vocabulary is not coloured by a property hidden from whoever sets it (#1799)", async () => {
  const level: Field = { id: "level", name: "Stufe", type: "select", options: ["A", "B"], access: { read: "owners" } };
  const pid = await newDatabase([...plain, level]);
  const vocabulary = { style: "dotted", colorField: "level" };
  await refused(() => act(emil, { action: "database.settings", pageId: pid, settings: { vocabulary } }), 400, /unbekannte Eigenschaft/);
  await act(olga, { action: "database.settings", pageId: pid, settings: { vocabulary } });
  // The owner's choice stays when the editor changes something else.
  await act(emil, { action: "database.settings", pageId: pid, settings: { compactHeader: true } });
});

test("rules: rights count when the rule runs", async () => {
  const own: Field[] = [...plain, { id: "hit", name: "Treffer", type: "text" }];
  const pid = await newDatabase(own);
  await rules(emil, pid, [
    { ...onDone([{ type: "set", field: "note", value: "geprüft" }]), id: "a" },
    { ...onDone([{ type: "set", field: "hit", value: "ja" }], { conditions: [{ field: "note", op: "neq", value: "nie" }] }), id: "b" },
    { ...onDone([{ type: "set", field: "title", value: "{{$trigger.record.fields.title}}!" }]), id: "c" },
  ]);
  const limited = (access: Field["access"]) => own.map((f) => (f.id === "note" ? { ...f, access } : f));
  const schema = async (fields: Field[]) => await act(olga, { action: "database.update", pageId: pid, version: (await database(pid)).version, fields, views: (await database(pid)).views });
  const outcome = async () => {
    const rid = await newRow(olga, pid, { title: "A", note: "geheim", status: "Open" });
    await update(olga, pid, rid, { status: "Done" });
    const c = await cells(rid);
    return [c.title, c.note, c.hit];
  };
  // Only to be changed by owners: the rule leaves it alone, reading still works.
  await schema(limited({ write: "owners" }));
  assert.deepEqual(await outcome(), ["A!", "geheim", "ja"]);
  // Hidden: a rule asking about it no longer runs.
  await schema(limited({ read: "owners" }));
  assert.deepEqual(await outcome(), ["A!", "geheim", undefined]);
  // The rule's person is gone: only what everyone may read and change.
  await schema(own);
  assert.deepEqual(await outcome(), ["A!", "geprüft", "ja"]);
  await schema(limited({ read: "owners" }));
  await run("UPDATE users SET disabled=1 WHERE id=?", emil.id);
  assert.deepEqual(await outcome(), ["A!", "geheim", undefined]);
  await run("UPDATE users SET disabled=0 WHERE id=?", emil.id);
});

test("rules: a template sets only what the rule's person may change", async () => {
  const pid = await newDatabase(guarded);
  const source = await newRow(olga, pid, { title: "Vorlage", note: "Text", approved: "ja", salary: "1" });
  const template = await create(olga, { action: "row.template.save", pageId: pid, rowId: source, name: "V" });
  await rules(emil, pid, [onDone([{ type: "template", template }])]);
  const rid = await newRow(olga, pid, { title: "A", status: "Open" });
  await update(emil, pid, rid, { status: "Done" });
  const c = await cells(rid);
  assert.equal(c.note, "Text");
  assert.deepEqual([c.approved, c.salary], [undefined, undefined]);
  // Scheduled rules likewise.
  await rules(emil, pid, [{ id: "d", trigger: { type: "schedule", freq: "daily", interval: 1, time: "00:00", timeZone: "UTC" }, actions: [{ type: "create", template }] }]);
  const known = new Set((await all<{ id: string }>("SELECT id FROM rows WHERE page_id=?", pid)).map((r) => r.id));
  assert.equal(await transaction(async () => await processScheduledAutomations(Date.now() + 2 * 86_400_000)), 1);
  const made = (await all<{ id: string }>("SELECT id FROM rows WHERE page_id=?", pid)).find((r) => !known.has(r.id))!;
  const m = await cells(made.id);
  assert.deepEqual([m.note, m.approved, m.salary], ["Text", undefined, undefined]);
});
