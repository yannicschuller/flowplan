// The live channel's "ready" with what the editor lacks (modules/document-model/document-catch-up.ts):
// opening a document no longer loads the whole page a second time when the
// channel opens, and nothing saved meanwhile is lost – a change saved before
// the catch-up is read is in it, one saved after comes as its own update.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Y from "yjs";
import type { Identity } from "../modules/shared/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-catch-up-"));
const { run, one, id } = await import("../modules/platform/db");
const { createWorkspace, createPage } = await import("../modules/workspaces/seed");
const { command, bootstrap, pageData } = await import("../modules/api/api");
const { watchDocument } = await import("../modules/document-model/document-live");
const { documentKey } = await import("../modules/shared/live-key");
const { documentCatchUp, vectorParam } = await import("../modules/document-model/document-catch-up");
const { MAX_VECTOR_CHARS } = await import("../modules/document-model/live-vector");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Ana", "ana@example.test");
const ana = { id: uid, name: "Ana", email: "ana@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" } as unknown as Identity;
const wid = await createWorkspace(uid, "WS");
const space = (await bootstrap(ana, wid)).spaces[0].id;
const b64 = (u: Uint8Array) => Buffer.from(u).toString("base64");
const from64 = (s: string) => new Uint8Array(Buffer.from(s, "base64"));

// An editor elsewhere types a paragraph and saves it (document.sync).
async function typeElsewhere(page: string, generation: string, text: string) {
  const state = (await one<{ state: Uint8Array }>("SELECT state FROM documents WHERE page_id=?", page))!.state;
  const other = new Y.Doc();
  Y.applyUpdate(other, new Uint8Array(state));
  const before = Y.encodeStateVector(other);
  const paragraph = new Y.XmlElement("paragraph");
  paragraph.insert(0, [new Y.XmlText(text)]);
  other.getXmlFragment("default").insert(other.getXmlFragment("default").length, [paragraph]);
  await command(ana, { action: "document.sync", pageId: page, generation, update: b64(Y.encodeStateAsUpdate(other, before)), client: crypto.randomUUID() });
}
const texts = (doc: Y.Doc) => doc.getXmlFragment("default").toString();

test("ready carries what the editor lacks, and nothing saved in between is lost", async () => {
  const page = await createPage(wid, space, uid, "Notes");
  const opened = (await pageData(ana, page)) as unknown as { state: string; generation: string };
  // The editor as it opened with the page's answer.
  const editor = new Y.Doc();
  Y.applyUpdate(editor, from64(opened.state));
  const vector = vectorParam(b64(Y.encodeStateVector(editor)));
  assert.ok(vector);
  // Saved after the page was read, before the channel opened.
  await typeElsewhere(page, opened.generation, "before the channel");
  const events: string[] = [];
  let release!: () => void;
  const held = new Promise<void>((done) => (release = done));
  const stop = watchDocument(documentKey(page, null, opened.generation), crypto.randomUUID(), (e) => events.push(e), async () => {
    // Saved while the catch-up waits: after the listener is in place.
    await held;
    return await documentCatchUp(page, null, opened.generation, vector!);
  });
  await typeElsewhere(page, opened.generation, "while catching up");
  release();
  await new Promise((done) => setTimeout(done, 20));
  stop();
  const messages = events.filter((e) => e.startsWith("data:")).map((e) => JSON.parse(e.slice(5)) as { type: string; update?: string; generation?: string });
  const ready = messages.find((m) => m.type === "ready");
  assert.ok(ready?.update, "ready brings the missing changes");
  assert.equal(ready.generation, opened.generation);
  for (const m of messages) if (m.update) Y.applyUpdate(editor, from64(m.update));
  const server = new Y.Doc();
  Y.applyUpdate(server, new Uint8Array((await one<{ state: Uint8Array }>("SELECT state FROM documents WHERE page_id=?", page))!.state));
  assert.equal(texts(editor), texts(server));
  assert.match(texts(editor), /before the channel[\s\S]*while catching up|while catching up[\s\S]*before the channel/);
});

test("an editor that is up to date gets an empty catch-up", async () => {
  const page = await createPage(wid, space, uid, "Quiet");
  const opened = (await pageData(ana, page)) as unknown as { state: string; generation: string };
  const editor = new Y.Doc();
  Y.applyUpdate(editor, from64(opened.state));
  const before = Y.encodeStateVector(editor);
  const caught = await documentCatchUp(page, null, opened.generation, Y.encodeStateVector(editor));
  assert.ok(caught);
  Y.applyUpdate(editor, from64(caught.update));
  assert.deepEqual(Y.encodeStateVector(editor), before);
  assert.ok(from64(caught.update).length < 16);
});

test("another generation (a restored version) or no stored state: no catch-up", async () => {
  const page = await createPage(wid, space, uid, "Restored");
  const opened = (await pageData(ana, page)) as unknown as { generation: string };
  assert.equal(await documentCatchUp(page, null, `${opened.generation}-old`, new Uint8Array([0])), null);
  const fresh = await createPage(wid, space, uid, "Never opened");
  await run("UPDATE documents SET state=NULL WHERE page_id=?", fresh);
  assert.equal(await documentCatchUp(fresh, null, "1", new Uint8Array([0])), null);
  // Without a catch-up the channel says "ready" as before.
  const events: string[] = [];
  const stop = watchDocument(documentKey(page, null, opened.generation), crypto.randomUUID(), (e) => events.push(e));
  stop();
  assert.ok(events.includes(`data: ${JSON.stringify({ type: "ready" })}\n\n`));
});

test("the vector in the address: only a valid one, and not too long", () => {
  assert.equal(vectorParam(null), null);
  assert.equal(vectorParam("not base64!"), null);
  assert.equal(vectorParam("A".repeat(MAX_VECTOR_CHARS + 4)), null);
  assert.ok(vectorParam(b64(Y.encodeStateVector(new Y.Doc()))));
});
