// #1562: opening a whiteboard, or a sync that brings nothing new, is no
// edit: nobody is named as editor and followers are not told.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Y from "yjs";
import { z } from "zod";
import type { Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-opening-"));
const { run, one, id } = await import("../modules/platform/db");
const { createWorkspace, createPage } = await import("../modules/workspaces/seed");
const { command, pageData } = await import("../modules/api/api");
const { htmlState } = await import("../modules/document-model/document-server");

const person = async (name: string): Promise<Identity> => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
};
const anna = await person("Anna");
const ben = await person("Ben");
const wid = await createWorkspace(anna.id, "Team");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
const space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
const traces = async (pageId: string) => ({
  edits: Number((await one<{ n: number }>("SELECT COUNT(*) n FROM page_edits WHERE page_id=? AND user_id=?", pageId, ben.id))!.n),
  told: Number((await one<{ n: number }>("SELECT COUNT(*) n FROM notifications WHERE page_id=? AND user_id=? AND kind='change'", pageId, anna.id))!.n),
  at: (await one<{ updated_at: string }>("SELECT updated_at FROM pages WHERE id=?", pageId))!.updated_at,
});
const OLD = "2026-01-05 10:00:00";
const prepare = async (pageId: string) => {
  await command(anna, { action: "page.follow", pageId, follow: true });
  await run("DELETE FROM page_edits WHERE page_id=?", pageId);
  await run("UPDATE pages SET updated_at=? WHERE id=?", OLD, pageId);
};

test("a whiteboard: only a change of the board counts", async () => {
  const board = await createPage(wid, space, anna.id, "Board", "whiteboard");
  const { generation } = z.object({ whiteboard: z.object({ generation: z.string() }) }).parse(await pageData(anna, board)).whiteboard;
  await prepare(board);
  const sync = async (more: Record<string, unknown> = {}) => (await command(ben, { action: "whiteboard.sync", pageId: board, generation, ...more })) as { state: string };
  const { state } = await sync();
  await sync({ cursor: { x: 1, y: 2 } });
  // What the server has already.
  await sync({ update: state });
  assert.deepEqual(await traces(board), { edits: 0, told: 0, at: OLD });
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Buffer.from(state, "base64"));
  const before = Y.encodeStateVector(doc);
  const note = new Y.Map<unknown>(Object.entries({ type: "note", x: 0, y: 0, w: 100, h: 100, z: 0, text: "Idee", fill: "#ffffff" }));
  doc.getMap("items").set("n1", note);
  await sync({ update: base64(Y.encodeStateAsUpdate(doc, before)) });
  const after = await traces(board);
  assert.equal(after.edits, 1);
  assert.equal(after.told, 1);
  assert.notEqual(after.at, OLD);
  // Removing the note again is a change as well.
  await prepare(board);
  await sync({ update: base64(Y.encodeStateAsUpdate(doc)) });
  assert.equal((await traces(board)).edits, 0);
  doc.getMap("items").delete("n1");
  await sync({ update: base64(Y.encodeStateAsUpdate(doc)) });
  assert.equal((await traces(board)).edits, 1);
});

test("a document: the same content once more is no edit", async () => {
  const page = await createPage(wid, space, anna.id, "Text");
  const generation = String((await one<{ generation: string }>("SELECT generation FROM documents WHERE page_id=?", page))!.generation);
  const update = base64(htmlState("<p>Hallo</p>"));
  await prepare(page);
  await command(ben, { action: "document.sync", pageId: page, generation, update });
  assert.equal((await traces(page)).edits, 1);
  await prepare(page);
  await command(ben, { action: "document.sync", pageId: page, generation, update });
  assert.deepEqual({ ...(await traces(page)), told: 0 }, { edits: 0, told: 0, at: OLD });
});
