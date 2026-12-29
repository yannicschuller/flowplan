// Quick capture: "+ Eigenschaft" and ">Title" (#821) – which properties a
// capture may set (GET /api/capture/fields), records of a relation by title
// (GET /api/capture/records), the shorthand's linked records in the preview
// and the save, and `fields` checked with the person's rights.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { Field, Identity } from "../lib/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-capture-fields-"));
process.env.FLOWPLAN_OCR = "0";
delete process.env.WHISPER_URL;
const { id, one, run } = await import("../lib/db");
const { command, bootstrap, database } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { withContentLocale } = await import("../lib/content-locale");
const D = await import("../lib/desktop-capture");

async function account(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as unknown as Identity;
}
const en = <T>(fn: () => T) => withContentLocale("en", fn);
const TODAY = new Date().toISOString().slice(0, 10);

const O = await account("fields-owner"),
  anna = await account("anna"),
  viewer = await account("fields-viewer");
const wid = await createWorkspace(O.id, "Fields");
const sid = (await bootstrap(O, wid)).spaces[0].id;
await run("INSERT INTO members VALUES(?,?,?)", wid, anna.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
await run("UPDATE users SET name=? WHERE id=?", "Adam Berg", anna.id);

async function makeDatabase(title: string, fields: Field[], spaceId = sid) {
  const pageId = ((await command(O, { action: "page.create", workspaceId: wid, spaceId, kind: "database", title })) as { id: string }).id;
  const current = await database(pageId);
  await command(O, { action: "database.update", pageId, version: current.version, fields, views: current.views });
  return pageId;
}
async function record(pageId: string, title: string, access = "inherit") {
  const rid = randomUUID();
  await run("INSERT INTO rows(id,page_id,cells,position,created_by,updated_by,access) VALUES(?,?,?,?,?,?,?)", rid, pageId, JSON.stringify({ title }), Date.now(), O.id, O.id, access);
  return rid;
}

const projects = await makeDatabase("Projekte", [{ id: "title", name: "Name", type: "text" }]);
const hojkant = await record(projects, "094 - Højkant");
const nordlys = await record(projects, "095 - Nordlys");
const hidden = await record(projects, "097 - Geheim", "private");
const clients = await makeDatabase("Kunden", [{ id: "title", name: "Name", type: "text" }]);
const aps = await record(clients, "Højkant ApS");
// A database in a private space anna has no role in.
const vault = ((await command(O, { action: "space.create", workspaceId: wid, name: "Tresor", private: true })) as { id: string }).id;
const secrets = await makeDatabase("Geheimnisse", [{ id: "title", name: "Name", type: "text" }], vault);
const secretRecord = await record(secrets, "Plan B");

const tasks = await makeDatabase("Aufgaben", [
  { id: "title", name: "Name", type: "text" },
  { id: "due", name: "Deadline", type: "date" },
  { id: "who", name: "Assignee", type: "person" },
  { id: "type", name: "Type", type: "select", options: ["PROD", "DEV"] },
  { id: "proj", name: "Projekt", type: "relation", relationPage: projects },
  { id: "client", name: "Kunde", type: "relation", relationPage: clients },
  { id: "vault", name: "Tresor", type: "relation", relationPage: secrets },
  { id: "budget", name: "Budget", type: "number" },
  { id: "done", name: "Erledigt", type: "checkbox" },
  { id: "notes", name: "Notiz", type: "text" },
  { id: "calc", name: "Formel", type: "formula", formula: "1+1" },
  { id: "owners", name: "Nur Besitzer", type: "text", access: { write: "owners" } },
  { id: "secret", name: "Unsichtbar", type: "text", access: { read: "owners", write: "owners" } },
  { id: "files", name: "Dateien", type: "files" },
  { id: "created", name: "Erstellt", type: "created_at" },
]);
const notes = ((await command(O, { action: "page.create", workspaceId: wid, spaceId: sid, title: "Notes", kind: "document" })) as { id: string }).id;
const cellsOf = async (rowId: string) => JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rowId))!.cells) as Record<string, unknown>;
const save = (user: Identity, body: Record<string, unknown>) => en(() => D.desktopCaptureSave(user, { targetId: tasks, today: TODAY, timeZone: "Europe/Berlin", ...body }));

test("fields: only properties the person may set, never computed, hidden, read-only or unreadable relations", async () => {
  const owner = await en(() => D.captureFields(O, { target: tasks }));
  const names = (r: { fields: { name: string }[] }) => r.fields.map((f) => f.name);
  assert.deepEqual(names(owner), ["Deadline", "Assignee", "Type", "Projekt", "Kunde", "Tresor", "Budget", "Erledigt", "Notiz", "Nur Besitzer", "Unsichtbar"]);
  const mine = await en(() => D.captureFields(anna, { target: tasks }));
  // No title, formula, files, created; neither the owners-only nor the hidden
  // property; no relation into a database anna may not read.
  assert.deepEqual(names(mine), ["Deadline", "Assignee", "Type", "Projekt", "Kunde", "Budget", "Erledigt", "Notiz"]);
  const byName = new Map(mine.fields.map((f) => [f.name, f as Record<string, unknown>]));
  assert.deepEqual(byName.get("Type")!.options, ["PROD", "DEV"]);
  assert.deepEqual(byName.get("Projekt")!.relation, { title: "Projekte" });
  assert.equal(byName.get("Projekt")!.multiple, true);
  assert.equal(byName.get("Assignee")!.multiple, false);
  assert.ok(mine.members.some((m) => m.id === anna.id && m.name === "Adam Berg"), "members for the person picker");
  // A page has none; viewers and outsiders get nothing.
  assert.deepEqual((await en(() => D.captureFields(O, { target: notes }))).fields, []);
  await assert.rejects(en(() => D.captureFields(viewer, { target: tasks })), (e: { status?: number }) => e.status === 403);
  const outsider = await account("outsider");
  await assert.rejects(en(() => D.captureFields(outsider, { target: tasks })), (e: { status?: number }) => e.status === 404);
});

test("fields: a date property that shows 12 hours says so, others are read as 24 (#867)", async () => {
  const current = await database(tasks);
  const fields = current.fields.map((f: Field) => (f.id === "due" ? { ...f, timeFormat: "12" } : f));
  await command(O, { action: "database.update", pageId: tasks, version: current.version, fields, views: current.views });
  const due = (await en(() => D.captureFields(O, { target: tasks }))).fields.find((f: { id: string }) => f.id === "due") as { timeFormat?: string };
  assert.equal(due.timeFormat, "12");
  const back = await database(tasks);
  await command(O, { action: "database.update", pageId: tasks, version: back.version, fields: back.fields.map((f: Field) => (f.id === "due" ? { ...f, timeFormat: undefined } : f)), views: back.views });
  const again = (await en(() => D.captureFields(O, { target: tasks }))).fields.find((f: { id: string }) => f.id === "due") as { timeFormat?: string };
  assert.equal(again.timeFormat, undefined);
});

test("records: by title, case and accents aside, only those the person may read", async () => {
  const found = await en(() => D.captureRecords(anna, { target: tasks, field: "proj", q: "hojkant" }));
  assert.deepEqual(found.records, [{ id: hojkant, title: "094 - Højkant" }]);
  const all = (await en(() => D.captureRecords(anna, { target: tasks, field: "proj", q: "" }))).records.map((r) => r.title).sort();
  assert.deepEqual(all, ["094 - Højkant", "095 - Nordlys"], "the private record stays hidden");
  assert.ok((await en(() => D.captureRecords(O, { target: tasks, field: "proj", q: "geheim" }))).records.some((r) => r.id === hidden), "its creator sees it");
  // Not a capturable relation for anna: the vault and a plain property.
  await assert.rejects(en(() => D.captureRecords(anna, { target: tasks, field: "vault", q: "" })), (e: { status?: number }) => e.status === 404);
  await assert.rejects(en(() => D.captureRecords(anna, { target: tasks, field: "notes", q: "" })), (e: { status?: number }) => e.status === 404);
  await assert.rejects(en(() => D.captureRecords(viewer, { target: tasks, field: "proj", q: "" })), (e: { status?: number }) => e.status === 403);
});

test("preview: >Title and >Property: Title as relation chips, ambiguous ones offer candidates", async () => {
  const p = await en(() => D.capturePreview(anna, { targetId: tasks, text: "Production day tomorrow @adam #PROD >Projekt: 094 - Højkant", today: TODAY }));
  assert.equal(p.title, "Production day");
  assert.deepEqual(
    p.chips.map((c) => [c.kind, c.field?.name, c.label]),
    [
      ["date", "Deadline", p.chips[0].label],
      ["person", "Assignee", "Adam Berg"],
      ["tag", "Type", "PROD"],
      ["relation", "Projekt", "094 - Højkant"],
    ],
  );
  // #1121: each chip names the type of the property it fills, for its icon.
  assert.deepEqual(p.chips.map((c) => c.type), ["date", "person", "select", "relation"]);
  // Without the name: the exact title wins over "Højkant ApS".
  const exact = await en(() => D.capturePreview(anna, { targetId: tasks, text: "Production day tomorrow >094 - Højkant", today: TODAY }));
  assert.equal(exact.title, "Production day");
  assert.deepEqual(exact.chips.find((c) => c.kind === "relation")?.field, { id: "proj", name: "Projekt" });
  // ">09" may mean two projects: text, with both to pick from.
  const two = (await en(() => D.capturePreview(anna, { targetId: tasks, text: "Call >09", today: TODAY }))).chips[0];
  assert.equal(two.applies, false);
  assert.deepEqual(two.candidates?.map((c) => c.id).sort(), [hojkant, nordlys].sort());
  // Records anna may not read are never matched or offered.
  for (const text of ["x >Geheim", "x >Plan B"]) assert.deepEqual((await en(() => D.capturePreview(anna, { targetId: tasks, text, today: TODAY }))).chips, []);
  // A removed chip stays text.
  const id = p.chips[3].id;
  const kept = await en(() => D.capturePreview(anna, { targetId: tasks, text: "Production day >Projekt: 094 - Højkant", today: TODAY, literal: [id] }));
  assert.equal(kept.title, "Production day >Projekt: 094 - Højkant");
});

test("save: >Title links the record; fields are checked with the person's rights", async () => {
  const saved = await save(anna, {
    text: "Production day >Projekt: 094 - Højkant",
    fields: { client: [aps], budget: 1200, done: true, notes: "Bring cables", type: "DEV", who: anna.id, due: `${TODAY}T09:30` },
  });
  assert.equal(saved.kind, "record");
  assert.deepEqual(saved.skipped, []);
  const c = await cellsOf(saved.rowId!);
  assert.equal(c.title, "Production day");
  assert.deepEqual(c.proj, [hojkant]);
  assert.deepEqual(c.client, [aps]);
  assert.equal(c.budget, 1200);
  assert.equal(c.done, true);
  assert.equal(c.notes, "Bring cables");
  assert.equal(c.type, "DEV");
  assert.equal(c.who, anna.id);
  assert.equal(new Date(String(c.due)).toLocaleString("sv-SE", { timeZone: "Europe/Berlin" }).slice(0, 16), `${TODAY} 09:30`);
  // A relation set both ways gathers; the text's priority stays.
  const both = await save(anna, { text: "Both >094 - Højkant", fields: { proj: [nordlys] } });
  assert.deepEqual(((await cellsOf(both.rowId!)).proj as string[]).sort(), [hojkant, nordlys].sort());
  // Never trusted: unreadable records, unknown options, read-only, hidden,
  // computed and unknown properties are left out (and named) – the capture
  // itself is saved.
  const refused = await save(anna, {
    text: "Refused",
    fields: { proj: [hidden], vault: [secretRecord], type: "NOPE", owners: "x", secret: "x", calc: "x", created: "2020-01-01", files: ["/api/files/x"], nope: 1, budget: "many" },
  });
  const r = await cellsOf(refused.rowId!);
  assert.equal(r.title, "Refused");
  for (const key of ["proj", "vault", "type", "owners", "secret", "budget"]) assert.ok(r[key] === undefined || r[key] === "" || (Array.isArray(r[key]) && !(r[key] as unknown[]).length), key);
  assert.deepEqual([...(refused.skipped || [])].sort(), ["Budget", "Dateien", "Erstellt", "Formel", "Nur Besitzer", "Projekt", "Tresor", "Type", "Unsichtbar", "nope"].sort());
  // Multipart sends fields as JSON text.
  const multipart = await save(anna, { text: "As text", fields: JSON.stringify({ done: true }) });
  assert.equal((await cellsOf(multipart.rowId!)).done, true);
  // A page takes no properties.
  const page = await save(anna, { targetId: notes, text: "Note", fields: { done: true } });
  assert.equal(page.kind, "append");
});

test("fields: each select says what the shorthand fills with it, by the parser's own decision", async () => {
  const many = Array.from({ length: 300 }, (_, i) => `t${i}`);
  const board = await makeDatabase("Board", [
    { id: "title", name: "Name", type: "text" },
    // Priority by its options (not named "Prio…"): never a tag.
    { id: "level", name: "Stufe", type: "select", options: ["Hoch", "Mittel", "Niedrig"] },
    { id: "kind", name: "Art", type: "select", options: ["Bug", "Idee"] },
    { id: "labels", name: "Tags", type: "multiselect", options: ["t0"] },
    // A second priority-like select: neither tag nor the priority.
    { id: "prio", name: "Prio 2", type: "select", options: ["A", "B"] },
    { id: "other", name: "Bereich", type: "multiselect", options: ["Web", "App"] },
  ]);
  // More options than an edit allows (a tag-backed property or an import can have them).
  const stored = await database(board);
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify(stored.fields.map((f: Field) => (f.id === "labels" ? { ...f, options: many } : f))), board);
  const r = await en(() => D.captureFields(O, { target: board }));
  const use = new Map(r.fields.map((f: { id: string; shorthand?: unknown }) => [f.id, f.shorthand]));
  assert.equal(use.get("level"), "priority");
  assert.equal(use.get("prio"), null);
  assert.equal(use.get("kind"), "tag");
  assert.equal(use.get("labels"), "tag");
  assert.equal(use.get("other"), "tag");
  // Multi-selects first, the one named like tags first, then selects.
  assert.deepEqual(r.shorthandTags, ["labels", "other", "kind"]);
  // The picker still gets up to 500 options; the shorthand matches the first shorthandOptions.
  const labels = r.fields.find((f: { id: string }) => f.id === "labels") as { options: string[] };
  assert.equal(labels.options.length, 300);
  assert.equal(r.shorthandOptions, 200);
  const tagChip = async (word: string) => (await en(() => D.capturePreview(O, { targetId: board, text: `x #${word}`, today: TODAY }))).chips.find((c: { kind: string }) => c.kind === "tag");
  // Every option the window may suggest is one a save takes …
  for (const id of r.shorthandTags) {
    const f = r.fields.find((x: { id: string }) => x.id === id) as { options: string[] };
    for (const o of f.options.slice(0, r.shorthandOptions)) assert.ok((await tagChip(o))?.field, `#${o} is matched`);
  }
  // … and options past the cap or of the priority property are not.
  assert.equal((await tagChip("t250"))?.field, null);
  assert.equal((await tagChip("Hoch"))?.field, null);
  const prio = (await en(() => D.capturePreview(O, { targetId: board, text: "x !hoch", today: TODAY }))).chips.find((c: { kind: string }) => c.kind === "priority");
  assert.deepEqual(prio?.field, { id: "level", name: "Stufe" });
  // A page has no shorthand properties.
  assert.equal((await en(() => D.captureFields(O, { target: notes }))).shorthandTags, undefined);
});

// #1936: the browser's quick capture and the phone apps set them too.
test("capture.record and the apps' capture take `fields`, checked like the desktop app's", async () => {
  const board1936 = await makeDatabase("Figuren", [
    { id: "title", name: "Name", type: "text" },
    { id: "kind", name: "Art", type: "select", options: ["NPC", "Ort"] },
    { id: "bad", name: "Art 2", type: "select", options: ["A"] },
    { id: "tags", name: "Tags", type: "multiselect", options: ["Elf", "Zwerg"] },
    { id: "when", name: "Wann", type: "date" },
    { id: "link", name: "Projekt", type: "relation", relationPage: projects },
    { id: "done", name: "Fertig", type: "checkbox" },
    { id: "web", name: "Web", type: "url" },
    { id: "secret", name: "Geheim", type: "text", access: { write: "owners" } },
  ]);
  const template1937 = randomUUID();
  const due = new Date(Date.now() + 86_400_000).toISOString();
  const rowId = randomUUID();
  const body = { action: "capture.record", pageId: board1936, rowId, title: "Mira", text: "Notiz", fields: { kind: "NPC", tags: ["Elf"], when: due, link: [hojkant], done: true, secret: "x", bad: "NOPE" }, timeZone: "Europe/Berlin" };
  const made = (await command(anna, body)) as { rowId: string; skipped?: string[] };
  const cells = await cellsOf(rowId);
  assert.equal(cells.title, "Mira");
  assert.equal(cells.kind, "NPC");
  assert.deepEqual(cells.tags, ["Elf"]);
  assert.equal(cells.when, due);
  assert.deepEqual(cells.link, [hojkant]);
  assert.equal(cells.done, true);
  assert.deepEqual([...(made.skipped || [])].sort(), ["Art 2", "Geheim"]);
  assert.ok(cells.secret === undefined && !cells.bad);
  // Sent again after a lost answer: nothing changes.
  await command(anna, { ...body, fields: { kind: "Ort" } });
  assert.equal((await cellsOf(rowId)).kind, "NPC");
  await assert.rejects(async () => await command(viewer, { ...body, rowId: randomUUID() }));
  // A given link wins over the text's, which stays in the text.
  const url = (await command(anna, { action: "capture.record", pageId: board1936, title: "Karte", text: "https://a.example/x", fields: { web: "https://b.example/y" } })) as { rowId: string };
  assert.equal((await cellsOf(url.rowId)).web, "https://b.example/y");
  assert.match((await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", url.rowId))!.html, /a\.example/);

  const { widgetAction } = await import("../lib/mobile-widget-actions");
  const plain = (await widgetAction(anna, { action: "capture.note", targetId: board1936, title: "Turm", fields: { kind: "Ort", bad: "NOPE" } })) as { rowId: string; skipped?: string[] };
  assert.equal((await cellsOf(plain.rowId)).kind, "Ort");
  assert.deepEqual(plain.skipped, ["Art 2"]);
  // A record template (#1937): its values under those set here.
  await run("INSERT INTO row_templates(id,page_id,name,cells,html,is_default,created_by) VALUES(?,?,?,?,?,?,?)", template1937, board1936, "NPC", JSON.stringify({ kind: "NPC", tags: ["Elf"] }), "<p>Vorlagentext</p>", 0, O.id);
  assert.deepEqual((await D.captureFields(anna, { target: board1936 })).templates, [{ id: template1937, name: "NPC", default: false }]);
  const from = (await command(anna, { action: "capture.record", pageId: board1936, title: "Tova", templateId: template1937, fields: { tags: ["Zwerg"] } })) as { rowId: string };
  const made1937 = await cellsOf(from.rowId);
  assert.equal(made1937.kind, "NPC");
  assert.deepEqual(made1937.tags, ["Zwerg"]);
  assert.match((await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", from.rowId))!.html, /Vorlagentext/);
  const phone = (await widgetAction(anna, { action: "capture.note", targetId: board1936, title: "Ivo", parse: true, today: TODAY, templateId: template1937 })) as { rowId: string };
  assert.equal((await cellsOf(phone.rowId)).kind, "NPC");
  // With the shorthand: lists together, single values as picked.
  const both = (await widgetAction(anna, { action: "capture.note", targetId: board1936, title: "Wald #elf", parse: true, today: TODAY, locale: "de", fields: { tags: ["Zwerg"], kind: "Ort" } })) as { rowId: string };
  const merged = await cellsOf(both.rowId);
  assert.deepEqual([...(merged.tags as string[])].sort(), ["Elf", "Zwerg"]);
  assert.equal(merged.kind, "Ort");
});
