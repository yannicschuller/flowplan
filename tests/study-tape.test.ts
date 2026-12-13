// Tape in notebooks (#814): strips stored per sheet beside the ink
// (notebook.sheet.tapes, modules/notebooks/notebook-organize-model.ts), kept by copies,
// the trash and archives, and image occlusion cards made from them
// (study.occlusion.create, modules/study/study-tape-cards.ts). Runs on SQLite and
// PostgreSQL (test:db).
import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-tape-"));
const { run, id, all } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { notebookSheets, notebookArchive, importNotebook } = await import("../modules/notebooks/notebook");
const { cleanTapes, tapeMasks, MAX_TAPES } = await import("../modules/notebooks/notebook-organize-model");
const { occlusionRecord } = await import("../modules/study/study-tape-cards");
const { parseOcclusion } = await import("../modules/document-model/study-occlusion");
const { studySettingsSchema } = await import("../modules/shared/study-schema");

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await account("tape-owner"),
  viewer = await account("tape-viewer");
const wid = await createWorkspace(owner.id, "Hefte");
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
const space = (await bootstrap(owner, wid)).spaces[0].id;
const create = async (title: string, kind: string, extra: { databaseKind?: string } = {}) =>
  createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: space, title, kind, ...extra })).id;
const nb = async <Input extends { action: string }>(user: Identity, data: Input) => await command(user, data);
const sheets = z.object({ sheets: z.array(z.object({ id: z.string() })) });
const duplicated = z.object({ created: z.array(z.string()) });
const deleted = z.object({ trashed: z.array(z.string()) });

test("tapes are cleaned: valid ids, sizes and colours, each id once, capped", () => {
  const tapes = cleanTapes([
    { id: "t1", x: 10.123, y: 20, w: 100, h: 30 },
    { id: "t2", x: 0, y: 0, w: 50, h: 20, color: "yellow" },
    { id: "t3", x: 0, y: 0, w: 50, h: 20, color: "blue" },
    { id: "t4", x: 0, y: 0, w: 50, h: 20, color: "#ff0000" },
    { id: "t1", x: 0, y: 0, w: 50, h: 20 },
    { id: "tiny", x: 0, y: 0, w: 2, h: 20 },
    { id: "bad id!", x: 0, y: 0, w: 50, h: 20 },
    { id: "far", x: 1e9, y: 0, w: 50, h: 20 },
    "junk",
  ]);
  assert.deepEqual(tapes, [
    { id: "t1", x: 10.12, y: 20, w: 100, h: 30 },
    { id: "t2", x: 0, y: 0, w: 50, h: 20, color: "yellow" },
    { id: "t3", x: 0, y: 0, w: 50, h: 20 },
    { id: "t4", x: 0, y: 0, w: 50, h: 20 },
  ]);
  assert.equal(cleanTapes(Array.from({ length: 300 }, (_, i) => ({ id: `t${i}`, x: 0, y: 0, w: 10, h: 10 }))).length, MAX_TAPES);
  assert.deepEqual(cleanTapes("nope"), []);
});

test("tapes become masks in proportions of the sheet, cut to it", () => {
  const masks = tapeMasks(
    [
      { id: "a", x: 59.5, y: 84.2, w: 119, h: 42.1 },
      { id: "b", x: -20, y: 800, w: 60, h: 100 },
      { id: "c", x: 700, y: 10, w: 50, h: 50 },
    ],
    { width: 595, height: 842 },
  );
  assert.deepEqual(masks, [
    { id: "a", shape: "rect", x: 0.1, y: 0.1, w: 0.2, h: 0.05 },
    { id: "b", shape: "rect", x: 0, y: 0.9501, w: 0.0672, h: 0.0499 },
  ]);
  // They are valid image occlusion masks.
  assert.equal(parseOcclusion({ v: 1, mode: "hide-all", masks })?.masks.length, 2);
});

test("notebook.sheet.tapes stores the strips; copies, the trash and archives keep them", async () => {
  const pid = await create("Vokabeln", "notebook");
  const [sid] = sheets.parse(await nb(owner, { action: "notebook.sheet.add", pageId: pid, count: 1 })).sheets.map((s) => s.id);
  const tapes = [
    { id: "t1", x: 72, y: 100, w: 200, h: 24 },
    { id: "t2", x: 72, y: 140, w: 160, h: 24, color: "pink" },
  ];
  await nb(owner, { action: "notebook.sheet.tapes", pageId: pid, sheetId: sid, tapes });
  assert.deepEqual((await notebookSheets(pid)).find((s) => s.id === sid)?.tapes, tapes);
  // Readers see them, but may not change them.
  await assert.rejects(nb(viewer, { action: "notebook.sheet.tapes", pageId: pid, sheetId: sid, tapes: [] }));
  await assert.rejects(nb(owner, { action: "notebook.sheet.tapes", pageId: pid, sheetId: "nope", tapes }));
  // Duplicating a sheet copies its tapes.
  const copy = duplicated.parse(await nb(owner, { action: "notebook.sheet.duplicate", pageId: pid, sheetId: sid })).created[0];
  assert.deepEqual((await notebookSheets(pid)).find((s) => s.id === copy)?.tapes, tapes);
  const copies = duplicated.parse(await nb(owner, { action: "notebook.sheets.duplicate", pageId: pid, sheetIds: [sid] })).created;
  assert.deepEqual((await notebookSheets(pid)).find((s) => s.id === copies[0])?.tapes, tapes);
  // Into the trash and back.
  const [trashId] = deleted.parse(await nb(owner, { action: "notebook.sheets.delete", pageId: pid, sheetIds: [copy] })).trashed;
  await nb(owner, { action: "notebook.trash.restore", pageId: pid, trashIds: [trashId] });
  assert.ok((await notebookSheets(pid)).some((s) => JSON.stringify(s.tapes) === JSON.stringify(tapes) && s.id === copy));
  // An archive and its import.
  const archive = await notebookArchive(pid);
  assert.ok(archive.sheets.some((s) => JSON.stringify(s.tapes) === JSON.stringify(tapes)));
  const target = await create("Importiert", "notebook");
  await importNotebook(target, archive, new Map(), owner.id);
  assert.ok((await notebookSheets(target)).some((s) => JSON.stringify(s.tapes) === JSON.stringify(tapes)));
  // Taking them all off.
  await nb(owner, { action: "notebook.sheet.tapes", pageId: pid, sheetId: sid, tapes: [] });
  assert.equal((await notebookSheets(pid)).find((s) => s.id === sid)?.tapes, undefined);
});

test("the occlusion record fits the deck's card type", () => {
  const fields: Field[] = [
    { id: "title", name: "Vorderseite", type: "text" },
    { id: "back", name: "Rückseite", type: "text" },
    { id: "type", name: "Kartentyp", type: "select", options: ["Vorder-/Rückseite", "Bildverdeckung"] },
  ];
  const card = { src: "/api/files/x", alt: "Blatt", title: "Heft – Blatt 1", occlusion: '{"v":1,"mode":"hide-all","masks":[]}' };
  const byField = occlusionRecord(studySettingsSchema.parse({ version: 1, type: { field: "type" }, front: { field: "title" }, back: { field: "back" } }), fields, card);
  assert.deepEqual(byField?.cells, { type: "Bildverdeckung", title: "Heft – Blatt 1" });
  assert.match(byField!.html, /<img src="\/api\/files\/x" alt="Blatt" data-occlusion="\{&quot;v&quot;:1/);
  const fixed = occlusionRecord(studySettingsSchema.parse({ version: 1, type: { fixed: "occlusion" }, front: { field: "title" }, back: { field: "back" } }), fields, card);
  assert.deepEqual(fixed?.cells, { title: "Heft – Blatt 1" });
  assert.equal(occlusionRecord(studySettingsSchema.parse({ version: 1, front: { field: "title" }, back: { field: "back" } }), fields, card), null, "a deck of basic cards only");
  // A type property without an option for it: the option comes by its name.
  const plain: Field[] = [fields[0], fields[1], { id: "type", name: "Typ", type: "select", options: ["Basic"] }];
  assert.equal(occlusionRecord(studySettingsSchema.parse({ version: 1, type: { field: "type" }, front: { field: "title" }, back: { field: "back" } }), plain, card)?.cells.type, "Bildverdeckung");
});

test("study.occlusion.create adds a record with one card per strip", async () => {
  const deck = await create("Karten", "database", { databaseKind: "flashcards" });
  const fid = id();
  await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", fid, deck, "blatt.png", "image/png", 10, owner.id);
  const masks = tapeMasks(
    [
      { id: "t1", x: 72, y: 100, w: 200, h: 24 },
      { id: "t2", x: 72, y: 140, w: 160, h: 24 },
    ],
    { width: 595, height: 842 },
  );
  const answer = z.object({ deckId: z.string(), cards: z.number() }).parse(await command(owner, { action: "study.occlusion.create", pageId: deck, fileId: fid, masks, title: "Vokabeln – Blatt 1" }));
  assert.equal(answer.deckId, deck);
  assert.equal(answer.cards, 2);
  const listed = z.object({ cards: z.array(z.object({ sub: z.string(), kind: z.string(), front: z.string() })) }).parse(await command(owner, { action: "study.cards", pageId: deck, zone: "UTC" }));
  assert.deepEqual(listed.cards.map((c) => [c.kind, c.sub]).sort(), [
    ["occlusion", "o:t1"],
    ["occlusion", "o:t2"],
  ]);
  // The picture must be a file of the deck; readers may not add records.
  await assert.rejects(command(owner, { action: "study.occlusion.create", pageId: deck, fileId: id(), masks }));
  await assert.rejects(command(viewer, { action: "study.occlusion.create", pageId: deck, fileId: fid, masks }));
  await assert.rejects(command(owner, { action: "study.occlusion.create", pageId: deck, fileId: fid, masks: [] }));
  assert.equal((await all("SELECT id FROM rows WHERE page_id=?", deck)).length, 1);
});
