// "Duplicate" of a database (#1992, lib/database-copy.ts): the copy keeps
// what describes the database, nothing that shares or connects it, and
// nothing of a property the copier does not see.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity, Page } from "../lib/types";
import type { DatabaseSettings } from "../lib/database-settings-schema";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-database-copy-"));
const { id, run, one, all } = await import("../lib/db");
const { command, database, rows } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { databaseSettings, storeSettings } = await import("../lib/database-settings");
const { settingsSchema } = await import("../lib/database-settings-schema");
const { savePdfTemplate } = await import("../lib/pdf-templates");
const { pageRole } = await import("../lib/permissions");

async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
}
const ana = await person("ana"),
  ben = await person("ben");
const wid = await createWorkspace(ana.id, "Firma");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "owner");
const act = async (input: Record<string, unknown>, as = ana) => (await command(as, input)) as { id: string };
const team = (await act({ action: "space.create", workspaceId: wid, name: "Team" })).id;
const fields: Field[] = [
  { id: "title", name: "Name", type: "text" },
  { id: "status", name: "Status", type: "select", options: ["Offen", "Fertig"] },
  { id: "due", name: "Bis", type: "date" },
  { id: "points", name: "Punkte", type: "number" },
  { id: "who", name: "Wer", type: "person" },
  { id: "sprint", name: "Sprint", type: "sprint" },
  { id: "link", name: "Siehe", type: "relation" },
  { id: "clock", name: "SLA", type: "sla" },
  { id: "salary", name: "Gehalt", type: "number", access: { read: "owners", write: "owners" } },
  { id: "band", name: "Band", type: "formula", formula: 'prop("Gehalt")' },
  { id: "sum", name: "Kurz", type: "text", ai: { prompt: "{Name}" } },
];
const db = (await act({ action: "page.create", workspaceId: wid, spaceId: team, title: "Aufgaben", kind: "database", databaseKind: "empty" })).id;
const d = await database(db);
await act({
  action: "database.update",
  pageId: db,
  version: d.version,
  fields: fields.map((f) => (f.id === "link" ? { ...f, relationPage: db } : f)),
  views: [
    {
      ...d.views[0],
      filters: [],
      filterGroup: { kind: "group", join: "and", rules: [{ kind: "condition", field: "salary", op: "gt", value: "10" }, { kind: "condition", field: "status", op: "eq", value: "Offen" }] },
      sorts: [{ field: "salary", direction: "asc" }, { field: "title", direction: "asc" }],
      calculations: { salary: "sum", points: "sum" },
    },
  ],
});
const first = (await act({ action: "row.create", pageId: db, cells: { title: "Eins", salary: 9876.25, points: 3, sprint: "" } })).id;
await run("UPDATE rows SET cells=? WHERE id=?", JSON.stringify({ title: "Eins", salary: 9876.25, points: 3, sprint: "s1", clock: "missed", link: [first] }), first);
const template = (await act({ action: "row.template.save", pageId: db, rowId: first, name: "Vorlage" })).id;
await savePdfTemplate(ana, { databaseId: db, name: "Rechnung", source: "= PDF", isDefault: true });

const rule = (rid: string, actions: unknown[], extra: Record<string, unknown> = {}) => ({ id: rid, name: rid, trigger: { type: "created" }, conditions: [], actions, createdBy: ben.id, since: "2020-01-01T00:00:00.000Z", ...extra });
const full = settingsSchema.parse({
  done: { field: "status", values: ["Fertig"] },
  due: { field: "due" },
  workflow: { field: "status", transitions: { Offen: ["Fertig"] }, required: { Fertig: ["points", "salary"] }, ownersOnly: ["Fertig"] },
  automations: [
    rule("inside", [{ type: "set", field: "link", value: [first] }, { type: "template", template }], { conditions: [{ field: "link", op: "eq", value: first }] }),
    rule("weekly", [{ type: "create", template, cells: { status: "Offen" }, dates: { due: 3 } }], { trigger: { type: "schedule", freq: "weekly" } }),
    rule("notify", [{ type: "set", field: "points", value: 1 }, { type: "notify", to: ben.id, message: "Neu" }]),
    rule("task", [{ type: "task", target: "database", text: "Nachfassen", database: db }]),
    rule("replaced", [{ type: "set", field: "points", value: 1 }], { workflow: id() }),
    rule("secret", [{ type: "set", field: "salary", value: 1 }]),
  ],
  sprints: [{ id: "s1", name: "Sprint 1", start: "2026-01-01", end: "2026-01-14", state: "closed", completed: 5, committed: 8 }],
  sla: { enabled: true, since: "2020-01-01T00:00:00.000Z", hours: { days: [1, 2, 3], from: "09:00", to: "17:00", timeZone: "UTC" }, response: 60 },
  pointsField: "points",
  mentionColor: "status",
  vocabulary: { style: "wavy", colorField: "status", plural: true, spaces: [team] },
  study: { version: 1, front: { field: "title" }, back: { document: "all" } },
  compactHeader: true,
  lockComments: true,
  requesterRetentionDays: 30,
  git: { token: "tok", secret: "sec", createdAt: "2026-01-01" },
} satisfies Record<keyof DatabaseSettings, unknown>);
const original = JSON.stringify(full);

test("a copy keeps every setting that describes the database and no connection", async () => {
  await storeSettings(db, JSON.parse(original));
  // What shares and connects it.
  await run("INSERT INTO forms(page_id,token,enabled,internal,anonymous,config) VALUES(?,?,1,0,1,'{}')", db, id());
  await run("INSERT INTO webhooks(id,workspace_id,url,events,page_id,secret,created_by,created_at) VALUES(?,?,?,?,?,?,?,?)", id(), wid, "https://hook.example.test", "[]", db, "x", ana.id, 1);
  await run("INSERT INTO inbound_addresses(id,workspace_id,page_id,token,created_by,created_at) VALUES(?,?,?,?,?,?)", id(), wid, db, id(), ana.id, 1);
  const copy = (await act({ action: "page.duplicate", pageId: db })).id;
  const { automations, sla, git, ...rest } = await databaseSettings(copy);
  const { automations: _rules, sla: _sla, git: _git, ...expected } = JSON.parse(original);
  assert.deepEqual(rest, expected);
  assert.equal(git, undefined);
  assert.deepEqual({ ...sla, since: undefined }, { ...full.sla, since: undefined });
  const [row] = await rows(copy);
  assert.ok(Date.parse(sla!.since!) > Date.parse(`${row.created_at.replace(" ", "T")}Z`), "no clock for the copied records");
  assert.equal(row.cells.clock, undefined);
  assert.equal(row.cells.sprint, "s1");
  assert.equal(row.cells.salary, 9876.25);
  // Rules: those that stay inside, acting for the copier, on the copies.
  const templates = await all<{ id: string }>("SELECT id FROM row_templates WHERE page_id=?", copy);
  assert.deepEqual(automations!.map((a) => a.id), ["inside", "weekly", "secret"]);
  assert.ok(automations!.every((a) => a.createdBy === ana.id && a.since! > "2026"));
  assert.deepEqual(automations![0].actions, [{ type: "set", field: "link", value: [row.id] }, { type: "template", template: templates[0].id, mode: "empty" }]);
  assert.equal(automations![0].conditions[0].value, row.id);
  assert.equal((automations![1].actions[0] as { template: string }).template, templates[0].id);
  // Its PDF templates come along; links and connections do not.
  assert.deepEqual(await all("SELECT name,source,is_default,created_by FROM pdf_templates WHERE database_id=?", copy).then((x) => x.map((t) => ({ ...t }))), [{ name: "Rechnung", source: "= PDF", is_default: 1, created_by: ana.id }]);
  assert.equal(Number((await one<{ enabled: number }>("SELECT enabled FROM forms WHERE page_id=?", copy))!.enabled), 0);
  for (const table of ["webhooks", "inbound_addresses", "issue_sync_maps", "calendar_sync_mappings", "publications"])
    assert.equal(await one(`SELECT 1 FROM ${table} WHERE page_id=?`, copy), undefined, table);
  assert.equal(await one("SELECT 1 FROM share_links WHERE root_id=?", copy), undefined);
  assert.equal(await one("SELECT 1 FROM grants WHERE resource_id=?", copy), undefined);
  // The original is untouched.
  assert.deepEqual(await databaseSettings(db), JSON.parse(original));
});

test("AI properties of a copy keep the prompt and do not update by themselves", async () => {
  const stored = (await database(db)).fields.map((f) => (f.id === "sum" ? { ...f, ai: { prompt: "{Name}", auto: true, autoBy: ben.id } } : f));
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify(stored), db);
  const copy = (await act({ action: "page.duplicate", pageId: db })).id;
  assert.deepEqual((await database(copy)).fields.find((f) => f.id === "sum")!.ai, { prompt: "{Name}" });
});

test("the copy has the properties the copier sees", async () => {
  // An owner of the workspace, but only an editor of this page.
  await run("INSERT INTO grants(resource_id,user_id,group_id,role,resource_kind,workspace_id) VALUES(?,?,'','editor','page',?)", db, ben.id, wid);
  await storeSettings(db, { ...JSON.parse(original), pointsField: "salary", mentionColor: "status" });
  const copy = (await act({ action: "page.duplicate", pageId: db }, ben)).id;
  assert.equal(await pageRole(ben, (await one<Page>("SELECT * FROM pages WHERE id=?", copy))!), "owner");
  const got = await database(copy);
  assert.deepEqual(got.fields.map((f) => f.id), ["title", "status", "due", "points", "who", "sprint", "link", "clock", "sum"]);
  assert.deepEqual(got.views[0].filterGroup!.rules.map((r) => (r as { field: string }).field), ["status"]);
  assert.deepEqual(got.views[0].sorts.map((s) => s.field), ["title"]);
  assert.deepEqual(got.views[0].calculations, { points: "sum" });
  const settings = await databaseSettings(copy);
  assert.equal(settings.pointsField, undefined);
  assert.equal(settings.sprints![0].completed, undefined);
  assert.deepEqual(settings.workflow!.required, { Fertig: ["points"] });
  assert.deepEqual(settings.automations!.map((a) => a.id), ["inside", "weekly"]);
  const stored = JSON.stringify([
    await all("SELECT cells FROM rows WHERE page_id=?", copy),
    await all("SELECT cells FROM row_templates WHERE page_id=?", copy),
    await one("SELECT fields,views,settings,record_layout FROM databases WHERE page_id=?", copy),
  ]);
  for (const word of ["9876.25", "salary", "Gehalt", "band"]) assert.equal(stored.includes(word), false, word);
  // The copy's view can be saved as it is.
  await act({ action: "database.update", pageId: copy, version: got.version, fields: got.fields, views: got.views }, ben);
});

test("the copy of a space's vocabulary applies in the copied space", async () => {
  await storeSettings(db, JSON.parse(original));
  const space = (await one<{ version: number }>("SELECT version FROM spaces WHERE id=?", team))!;
  const copy = (await act({ action: "space.duplicate", spaceId: team, version: space.version, name: "Kopie", visibility: "private" })).id;
  const page = (await all<{ id: string; title: string }>("SELECT id,title FROM pages WHERE space_id=?", copy)).find((p) => p.title === "Aufgaben")!;
  assert.deepEqual((await databaseSettings(page.id)).vocabulary!.spaces, [copy]);
});
