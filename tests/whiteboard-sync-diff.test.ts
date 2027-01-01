// Whiteboard sync with the state vector (performance work): a board that
// sends its vector gets only what it lacks, older clients still the whole
// state; a change signals everyone on the board once it has committed,
// except the browser that wrote it. The decoded board is kept in memory for
// those who ask, and is never anything but what the database has.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Y from "yjs";
import type { Identity } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-wbdiff-"));
const { id, one, run, transaction } = await import("../lib/db");
const { command, bootstrap, pageData } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { watchBoard } = await import("../lib/whiteboard-presence");
const { syncWhiteboard } = await import("../lib/whiteboard");
const boards = await import("../lib/decoded-boards");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "owner", "owner@test.invalid");
const owner: Identity = { id: uid, name: "owner", email: "owner@test.invalid", groups: [], isAdmin: false, disabled: 0, created_at: "" };
const wid = await createWorkspace(owner.id, "Boards");
const space = (await bootstrap(owner, wid)).spaces[0].id;
const b64 = (u: Uint8Array) => Buffer.from(u).toString("base64");
const pageId = ((await command(owner, { action: "page.create", workspaceId: wid, spaceId: space, title: "Board", kind: "whiteboard" })) as { id: string }).id;

async function client() {
  const data = (await pageData(owner, pageId)) as { whiteboard: { state: string; generation: string } };
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Buffer.from(data.whiteboard.state, "base64"));
  let sent = Y.encodeStateVector(doc);
  const tag = crypto.randomUUID();
  return {
    doc,
    tag,
    add(text: string) {
      const map = new Y.Map<unknown>();
      map.set("type", "sticky");
      map.set("text", text);
      map.set("x", 0);
      map.set("y", 0);
      doc.getMap("items").set(crypto.randomUUID(), map);
    },
    async sync(withVector = true) {
      const vector = Y.encodeStateVector(doc);
      const update = Y.encodeStateAsUpdate(doc, sent);
      sent = vector;
      const result = (await command(owner, {
        action: "whiteboard.sync",
        pageId,
        generation: data.whiteboard.generation,
        update: b64(update),
        ...(withVector ? { vector: b64(vector), client: tag } : {}),
      })) as { state: string };
      const bytes = Buffer.from(result.state, "base64");
      Y.applyUpdate(doc, bytes, "remote");
      return bytes.length;
    },
  };
}

test("with the state vector only the difference comes back", async () => {
  const a = await client(),
    b = await client();
  for (let i = 0; i < 80; i++) a.add(`Note ${i} ${"x".repeat(200)}`);
  await a.sync();
  // b lacks everything: a full answer.
  const first = await b.sync();
  assert.ok(first > 16_000, `${first} bytes`);
  assert.equal(b.doc.getMap("items").size, 80);
  // Nothing new: a few bytes instead of the whole board.
  const idle = await b.sync();
  assert.ok(idle < 64, `${idle} bytes`);
  // An older client without a vector: still the whole state.
  assert.ok((await b.sync(false)) > 16_000);
  // One new note: about its size.
  a.add("One more");
  await a.sync();
  const one = await b.sync();
  assert.ok(one < 400, `${one} bytes`);
  assert.equal(b.doc.getMap("items").size, 81);
  assert.deepEqual(b.doc.getMap("items").toJSON(), a.doc.getMap("items").toJSON());
});

test("a change signals the others on the board, not the writer", async () => {
  const a = await client();
  const events: { type: string; from?: string }[] = [];
  const stop = watchBoard(pageId, "watcher", (chunk) => {
    const m = /^data: (.*)\n\n$/s.exec(chunk);
    if (m) events.push(JSON.parse(m[1]));
  });
  try {
    await a.sync();
    assert.equal(events.filter((e) => e.type === "changed").length, 0, "nothing changed, no signal");
    a.add("Signal me");
    await a.sync();
    const changed = events.filter((e) => e.type === "changed");
    assert.equal(changed.length, 1);
    // The writer recognises its own change by its id and does not ask again.
    assert.equal(changed[0].from, a.tag);
  } finally {
    stop();
  }
});

// ---- The decoded board in memory (lib/decoded-boards.ts) ----

const decoded = () => (globalThis as { flowplanDecodedBoards?: Map<string, { doc: Y.Doc }> }).flowplanDecodedBoards!.get(pageId)?.doc;
const pull = async (c: Awaited<ReturnType<typeof client>>) => {
  const result = (await command(owner, { action: "whiteboard.sync", pageId, generation: (await one<{ generation: string }>("SELECT generation FROM whiteboards WHERE page_id=?", pageId))!.generation, vector: b64(Y.encodeStateVector(c.doc)) })) as { state: string };
  Y.applyUpdate(c.doc, Buffer.from(result.state, "base64"), "remote");
};
const same = (a: Y.Doc, b: Y.Doc) => assert.deepEqual(a.getMap("items").toJSON(), b.getMap("items").toJSON());

test("a change is decoded once, however many ask for it", async () => {
  const writer = await client(),
    others = [await client(), await client(), await client()];
  writer.add("For everyone");
  await writer.sync();
  const board = decoded();
  assert.ok(board, "the board the change was merged into is kept");
  for (const other of others) {
    await pull(other);
    same(other.doc, writer.doc);
  }
  assert.equal(decoded(), board, "nobody decoded it again");
  writer.add("And another");
  await writer.sync();
  assert.equal(decoded(), board, "the next change goes into the same one");
  await pull(others[0]);
  same(others[0].doc, writer.doc);
});

test("written by another process or a restored version: what is in the database counts", async () => {
  const reader = await client();
  await pull(reader);
  const stored = (await one<{ state: Uint8Array }>("SELECT state FROM whiteboards WHERE page_id=?", pageId))!;
  const elsewhere = new Y.Doc();
  Y.applyUpdate(elsewhere, stored.state);
  const map = new Y.Map<unknown>();
  map.set("type", "sticky");
  map.set("text", "From another instance");
  elsewhere.getMap("items").set("elsewhere", map);
  await run("UPDATE whiteboards SET state=? WHERE page_id=?", Y.encodeStateAsUpdate(elsewhere), pageId);
  await pull(reader);
  assert.equal((reader.doc.getMap<Y.Map<unknown>>("items").get("elsewhere"))?.get("text"), "From another instance");
  // Back to what it was before.
  await run("UPDATE whiteboards SET state=? WHERE page_id=?", stored.state, pageId);
  const fresh = await client();
  const late = new Y.Doc();
  const answer = (await command(owner, { action: "whiteboard.sync", pageId, generation: (await one<{ generation: string }>("SELECT generation FROM whiteboards WHERE page_id=?", pageId))!.generation })) as { state: string };
  Y.applyUpdate(late, Buffer.from(answer.state, "base64"));
  same(late, fresh.doc);
  assert.equal(late.getMap("items").has("elsewhere"), false);
});

test("a change that is refused or rolled back reaches nobody", async () => {
  const reader = await client();
  const before = reader.doc.getMap("items").size;
  // Too many elements: refused after they were merged.
  const greedy = await client();
  for (let i = 0; i < 5001; i++) greedy.add("x");
  await assert.rejects(async () => await greedy.sync(), { status: 413 });
  await pull(reader);
  assert.equal(reader.doc.getMap("items").size, before);
  // Merged and written, then the transaction fails.
  const unlucky = await client();
  unlucky.add("Never committed");
  const generation = (await one<{ generation: string }>("SELECT generation FROM whiteboards WHERE page_id=?", pageId))!.generation;
  await assert.rejects(
    async () =>
      await transaction(async () => {
        await syncWhiteboard(owner, { pageId, generation, update: b64(Y.encodeStateAsUpdate(unlucky.doc)) });
        throw new Error("rolled back");
      }),
    /rolled back/,
  );
  await pull(reader);
  assert.equal(reader.doc.getMap("items").size, before);
  // An update that waits for one the server has not seen changes nothing
  // yet, and stays out of what the others get.
  const ahead = await client();
  const start = Y.encodeStateVector(ahead.doc);
  ahead.add("First");
  const middle = Y.encodeStateVector(ahead.doc);
  ahead.add("Second");
  await command(owner, { action: "whiteboard.sync", pageId, generation, update: b64(Y.encodeStateAsUpdate(ahead.doc, middle)) });
  await pull(reader);
  assert.equal(reader.doc.getMap("items").size, before);
  assert.equal(reader.doc.store.pendingStructs, null);
  await command(owner, { action: "whiteboard.sync", pageId, generation, update: b64(Y.encodeStateAsUpdate(ahead.doc, start)) });
  await pull(reader);
  assert.equal(reader.doc.getMap("items").size, before + 2);
});

test("only so many decoded boards are kept, each for exactly its bytes", () => {
  const kept = (globalThis as { flowplanDecodedBoards?: Map<string, unknown> }).flowplanDecodedBoards!;
  const state = (text: string) => {
    const doc = new Y.Doc();
    doc.getMap("items").set("a", new Y.Map([["text", text]]));
    return Y.encodeStateAsUpdate(doc);
  };
  const small = state("a"),
    large = state("x".repeat(700_000));
  assert.equal(boards.propsFrom("one", small).get("a")?.text, "a");
  assert.equal(boards.propsFrom("one", small), boards.propsFrom("one", Uint8Array.from(small)), "the same bytes: the same answer");
  assert.equal(boards.propsFrom("one", state("b")).get("a")?.text, "b", "other bytes under the same name are decoded");
  for (const name of ["two", "three", "four"]) boards.propsFrom(name, large);
  assert.deepEqual([kept.has("one"), kept.has("two"), kept.has("three"), kept.has("four")], [false, false, true, true], "the ones used last stay");
  assert.equal(String(boards.propsFrom("huge", state("y".repeat(2_100_000))).get("a")?.text).length, 2_100_000);
  assert.equal(kept.has("huge"), false, "too large to keep");
  // Taken for a change: nobody else reads from it any more.
  const mine = boards.takeDecoded("three", large);
  assert.equal(kept.has("three"), false);
  mine.getMap("items").delete("a");
  assert.equal(boards.propsFrom("three", large).get("a") !== undefined, true);
  assert.throws(() => boards.propsFrom("broken", Uint8Array.from([1, 2, 3, 4])));
});
