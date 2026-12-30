// Vocabularies (#1799): the setting, who sees which terms (GET
// /api/vocabulary) and explanations, the personal switch, templates and
// imports.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity, Page } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-vocabulary-"));
const { run, id, one } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { command, bootstrap, database } = await import("../lib/api");
const { workspaceVocabulary, vocabularyExplanation, hasVocabulary } = await import("../lib/vocabulary-server");
const { importDatabaseSettings } = await import("../lib/archive-extras");
const { fittingVocabulary, vocabularyMarksOf } = await import("../lib/vocabulary");
const { htmlState } = await import("../lib/document-server");
const { rowDocumentData } = await import("../lib/row-documents");
const { readableDatabase } = await import("../lib/field-access");
const { databaseSettings } = await import("../lib/database-settings");

async function account(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
}
const owner = await account("Olga"),
  viewer = await account("Vera"),
  guest = await account("Gina"),
  stranger = await account("Sven");
const wid = await createWorkspace(owner.id, "Wissen");
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
await run("INSERT INTO members VALUES(?,?,?)", wid, guest.id, "editor");
const act = async (input: Record<string, unknown>, as = owner) => (await command(as, input)) as Record<string, unknown>;
await act({ action: "member.guest", workspaceId: wid, userId: guest.id, guest: true });
const team = (await bootstrap(owner, wid)).spaces[0].id;
const newDatabase = async (title: string, fields: Field[]) => {
  const pageId = ((await act({ action: "page.create", workspaceId: wid, spaceId: team, title, kind: "database" })) as { id: string }).id;
  const d = await database(pageId);
  await act({ action: "database.update", pageId, version: d.version, fields, views: d.views });
  return pageId;
};
const fields: Field[] = [
  { id: "title", name: "Begriff", type: "text" },
  { id: "area", name: "Bereich", type: "select", options: ["Technik", "Recht"], optionColors: { Technik: "teal", Recht: "red" } },
  { id: "internal", name: "Intern", type: "text", access: { read: "owners", write: "owners" } },
  { id: "definition", name: "Definition", type: "text" },
  { id: "aliases", name: "Aliasse", type: "aliases" },
];
const db = await newDatabase("Glossar", fields);
const row = async (cells: Record<string, unknown>) => ((await act({ action: "row.create", pageId: db, cells })) as { id: string }).id;
const sla = await row({ title: "SLA", aliases: ["Service Level", "X"], area: "Recht", internal: "Nur für uns", definition: "Eine **Zusage**" });
const secret = await row({ title: "Projekt Falke", definition: "Geheim" });
await row({ title: "Q" });
const settings = async (vocabulary: unknown, as = owner) => act({ action: "database.settings", pageId: db, settings: { vocabulary } }, as);
const names = async (as: Identity) => (await workspaceVocabulary(as, wid)).vocabularies.flatMap((v) => v.terms.map((t) => t.names[0]));

test("no vocabulary: nothing to load", async () => {
  assert.equal(await hasVocabulary(owner, wid), false);
  assert.equal((await bootstrap(owner, wid)).vocabulary, false);
  assert.deepEqual(await workspaceVocabulary(owner, wid), { vocabularies: [] });
  await assert.rejects(vocabularyExplanation(owner, db, sla), /Begriff nicht gefunden/);
});

test("switched on: titles and aliases with look, no contents", async () => {
  await settings({ style: "wavy", color: "blue", colorField: "area" });
  assert.equal((await bootstrap(owner, wid)).vocabulary, true);
  const { vocabularies } = await workspaceVocabulary(owner, wid);
  assert.deepEqual(vocabularies, [
    {
      id: db,
      title: "Glossar",
      style: "wavy",
      color: "blue",
      add: true,
      field: "title",
      // Where everyone may read it, not the owners' property before it.
      text: "definition",
      // One letter is no term ("X", "Q").
      terms: [
        { id: sla, names: ["SLA", "Service Level"], color: "red" },
        { id: secret, names: ["Projekt Falke"] },
      ],
    },
  ]);
  // A title of one letter is left out: said so, its names are all aliases (#1877).
  const short = await row({ title: "K", aliases: ["Kelvin"] });
  assert.deepEqual((await workspaceVocabulary(owner, wid)).vocabularies[0].terms[2], { id: short, names: ["Kelvin"], untitled: true });
  await act({ action: "row.delete", pageId: db, rowId: short });
  // A reader adds nothing.
  const seen = (await workspaceVocabulary(viewer, wid)).vocabularies[0];
  assert.equal(seen.add, undefined);
  assert.equal(seen.text, undefined);
});

test("only for readers: strangers, guests, private records, deleted and archived databases", async () => {
  assert.equal(await hasVocabulary(guest, wid), false);
  assert.deepEqual(await names(guest), []);
  assert.deepEqual(await names(stranger), []);
  for (const other of [guest, stranger]) await assert.rejects(vocabularyExplanation(other, db, sla), /Begriff nicht gefunden/);
  await act({ action: "row.access", pageId: db, rowId: secret, access: "private", grants: [] });
  assert.deepEqual(await names(viewer), ["SLA"]);
  assert.deepEqual(await names(owner), ["SLA", "Projekt Falke"]);
  await assert.rejects(vocabularyExplanation(viewer, db, secret), /Begriff nicht gefunden/);
  assert.equal((await vocabularyExplanation(owner, db, secret)).text, "Geheim");
  // Shared with the guest: from then on.
await act({ action: "grant.set", resourceId: db, userId: guest.id, role: "viewer" });
  assert.deepEqual(await names(guest), ["SLA"]);
  await run("UPDATE pages SET archived_at=? WHERE id=?", new Date().toISOString(), db);
  assert.deepEqual(await names(owner), []);
  await run("UPDATE pages SET archived_at=NULL,deleted_at=? WHERE id=?", new Date().toISOString(), db);
  assert.deepEqual(await names(owner), []);
  await assert.rejects(vocabularyExplanation(owner, db, sla), /Begriff nicht gefunden/);
  await run("UPDATE pages SET deleted_at=NULL WHERE id=?", db);
});

test("the explanation: the content, else the first text the person may read", async () => {
  const asOwner = await vocabularyExplanation(owner, db, sla);
  assert.equal(asOwner.text, "Nur für uns");
  const asViewer = await vocabularyExplanation(viewer, db, sla);
  assert.equal(asViewer.text, "Eine **Zusage**");
  assert.deepEqual(asViewer.aliases, ["Service Level", "X"]);
  assert.equal(asViewer.vocabulary, "Glossar");
  const { generation } = await rowDocumentData(owner, db, sla);
  await act({ action: "row.document.sync", pageId: db, rowId: sla, generation, update: Buffer.from(htmlState("<p>Eine <strong>Zusage</strong><script>alert(1)</script> mit <em>Frist</em>.</p>" + "<p>mehr</p>".repeat(30))).toString("base64") });
  const written = await vocabularyExplanation(viewer, db, sla);
  assert.match(written.html!, /<strong>Zusage<\/strong>/);
  assert.doesNotMatch(written.html!, /script/);
  assert.equal(written.text, undefined);
  assert.equal(written.truncated, true);
  assert.equal(written.html!.match(/mehr/g)!.length, 19);
  // Nothing of the marks is stored.
  assert.doesNotMatch((await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", sla))!.html, /vocabulary/);
});

test("the setting is checked", async () => {
  await assert.rejects(settings({ style: "dotted", colorField: "definition" }), /Auswahl-Eigenschaft/);
  await assert.rejects(settings({ style: "blink" }));
  await assert.rejects(settings({ style: "dotted", color: "#ff0000" }));
  await assert.rejects(settings({ style: "dotted" }, viewer));
  await settings({});
  assert.deepEqual((await databaseSettings(db)).vocabulary, { style: "dotted" });
  // Its colour property is gone: dropped with the next change.
  await settings({ style: "solid", colorField: "area" });
  const d = await database(db);
  await act({ action: "database.update", pageId: db, version: d.version, fields: d.fields.filter((f) => f.id !== "area"), views: d.views });
  await act({ action: "database.settings", pageId: db, settings: { pointsField: null } });
  assert.deepEqual((await databaseSettings(db)).vocabulary, { style: "solid" });
});

test("imports and templates keep it, without a property that is gone", async () => {
  assert.deepEqual(fittingVocabulary({ style: "dashed", color: "pink", colorField: "area" }, fields), { style: "dashed", color: "pink", colorField: "area" });
  assert.deepEqual(fittingVocabulary({ style: "dashed", colorField: "gone" }, fields), { style: "dashed" });
  assert.equal(fittingVocabulary(undefined, fields), undefined);
  assert.equal(fittingVocabulary("yes", fields), undefined);
  const target = await newDatabase("Import", fields.slice(0, 1));
  const ctx = { user: owner.id, fields: fields.slice(0, 1), members: new Set([owner.id]), templates: new Map<string, string>(), person: (v: string) => v };
  await importDatabaseSettings(target, { vocabulary: { style: "dashed", colorField: "area" } }, ctx);
  assert.deepEqual((await databaseSettings(target)).vocabulary, { style: "dashed" });
});

test("with an -s at the end (#1965): off by default, told to readers, copied along", async () => {
  const listed = async (as: Identity) => (await workspaceVocabulary(as, wid)).vocabularies.find((v) => v.id === db)!;
  assert.equal("plural" in (await listed(owner)), false);
  await assert.rejects(settings({ style: "dotted", plural: "yes" }));
  await settings({ style: "dotted", plural: false });
  assert.equal("plural" in (await listed(owner)), false);
  await settings({ style: "dotted", plural: true });
  assert.equal((await listed(owner)).plural, true);
  assert.equal((await listed(viewer)).plural, true);
  // A template, an import, a whole archive.
  assert.deepEqual(fittingVocabulary({ style: "dashed", plural: true, colorField: "gone" }, fields), { style: "dashed", plural: true });
  const target = await newDatabase("Import mit s", fields.slice(0, 1));
  const ctx = { user: owner.id, fields: fields.slice(0, 1), members: new Set([owner.id]), templates: new Map<string, string>(), person: (v: string) => v };
  await importDatabaseSettings(target, { vocabulary: { style: "dashed", plural: true } }, ctx);
  assert.deepEqual((await databaseSettings(target)).vocabulary, { style: "dashed", plural: true });
  const { exportArchive, importArchive } = await import("../lib/archive");
  const other = await createWorkspace(owner.id, "Kopie mit s");
  await importArchive(owner, other, await exportArchive(owner, wid));
  const there = (await one<{ id: string }>("SELECT id FROM pages WHERE workspace_id=? AND title='Glossar'", other))!;
  assert.equal((await databaseSettings(there.id)).vocabulary?.plural, true);
  await act({ action: "database.settings", pageId: target, settings: { vocabulary: null } });
  await settings({ style: "solid" });
  assert.deepEqual((await databaseSettings(db)).vocabulary, { style: "solid" });
});

test("only in chosen spaces (#1879): checked, sub-spaces included, nobody learns of a space they cannot see", async () => {
  const newSpace = async (name: string, extra: Record<string, unknown> = {}) => (await act({ action: "space.create", workspaceId: wid, name, ...extra })).id as string;
  const sales = await newSpace("Vertrieb"),
    below = await newSpace("Vertrieb Nord", { parentId: sales }),
    hidden = await newSpace("Vorstand", { private: true }),
    sealed = await newSpace("Tresor");
  await run("UPDATE spaces SET encrypted=1 WHERE id=?", sealed);
  const editor = await account("Edda");
  await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
  const foreignWid = await createWorkspace(owner.id, "Anderswo");
  const foreign = (await bootstrap(owner, foreignWid)).spaces[0].id;
  const spacesFor = async (as: Identity) => (await workspaceVocabulary(as, wid)).vocabularies.find((v) => v.id === db)?.spaces;
  const stored = async () => (await databaseSettings(db)).vocabulary?.spaces;
  const seen = async (as: Identity) => (await readableDatabase(as, (await one<Page>("SELECT * FROM pages WHERE id=?", db))!, await database(db))).settings?.vocabulary as Record<string, unknown> | undefined;

  for (const spaces of [[], [foreign], [sealed], [id()], [team, foreign]]) await assert.rejects(settings({ style: "dotted", spaces }), /Bereich/, JSON.stringify(spaces));
  // A space the editor cannot see reads like one that does not exist.
  await assert.rejects(settings({ style: "dotted", spaces: [hidden] }, editor), /nicht gefunden/);

  const saved = (await settings({ style: "dotted", spaces: [sales, hidden] })) as { vocabulary?: { spaces?: string[] } };
  assert.deepEqual(saved.vocabulary?.spaces, [sales, hidden]);
  assert.deepEqual((await spacesFor(owner))!.sort(), [sales, below, hidden].sort());
  assert.deepEqual((await spacesFor(editor))!.sort(), [sales, below].sort());
  assert.deepEqual(await seen(owner), { style: "dotted", spaces: [sales, hidden] });
  assert.deepEqual(await seen(editor), { style: "dotted", spaces: [sales], otherSpaces: true });

  // The editor saves what they see: the other one stays, and is not in the answer.
  const answer = (await settings({ style: "solid", spaces: [team], otherSpaces: true }, editor)) as { vocabulary?: Record<string, unknown> };
  assert.deepEqual(answer.vocabulary, { style: "solid", spaces: [team], otherSpaces: true });
  assert.deepEqual(await stored(), [team, hidden]);
  await settings({ style: "solid", spaces: [] }, editor);
  assert.deepEqual(await stored(), [hidden]);
  // Only in spaces they do not see: a reader gets nothing of it.
  assert.equal(await spacesFor(viewer), undefined);
  assert.deepEqual(await spacesFor(editor), []);

  // In the trash: nothing marked there, still chosen; back again: as before.
  await settings({ style: "dotted", spaces: [sales] });
  await run("UPDATE spaces SET deleted_at=? WHERE id=?", new Date().toISOString(), sales);
  assert.deepEqual(await spacesFor(owner), []);
  assert.deepEqual(await seen(owner), { style: "dotted", spaces: [], otherSpaces: true });
  await settings({ style: "wavy", spaces: [] });
  assert.deepEqual(await stored(), [sales]);
  await run("UPDATE spaces SET deleted_at=NULL WHERE id=?", sales);
  assert.deepEqual((await spacesFor(owner))!.sort(), [sales, below].sort());
  // Gone for good: nowhere, not suddenly everywhere; the look can still change.
  await run("DELETE FROM spaces WHERE id=?", below);
  await run("DELETE FROM spaces WHERE id=?", sales);
  assert.deepEqual(await spacesFor(owner), []);
  assert.deepEqual(await seen(owner), { style: "wavy", spaces: [] });
  await settings({ style: "dotted", spaces: [] });
  assert.deepEqual(await stored(), []);
  // Back to the whole workspace.
  await settings({ style: "dotted" });
  assert.equal(await spacesFor(owner), undefined);
  assert.equal((await names(viewer)).includes("SLA"), true);
});

test("spaces of another workspace never stay behind as a silent nowhere (#1879)", async () => {
  assert.deepEqual(fittingVocabulary({ style: "dashed", spaces: [team] }, fields), { style: "dashed" });
  const target = await newDatabase("Import mit Bereichen", fields.slice(0, 1));
  const ctx = { user: owner.id, fields: fields.slice(0, 1), members: new Set([owner.id]), templates: new Map<string, string>(), person: (v: string) => v };
  const imported = async (spaces: string[], map?: Map<string, string>) => {
    await run("UPDATE databases SET settings='{}' WHERE page_id=?", target);
    await importDatabaseSettings(target, { vocabulary: { style: "dashed", spaces } }, { ...ctx, ...(map ? { spaces: map } : {}) });
    return (await databaseSettings(target)).vocabulary;
  };
  assert.deepEqual(await imported(["old", "gone"], new Map([["old", team]])), { style: "dashed", spaces: [team] });
  assert.deepEqual(await imported(["gone"], new Map([["old", team]])), { style: "dashed" });
  assert.deepEqual(await imported(["old"]), { style: "dashed" });
  // A whole archive: the new spaces take the old ones' place.
  await settings({ style: "dotted", spaces: [team] });
  const { exportArchive, importArchive } = await import("../lib/archive");
  const copy = await createWorkspace(owner.id, "Kopie");
  await importArchive(owner, copy, await exportArchive(owner, wid));
  const there = (await one<{ id: string; space_id: string }>("SELECT id,space_id FROM pages WHERE workspace_id=? AND title='Glossar'", copy))!;
  assert.deepEqual((await databaseSettings(there.id)).vocabulary, { style: "dotted", spaces: [there.space_id] });
  // Moved into another workspace: applies in all of it.
  const away = await createWorkspace(owner.id, "Neu");
  await act({ action: "page.move", workspaceId: copy, pageId: there.id, spaceId: (await bootstrap(owner, away)).spaces[0].id, parentId: null });
  assert.deepEqual((await databaseSettings(there.id)).vocabulary, { style: "dotted" });
  await settings({ style: "dotted" });
});

test("the personal switch: on until switched off, for this person only", async () => {
  assert.equal(vocabularyMarksOf(undefined), true);
  assert.equal((await bootstrap(viewer, wid)).vocabularyMarks, true);
  assert.deepEqual(await act({ action: "profile.vocabularyMarks", vocabularyMarks: false }, viewer), { vocabularyMarks: false });
  assert.equal((await bootstrap(viewer, wid)).vocabularyMarks, false);
  assert.equal((await bootstrap(owner, wid)).vocabularyMarks, true);
  await assert.rejects(act({ action: "profile.vocabularyMarks", vocabularyMarks: "no" }, viewer));
});

test("switched off again: gone at once", async () => {
  await settings(null);
  assert.equal("vocabulary" in (await databaseSettings(db)), false);
  assert.deepEqual(await names(owner), []);
});
