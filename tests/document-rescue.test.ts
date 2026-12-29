// Restoring a version (#943): the current state is kept as a version first,
// and what another device wrote in the old generation and could not send
// is merged into the restored document when it fits, or kept as a version
// of its own ("Nicht gesendete Änderungen von …") – never dropped.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Y from "yjs";
import type { Identity } from "../lib/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-document-rescue-"));
const { id, run, one, all } = await import("../lib/db");
const { command, bootstrap, pageData } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { htmlState, stateHtml } = await import("../lib/document-server");
const { applyHtml } = await import("../lib/shared-live");
const { rowDocumentData } = await import("../lib/row-documents");
const { mergeUnsent, replacedState } = await import("../lib/document-lineage");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Owner", "owner@test.invalid");
const owner: Identity = { id: uid, name: "Owner", email: "owner@test.invalid", groups: [], isAdmin: false, disabled: 0, created_at: "" };
const wid = await createWorkspace(owner.id, "Rescue"),
  boot = await bootstrap(owner, wid);
const act = async (body: Record<string, unknown>): Promise<any> => await command(owner, body);
const b64 = (u: Uint8Array) => Buffer.from(u).toString("base64");

// An editor on a device: the document as the server gave it, changed and
// saved through document.sync like the browser does.
async function device(pageId: string) {
  const data = (await pageData(owner, pageId)) as { state: string; generation: string };
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Buffer.from(data.state, "base64"));
  return {
    doc,
    generation: data.generation,
    write: (html: string) => applyHtml(doc, html),
    save: async () => await act({ action: "document.sync", pageId, generation: data.generation, update: b64(Y.encodeStateAsUpdate(doc)) }),
    rescue: async () => await act({ action: "document.rescue", pageId, update: b64(Y.encodeStateAsUpdate(doc)), device: "Firefox · Linux" }),
  };
}
const stored = async (pageId: string) => (await one<{ html: string; generation: string }>("SELECT html,generation FROM documents WHERE page_id=?", pageId))!;
const versions = async (pageId: string) =>
  await all<{ html: string; title: string; kind: string }>("SELECT html,title,kind FROM snapshots WHERE page_id=? ORDER BY created_at DESC,seq DESC", pageId);
const newPage = async (title: string) => (await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, kind: "document", title })).id as string;

test("restoring a version keeps the current state as a version first, unless the latest version holds it", async () => {
  const pageId = await newPage("Restore keeps");
  const a = await device(pageId);
  a.write("<p>Erste Fassung</p>");
  await a.save();
  const first = (await act({ action: "page.snapshot", pageId })).id as string;
  const b = await device(pageId);
  b.write("<p>Erste Fassung</p><p>Gerade getippt</p>");
  await b.save();
  const before = (await versions(pageId)).length;
  await act({ action: "snapshot.restore", pageId, snapshotId: first });
  assert.equal((await stored(pageId)).html, "<p>Erste Fassung</p>");
  const after = await versions(pageId);
  assert.equal(after.length, before + 1, "the state before the restore became a version");
  assert.equal(after[0].html, "<p>Erste Fassung</p><p>Gerade getippt</p>");
  // Restoring again right away: the current state equals the latest version
  // only when nothing changed – here it is the restored text, kept once.
  await act({ action: "snapshot.restore", pageId, snapshotId: first });
  assert.equal((await versions(pageId)).length, before + 2);
  await act({ action: "snapshot.restore", pageId, snapshotId: first });
  assert.equal((await versions(pageId)).length, before + 2, "an identical state is not kept twice");
});

test("unsent changes of the old generation merge into the restored document", async () => {
  const pageId = await newPage("Merge");
  const a = await device(pageId);
  a.write("<p>Alt</p><p>Mitte</p>");
  await a.save();
  const version = (await act({ action: "page.snapshot", pageId })).id as string;
  // Device A goes offline and writes a paragraph …
  const offline = await device(pageId);
  offline.write("<p>Alt</p><p>Mitte</p><p>Offline geschrieben</p>");
  // … device B changes the page and restores the older version meanwhile.
  const b = await device(pageId);
  b.write("<p>Alt</p><p>Mitte</p><p>Später</p>");
  await b.save();
  await act({ action: "snapshot.restore", pageId, snapshotId: version });
  const restored = await stored(pageId);
  assert.notEqual(restored.generation, offline.generation);
  // Back online: its save of the old generation is refused …
  await assert.rejects(offline.save(), (e: any) => e.status === 409);
  // … and its document merges into the restored one.
  const count = (await versions(pageId)).length;
  assert.deepEqual(await offline.rescue(), { outcome: "merged", generation: restored.generation });
  assert.equal((await stored(pageId)).html, "<p>Alt</p><p>Mitte</p><p>Offline geschrieben</p>");
  assert.equal((await stored(pageId)).generation, restored.generation);
  assert.equal((await versions(pageId)).length, count);
  // Sent again (a retry): nothing new.
  assert.deepEqual(await offline.rescue(), { outcome: "none", generation: restored.generation });
  // A device without unsent changes brings nothing either.
  const idle = await device(pageId);
  await act({ action: "snapshot.restore", pageId, snapshotId: version });
  assert.equal((await idle.rescue()).outcome, "none");
});

test("unsent changes that do not fit are kept as a version of their own", async () => {
  const pageId = await newPage("Conflict");
  const a = await device(pageId);
  a.write("<p>Alt</p>");
  await a.save();
  const offline = await device(pageId);
  offline.write("<p>Alt</p><p>Offline geschrieben</p>");
  // Replaced without the lineage (as before #943, or a state beyond the
  // size cap): the device's changes cannot fit onto it.
  await run("UPDATE documents SET state=?,html=?,generation=? WHERE page_id=?", htmlState("<p>Neu</p>"), "<p>Neu</p>", id(), pageId);
  const generation = (await stored(pageId)).generation;
  assert.deepEqual(await offline.rescue(), { outcome: "kept", generation });
  assert.equal((await stored(pageId)).html, "<p>Neu</p>", "the document is not touched");
  const [copy] = await versions(pageId);
  assert.equal(copy.kind, "unsent");
  // Restored, the page keeps its own name.
  const copied = (await one<{ id: string }>("SELECT id FROM snapshots WHERE page_id=? AND kind='unsent'", pageId))!;
  const named = (await one<{ title: string }>("SELECT title FROM pages WHERE id=?", pageId))!.title;
  const now = await stored(pageId);
  await act({ action: "snapshot.restore", pageId, snapshotId: copied.id });
  assert.equal((await one<{ title: string }>("SELECT title FROM pages WHERE id=?", pageId))!.title, named);
  assert.notEqual((await stored(pageId)).html, now.html);
  assert.equal(copy.html, "<p>Alt</p><p>Offline geschrieben</p>");
  assert.match(copy.title, /Firefox · Linux/);
  // Sent again, or a document that is only what a version holds already: nothing new.
  const before = (await versions(pageId)).length;
  assert.equal((await offline.rescue()).outcome, "none");
  const idle = new Y.Doc();
  Y.applyUpdate(idle, htmlState("<p>Alt</p><p>Offline geschrieben</p>"));
  assert.equal((await act({ action: "document.rescue", pageId, update: b64(Y.encodeStateAsUpdate(idle)) })).outcome, "none");
  assert.equal((await versions(pageId)).length, before);
});

test("text typed into a block the replacement removed is not merged away but kept", () => {
  const base = new Y.Doc();
  Y.applyUpdate(base, htmlState("<p>Eins</p><p>Zwei</p>"));
  const current = Y.encodeStateAsUpdate(base);
  const device = new Y.Doc();
  Y.applyUpdate(device, current);
  applyHtml(device, "<p>Eins</p><p>Zwei und mehr</p>");
  const replaced = replacedState(current, "<p>Eins</p>");
  const found = mergeUnsent(replaced.state, Y.encodeStateAsUpdate(device));
  assert.equal(found.outcome, "conflict");
  assert.equal(found.outcome === "conflict" && found.html, "<p>Eins</p><p>Zwei und mehr</p>");
  // A paragraph of its own fits.
  const other = new Y.Doc();
  Y.applyUpdate(other, current);
  applyHtml(other, "<p>Eins</p><p>Zwei</p><p>Drei</p>");
  const merged = mergeUnsent(replaced.state, Y.encodeStateAsUpdate(other));
  assert.equal(merged.outcome, "merged");
  if (merged.outcome === "merged") {
    const check = new Y.Doc();
    Y.applyUpdate(check, merged.state);
    assert.equal(stateHtml(check), "<p>Eins</p><p>Drei</p>");
  }
});

test("a record's document: restored and template-applied with its lineage, unsent changes merge", async () => {
  const db = (await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, kind: "database", title: "Records" })) as { id: string };
  const rowId = (await act({ action: "row.create", pageId: db.id, cells: {} })).id as string;
  const open = async () => {
    const data = await rowDocumentData(owner, db.id, rowId);
    const doc = new Y.Doc();
    Y.applyUpdate(doc, Buffer.from(data.state, "base64"));
    return { doc, generation: data.generation };
  };
  const first = await open();
  applyHtml(first.doc, "<p>Notiz</p>");
  await act({ action: "row.document.sync", pageId: db.id, rowId, generation: first.generation, update: b64(Y.encodeStateAsUpdate(first.doc)) });
  const version = (await act({ action: "row.snapshot", pageId: db.id, rowId })).id as string;
  const offline = await open();
  applyHtml(offline.doc, "<p>Notiz</p><p>Offline</p>");
  const other = await open();
  applyHtml(other.doc, "<p>Notiz</p><p>Anders</p>");
  await act({ action: "row.document.sync", pageId: db.id, rowId, generation: other.generation, update: b64(Y.encodeStateAsUpdate(other.doc)) });
  await act({ action: "row.snapshot.restore", pageId: db.id, rowId, snapshotId: version });
  assert.notEqual((await rowDocumentData(owner, db.id, rowId)).generation, offline.generation);
  const result = await act({ action: "row.document.rescue", pageId: db.id, rowId, update: b64(Y.encodeStateAsUpdate(offline.doc)) });
  assert.equal(result.outcome, "merged");
  assert.equal((await rowDocumentData(owner, db.id, rowId)).html, "<p>Notiz</p><p>Offline</p>");
});

test("an update that is no Yjs document is refused, not a server error", async () => {
  const pageId = await newPage("Kaputt");
  for (const update of ["DQoNCg==", b64(new Uint8Array([1, 2, 3, 4, 5]))])
    await assert.rejects(act({ action: "document.rescue", pageId, update }), (e: any) => e.status === 400);
});

test("a whiteboard restored while changes wait: they become a version, the board stays as restored", async () => {
  const { whiteboardItems } = await import("../lib/whiteboard");
  const pageId = (await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, kind: "whiteboard", title: "Board" })).id as string;
  const read = async () => {
    const { whiteboard } = (await pageData(owner, pageId)) as { whiteboard: { state: string; generation: string } };
    const doc = new Y.Doc();
    Y.applyUpdate(doc, Buffer.from(whiteboard.state, "base64"));
    return { doc, generation: whiteboard.generation };
  };
  const texts = (state: Uint8Array) => {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, state);
    return whiteboardItems(doc).map((i) => i.text).sort();
  };
  const note = (text: string) => new Y.Map<unknown>(Object.entries({ type: "sticky", x: 0, y: 0, w: 100, h: 100, z: 1, text }));
  const items = (doc: Y.Doc) => doc.getMap<Y.Map<unknown>>("items");
  const board = await read();
  const save = async (change: () => void) => {
    const since = Y.encodeStateVector(board.doc);
    change();
    const update = b64(Y.encodeStateAsUpdate(board.doc, since));
    await act({ action: "whiteboard.sync", pageId, generation: board.generation, update });
    return update;
  };
  await save(() => items(board.doc).set("n1", note("Eins")));
  const first = (await act({ action: "page.snapshot", pageId })).id as string;
  const sent = await save(() => items(board.doc).set("n2", note("Zwei")));
  // Written on the board with both notes; the answer never came.
  const since = Y.encodeStateVector(board.doc);
  items(board.doc).get("n2")!.set("text", "Zwei, unterwegs");
  items(board.doc).set("n3", note("Drei"));
  const update = b64(Y.encodeStateAsUpdate(board.doc, since));
  await act({ action: "snapshot.restore", pageId, snapshotId: first });
  // The state before is a version, like a document's.
  const list = async () => await all<{ state: Uint8Array; title: string; kind: string }>("SELECT state,title,kind FROM snapshots WHERE page_id=? ORDER BY created_at DESC,seq DESC", pageId);
  assert.deepEqual(texts((await list())[0].state), ["Eins", "Zwei"]);
  const rescue = async (update: string) => (await act({ action: "document.rescue", pageId, update, device: "Firefox · Linux" })).outcome;
  // What the server had already is no change that waits.
  assert.equal(await rescue(sent), "none");
  assert.equal(await rescue(update), "kept");
  const [kept] = await list();
  assert.equal(kept.kind, "unsent");
  assert.match(kept.title, /Firefox · Linux/);
  assert.deepEqual(texts(kept.state), ["Drei", "Eins", "Zwei, unterwegs"]);
  assert.deepEqual(whiteboardItems((await read()).doc).map((i) => i.text), ["Eins"]);
  // Sent again after a lost answer: one version.
  const count = (await list()).length;
  assert.equal(await rescue(update), "none");
  assert.equal((await list()).length, count);
  // Changes that fit on no version are refused, and stay on the device.
  const other = new Y.Doc();
  items(other).set("x", note("Fremd"));
  const later = Y.encodeStateVector(other);
  items(other).get("x")!.set("text", "Anderes Board");
  await assert.rejects(rescue(b64(Y.encodeStateAsUpdate(other, later))), (e: any) => e.status === 409);
  await assert.rejects(rescue("AAEC"), (e: any) => e.status === 400);
});
