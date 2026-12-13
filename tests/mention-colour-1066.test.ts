// Coloured mentions of records (#1066): a database's "Erwähnungen färben
// nach …" setting names a select property; the answer for a record's link
// (GET /api/link-targets, modules/document-model/link-targets.ts) then carries the colour of
// the record's option – only when the setting is on, the value has a
// colour and the reader may read the record and the property.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity, Row } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-mention-colour-"));
const { run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap, database } = await import("../modules/api/api");
const { linkTargets } = await import("../modules/document-model/link-targets");
const { mentionColorCandidates, mentionColorField, mentionColorOf, mentionColorClass } = await import("../modules/document-model/mention-colors");
const { importDatabaseSettings } = await import("../modules/import-export/archive-extras");

test("which properties, which colour", () => {
  const fields: Field[] = [
    { id: "title", name: "Name", type: "text" },
    { id: "status", name: "Status", type: "select", options: ["Offen", "Done", "Später"], optionColors: { Offen: "purple" } },
    { id: "tags", name: "Tags", type: "multiselect", options: ["a"] },
    { id: "wtags", name: "Schlagworte", type: "multiselect", tagOptions: true },
  ];
  assert.deepEqual(mentionColorCandidates(fields).map((f) => f.id), ["status"]);
  assert.equal(mentionColorField(fields, { mentionColor: "status" })?.id, "status");
  // Not a select (any more), gone, or nothing chosen: no colours.
  assert.equal(mentionColorField(fields, { mentionColor: "tags" }), undefined);
  assert.equal(mentionColorField(fields, { mentionColor: "gone" }), undefined);
  assert.equal(mentionColorField(fields, {}), undefined);
  assert.equal(mentionColorField(fields, null), undefined);
  const status = fields[1];
  assert.equal(mentionColorOf(status, "Offen"), "purple");
  // A fixed word without an own colour keeps its earlier one; others none.
  assert.equal(mentionColorOf(status, "Done"), "green");
  assert.equal(mentionColorOf(status, "Später"), undefined);
  assert.equal(mentionColorOf(status, ""), undefined);
  assert.equal(mentionColorOf(status, "Unbekannt"), undefined);
  assert.equal(mentionColorOf(status, ["Offen"]), undefined);
  assert.equal(mentionColorClass("teal"), " mention-colored opt-teal");
  assert.equal(mentionColorClass("rainbow"), "");
  assert.equal(mentionColorClass(null), "");
});

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await account("Olga"),
  viewer = await account("Vera"),
  stranger = await account("Sven");
const wid = await createWorkspace(owner.id, "Roman");
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
const team = (await bootstrap(owner, wid)).spaces[0].id;
const act = async <Input extends { action: string }>(input: Input, as = owner) => await command(as, input);
const db = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: team, title: "Figuren", kind: "database" })).id;
const fields: Field[] = [
  { id: "title", name: "Name", type: "text" },
  { id: "role", name: "Rolle", type: "select", options: ["Held", "Schurke"], optionColors: { Held: "blue", Schurke: "red" } },
  { id: "secret", name: "Geheimnis", type: "select", options: ["Spion"], optionColors: { Spion: "pink" }, access: { read: "owners", write: "owners" } },
  { id: "notes", name: "Notizen", type: "text" },
];
{
  const d = await database(db);
  await act({ action: "database.update", pageId: db, version: d.version, fields, views: d.views });
}
const row = async (cells: Row["cells"]) => createdResult(await act({ action: "row.create", pageId: db, cells })).id;
const hero = await row({ title: "Aurelie", role: "Held", secret: "Spion" });
const villain = await row({ title: "Morgan", role: "Schurke" });
const nobody = await row({ title: "Passant" });
const key = (r: string) => `${db}:${r}`;
const colorOf = async (user: Identity, r: string) => (await linkTargets(user, [key(r)]))[key(r)]?.color;

test("without the setting the answer stays as it was", async () => {
  const answer = await linkTargets(owner, [key(hero), db]);
  assert.deepEqual(Object.keys(answer[key(hero)]).sort(), ["icon", "kind"]);
  assert.deepEqual(Object.keys(answer[db]).sort(), ["icon", "kind"]);
});

test("the colour of the record's option, once the setting names the property", async () => {
  await act({ action: "database.settings", pageId: db, settings: { mentionColor: "role" } });
  assert.equal(await colorOf(owner, hero), "blue");
  assert.equal(await colorOf(viewer, villain), "red");
  // A record without a value, and the database itself: no colour key.
  const answer = await linkTargets(owner, [key(nobody), db]);
  assert.ok(answer[key(nobody)] && !("color" in answer[key(nobody)]));
  assert.ok(answer[db] && !("color" in answer[db]));
  // A changed option shows at the next answer.
  await act({ action: "row.update", pageId: db, rowId: villain, cells: { role: "Held" }, base: { role: "Schurke" } });
  assert.equal(await colorOf(owner, villain), "blue");
  // A changed option colour too.
  {
    const d = await database(db);
    await act({ action: "database.update", pageId: db, version: d.version, fields: d.fields.map((f) => (f.id === "role" ? { ...f, optionColors: { Held: "teal", Schurke: "red" } } : f)), views: d.views });
  }
  assert.equal(await colorOf(owner, hero), "teal");
});

test("only for readers of the record and the property", async () => {
  await act({ action: "database.settings", pageId: db, settings: { mentionColor: "secret" } });
  assert.equal(await colorOf(owner, hero), "pink");
  // The viewer reads the record but not the property: the icon, no colour.
  const seen = (await linkTargets(viewer, [key(hero)]))[key(hero)];
  assert.ok(seen);
  assert.equal(seen.color, undefined);
  // Someone outside the workspace: nothing at all.
  assert.deepEqual(await linkTargets(stranger, [key(hero)]), {});
  // A private record: nothing for the viewer either.
  await act({ action: "database.settings", pageId: db, settings: { mentionColor: "role" } });
  await act({ action: "row.access", pageId: db, rowId: hero, access: "private", grants: [] });
  assert.deepEqual(await linkTargets(viewer, [key(hero)]), {});
  assert.equal(await colorOf(owner, hero), "teal");
});

test("the setting takes a select property only; switching off removes it", async () => {
  await assert.rejects(act({ action: "database.settings", pageId: db, settings: { mentionColor: "notes" } }), /Auswahl-Eigenschaft/);
  await assert.rejects(act({ action: "database.settings", pageId: db, settings: { mentionColor: "missing" } }), /Auswahl-Eigenschaft/);
  // Viewers may not change it.
  await assert.rejects(act({ action: "database.settings", pageId: db, settings: { mentionColor: "role" } }, viewer));
  await act({ action: "database.settings", pageId: db, settings: { mentionColor: null } });
  assert.equal((await database(db)).settings?.mentionColor, undefined);
  assert.equal(await colorOf(owner, villain), undefined);
  // A property that is gone: dropped when other settings are saved.
  await act({ action: "database.settings", pageId: db, settings: { mentionColor: "role" } });
  {
    const d = await database(db);
    await act({ action: "database.update", pageId: db, version: d.version, fields: d.fields.filter((f) => f.id !== "role"), views: d.views });
  }
  assert.equal(await colorOf(owner, villain), undefined);
  await act({ action: "database.settings", pageId: db, settings: { pointsField: null } });
  assert.equal((await database(db)).settings?.mentionColor, undefined);
});

test("imports keep the setting only with its property", async () => {
  const target = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: team, title: "Import", kind: "database" })).id;
  const ctx = { user: owner.id, fields, members: new Set([owner.id]), templates: new Map<string, string>(), person: (v: string) => v };
  await importDatabaseSettings(target, { mentionColor: "role" }, ctx);
  assert.equal((await database(target)).settings?.mentionColor, "role");
  await importDatabaseSettings(target, { mentionColor: "elsewhere" }, ctx);
  assert.equal((await database(target)).settings?.mentionColor, undefined);
});
