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
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-document-rescue-"));
const { id, run, one, all } = await import("../modules/platform/db");
const { command, bootstrap, pageData } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { htmlState, stateHtml } = await import("../modules/document-model/document-server");
const { applyHtml } = await import("../modules/document-model/shared-live");
const { rowDocumentData } = await import("../modules/document-model/row-document");
const { mergeUnsent, replacedState } = await import("../modules/document-model/document-lineage");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Owner", "owner@test.invalid");
const owner: Identity = { id: uid, name: "Owner", email: "owner@test.invalid", groups: [], isAdmin: false, disabled: 0, created_at: "" };
const wid = await createWorkspace(owner.id, "Rescue"),
  boot = await bootstrap(owner, wid);
const act = async <Input extends { action: string }>(body: Input): Promise<any> => await command(owner, body);
const b64 = (u: Uint8Array) => Buffer.from(u).toString("base64");

// An editor on a device: the document as the server gave it, changed and
// saved through document.sync like the browser does.
async function device(pageId: string) {
  const data = await pageData(owner, pageId);
  assert.ok("state" in data && data.state != null && "generation" in data);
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
const newPage = async (title: string) => createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, kind: "document", title })).id;

test("restoring a version keeps the current state as a version first, unless the latest version holds it", async () => {
  const pageId = await newPage("Restore keeps");
  const a = await device(pageId);
  a.write("<p>Erste Fassung</p>");
  await a.save();
  const first = createdResult(await act({ action: "page.snapshot", pageId })).id;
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
  const version = createdResult(await act({ action: "page.snapshot", pageId })).id;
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
  const db = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, kind: "database", title: "Records" }));
  const rowId = createdResult(await act({ action: "row.create", pageId: db.id, cells: {} })).id;
  const open = async () => {
    const data = await rowDocumentData(owner, db.id, rowId);
    const doc = new Y.Doc();
    Y.applyUpdate(doc, Buffer.from(data.state, "base64"));
    return { doc, generation: data.generation };
  };
  const first = await open();
  applyHtml(first.doc, "<p>Notiz</p>");
  await act({ action: "row.document.sync", pageId: db.id, rowId, generation: first.generation, update: b64(Y.encodeStateAsUpdate(first.doc)) });
  const version = createdResult(await act({ action: "row.snapshot", pageId: db.id, rowId })).id;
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
