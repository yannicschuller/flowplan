// The undo of a duplicate (rows.bulk delete with each copy's text
// fingerprint, modules/databases/database-operations.ts) at the same moment
// as a save of a copy's text: the save is either refused by nothing and
// seen by the check (the copy stays, with the text), or it waits until the
// copy is in the trash – never lost. A cell edit of the copy at that moment
// (row.update or rows.bulk update) is kept (in the copy or the trash) or refused, never answered as saved
// and lost. On PostgreSQL the two run in parallel
// (DATABASE_URL, tests/helpers/postgres-backend.ts); on SQLite one after
// the other.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Y from "yjs";
import { z } from "zod";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-duplicate-undo-"));
process.env.APP_URL = "https://flowplan.example.test";
const { id, one, run } = await import("../modules/platform/db");
const { createWorkspace, createPage } = await import("../modules/workspaces/seed");
const { identityFromToken } = await import("../modules/auth/auth");
const { command } = await import("../modules/api/api");
import type { Identity } from "../modules/shared/types";

async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email,email_verified) VALUES(?,?,?,?,1)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  const token = randomBytes(16).toString("hex");
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600_000);
  return (await identityFromToken(token))!;
}

test("an undo of a duplicate and a save of the copy's text at the same moment never lose the text", async () => {
  const owner = await person("Owner");
  const editor = await person("Editor");
  const wid = await createWorkspace(owner.id, "W");
  await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
  const space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
  const db = await createPage(wid, space, owner.id, "Tasks", "database");
  const original = z.object({ id: z.string() }).parse(await command(owner, { action: "row.create", pageId: db, cells: { title: "Alpha" } }));
  const answer = z.object({ copies: z.array(z.object({ id: z.string(), document: z.string() })) });
  for (let round = 0; round < 12; round++) {
    const { copies } = answer.parse(await command(owner, { action: "rows.bulk", pageId: db, operation: "duplicate", rows: [{ id: original.id, version: 1 }] }));
    const copy = copies[0];
    const stored = (await one<{ state: Uint8Array; generation: string }>("SELECT state,generation FROM row_documents WHERE row_id=?", copy.id))!;
    const doc = new Y.Doc();
    Y.applyUpdate(doc, stored.state);
    const sv = Y.encodeStateVector(doc);
    const text = `Neu ${round}`;
    doc.transact(() => {
      const p = new Y.XmlElement("paragraph");
      p.insert(0, [new Y.XmlText(text)]);
      doc.getXmlFragment("default").push([p]);
    });
    const update = Buffer.from(Y.encodeStateAsUpdate(doc, sv)).toString("base64");
    const [undo, save] = await Promise.allSettled([
      command(owner, { action: "rows.bulk", pageId: db, operation: "delete", rows: [{ id: copy.id, version: 1, document: copy.document }] }),
      command(editor, { action: "row.document.sync", pageId: db, rowId: copy.id, generation: stored.generation, update }),
    ]);
    const kept = await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", copy.id);
    const trashed = await one<{ payload: string }>("SELECT payload FROM row_trash WHERE id=?", copy.id);
    if (save.status === "fulfilled") {
      // The text was saved: it is in the copy, or in the copy in the trash.
      const html = kept?.html ?? z.object({ document: z.object({ html: z.string() }) }).parse(JSON.parse(trashed!.payload)).document.html;
      assert.ok(html.includes(text), `round ${round}: the saved text is kept (undo ${undo.status})`);
    } else assert.equal(undo.status, "fulfilled", `round ${round}: the save failed only because the copy was gone`);
  }
});

test("an undo of a duplicate and a cell edit of the copy at the same moment: kept or refused, never lost", async () => {
  const owner = await person("Owner2");
  const editor = await person("Editor2");
  const wid = await createWorkspace(owner.id, "W2");
  await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
  const space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
  const db = await createPage(wid, space, owner.id, "Tasks", "database");
  const original = z.object({ id: z.string() }).parse(await command(owner, { action: "row.create", pageId: db, cells: { title: "Alpha" } }));
  const answer = z.object({ copies: z.array(z.object({ id: z.string(), document: z.string() })) });
  const titleOf = (cells: string | undefined) => (cells ? z.looseObject({ title: z.unknown() }).parse(JSON.parse(cells)).title : undefined);
  for (let round = 0; round < 12; round++) {
    const { copies } = answer.parse(await command(owner, { action: "rows.bulk", pageId: db, operation: "duplicate", rows: [{ id: original.id, version: 1 }] }));
    const copy = copies[0];
    const title = `Geändert ${round}`;
    const [undo, edit] = await Promise.allSettled([
      command(owner, { action: "rows.bulk", pageId: db, operation: "delete", rows: [{ id: copy.id, version: 1, document: copy.document }] }),
      command(editor, { action: "row.update", pageId: db, rowId: copy.id, version: 1, cells: { title } }),
    ]);
    if (edit.status !== "fulfilled") continue;
    const kept = await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", copy.id);
    const trashed = await one<{ payload: string }>("SELECT payload FROM row_trash WHERE id=?", copy.id);
    const cells = kept?.cells ?? z.object({ row: z.object({ cells: z.string() }) }).parse(JSON.parse(trashed!.payload)).row.cells;
    assert.equal(titleOf(cells), title, `round ${round}: the edit answered as saved is kept (undo ${undo.status})`);
  }
});

test("an undo of a duplicate and a bulk edit of the copy at the same moment: kept or refused, never lost", async () => {
  const owner = await person("Owner3");
  const editor = await person("Editor3");
  const wid = await createWorkspace(owner.id, "W3");
  await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
  const space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
  const db = await createPage(wid, space, owner.id, "Tasks", "database");
  const original = z.object({ id: z.string() }).parse(await command(owner, { action: "row.create", pageId: db, cells: { title: "Alpha" } }));
  const answer = z.object({ copies: z.array(z.object({ id: z.string(), document: z.string() })) });
  const titleOf = (cells: string | undefined) => (cells ? z.looseObject({ title: z.unknown() }).parse(JSON.parse(cells)).title : undefined);
  for (let round = 0; round < 12; round++) {
    const { copies } = answer.parse(await command(owner, { action: "rows.bulk", pageId: db, operation: "duplicate", rows: [{ id: original.id, version: 1 }] }));
    const copy = copies[0];
    const title = `Gesammelt ${round}`;
    const [undo, edit] = await Promise.allSettled([
      command(owner, { action: "rows.bulk", pageId: db, operation: "delete", rows: [{ id: copy.id, version: 1, document: copy.document }] }),
      command(editor, { action: "rows.bulk", pageId: db, operation: "update", rows: [{ id: copy.id, version: 1 }], cells: { title } }),
    ]);
    if (edit.status !== "fulfilled") continue;
    const kept = await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", copy.id);
    const trashed = await one<{ payload: string }>("SELECT payload FROM row_trash WHERE id=?", copy.id);
    const cells = kept?.cells ?? z.object({ row: z.object({ cells: z.string() }) }).parse(JSON.parse(trashed!.payload)).row.cells;
    assert.equal(titleOf(cells), title, `round ${round}: the bulk edit answered as saved is kept (undo ${undo.status})`);
  }
});
