import { test } from "node:test";
import assert from "node:assert/strict";
import type { WhiteboardItem } from "../modules/whiteboards/whiteboard-model";
import { z } from "zod";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Y from "yjs";
import type { Identity } from "../modules/shared/types";
import { actualSizeView } from "../modules/whiteboards/whiteboard-geometry";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(
  join(tmpdir(), "flowplan-whiteboard-"),
);
const { id, run, one } = await import("../modules/platform/db");
const { command, bootstrap, pageData } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { searchWorkspace } = await import("../modules/search/search-index");
const { exportArchive, importArchive } = await import("../modules/import-export/archive");
const { whiteboardSnapshotItems } = await import("../modules/whiteboards/whiteboard");
async function user(name: string): Promise<Identity> {
  const uid = id();
  await run(
    "INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)",
    uid,
    uid,
    name,
    `${name}@example.com`,
  );
  return {
    id: uid,
    name,
    email: `${name}@example.com`,
    groups: [],
    isAdmin: false,
    disabled: 0,
    created_at: "",
  };
}
const owner = await user("owner"),
  reader = await user("reader"),
  wid = await createWorkspace(owner.id, "Boards"),
  boot = await bootstrap(owner, wid);
await run("INSERT INTO members VALUES(?,?,?)", wid, reader.id, "viewer");
const b64 = (u: Uint8Array) => Buffer.from(u).toString("base64");
const fails = async <Result>(fn: () => Promise<Result>, status: number) =>
  assert.rejects(async () => fn(), (e: any) => e.status === status);
const create = async (title: string, kind = "whiteboard") =>
  createdResult(
    await command(owner, {
      action: "page.create",
      workspaceId: wid,
      spaceId: boot.spaces[0].id,
      title,
      kind,
    }),
  ).id;
const syncResponse = z.object({ state: z.string(), presence: z.array(z.object({ name: z.string() })) });
function checkSync(result: Awaited<ReturnType<typeof command>>): asserts result is z.infer<typeof syncResponse> {
  syncResponse.parse(result);
}
// A client adds items to its own copy and sends the difference.
async function client(pageId: string, who = owner) {
  const { whiteboard } = await pageData(who, pageId);
  if (!whiteboard) throw new Error("Expected whiteboard data");
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Buffer.from(whiteboard.state, "base64"));
  let vector = Y.encodeStateVector(doc);
  return {
    doc,
    generation: whiteboard.generation,
    add(item: Omit<WhiteboardItem, "id">) {
      const map = new Y.Map<unknown>();
      for (const [k, v] of Object.entries(item)) map.set(k, v);
      const key = crypto.randomUUID();
      doc.getMap("items").set(key, map);
      return key;
    },
    async sync(cursor?: { x: number; y: number }) {
      const update = Y.encodeStateAsUpdate(doc, vector);
      vector = Y.encodeStateVector(doc);
      const result = await command(who, {
        action: "whiteboard.sync",
        pageId,
        generation: this.generation,
        update: b64(update),
        ...(!!cursor && { cursor }),
      });
      checkSync(result);
      Y.applyUpdate(doc, Buffer.from(result.state, "base64"));
      return result;
    },
  };
}

test("whiteboards merge edits of several people and are searchable", async () => {
  const board = await create("Retro");
  const a = await client(board),
    b = await client(board);
  a.add({
    type: "sticky",
    x: 0,
    y: 0,
    w: 200,
    h: 200,
    z: 1,
    text: "Was lief gut",
  });
  b.add({
    type: "shape",
    shape: "ellipse",
    x: 300,
    y: 0,
    w: 120,
    h: 80,
    z: 2,
    text: "Kundenfeedback",
  });
  await a.sync({ x: 10, y: 20 });
  // Own cursors are not reported back.
  assert.deepEqual((await b.sync()).presence, []);
  await a.sync();
  const texts = (await whiteboardSnapshotItems(
    await one<any>("SELECT * FROM pages WHERE id=?", board),
  )).map((i) => i.text);
  assert.deepEqual(texts.sort(), ["Kundenfeedback", "Was lief gut"]);
  assert.equal(a.doc.getMap("items").size, 2);
  assert.ok(
    (await searchWorkspace(owner, wid, "Kundenfeedback")).some((r) => r.id === board),
  );
  // Readers see the board but cannot change it; stale generations are refused.
  const r = await client(board, reader);
  r.add({ type: "text", x: 0, y: 0, w: 10, h: 10, z: 3, text: "Nein" });
  await fails(async () => await r.sync(), 403);
  const stale = await client(board);
  stale.generation = "old";
  await fails(async () => await stale.sync(), 409);
});

test("whiteboards are copied, archived and restored with their items", async () => {
  const doc = await create("Ziel", "document");
  const board = await create("Plan");
  const c = await client(board);
  c.add({ type: "card", pageId: doc, x: 0, y: 0, w: 280, h: 80, z: 1 });
  c.add({
    type: "sticky",
    x: 0,
    y: 200,
    w: 200,
    h: 200,
    z: 2,
    text: "Schritt 1",
  });
  await c.sync();
  // Page copies keep the board.
  const copy = createdResult(await command(owner, { action: "page.duplicate", pageId: board })).id;
  const copied = await whiteboardSnapshotItems(
    await one<any>("SELECT * FROM pages WHERE id=?", copy),
  );
  assert.equal(copied.length, 2);
  assert.ok(copied.some((i) => i.text === "Schritt 1"));
  // Archives carry the board and map linked pages.
  const dest = await createWorkspace(owner.id, "Kopie");
  const imported = await importArchive(
    owner,
    dest,
    await exportArchive(owner, wid),
  );
  const restored = imported.pageIds[board];
  const items = await whiteboardSnapshotItems(
    await one<any>("SELECT * FROM pages WHERE id=?", restored),
  );
  assert.equal(
    items.find((i) => i.type === "card")?.pageId,
    imported.pageIds[doc],
  );
  // A saved version brings the old state back under a new generation.
  const original = await pageData(owner, board);
  if (!original.whiteboard) throw new Error("Expected original whiteboard");
  const before = original.whiteboard.generation;
  await run("DELETE FROM snapshots WHERE page_id=?", board);
  c.add({ type: "sticky", x: 0, y: 500, w: 200, h: 200, z: 3, text: "Später" });
  await c.sync();
  const snapshot = (await one<{ id: string }>(
    "SELECT id FROM snapshots WHERE page_id=?",
    board,
  ))!;
  await command(owner, {
    action: "snapshot.restore",
    pageId: board,
    snapshotId: snapshot.id,
  });
  const after = await pageData(owner, board);
  if (!after.whiteboard) throw new Error("Expected restored whiteboard");
  assert.notEqual(after.whiteboard.generation, before);
  assert.ok(
    !(await whiteboardSnapshotItems(after.page)).some((i) => i.text === "Später"),
  );
});

test("100 % keeps the middle of the canvas, or goes to the nearest element (#1544)", () => {
  const size = { width: 1000, height: 600 };
  const box = (id: string, x: number, y: number) => ({ id, type: "rect", x, y, w: 200, h: 100 }) as unknown as WhiteboardItem;
  // Zoomed out to 25 %, the middle of the canvas is (2000, 1200).
  const out = { x: 0, y: 0, zoom: 0.25 };
  assert.deepEqual(actualSizeView(out, size, [box("a", 1900, 1150)]), { x: 1500, y: 900, zoom: 1 });
  // Reaching into the view is enough to stay.
  assert.deepEqual(actualSizeView(out, size, [box("a", 2450, 1200), box("b", 0, 0)]), { x: 1500, y: 900, zoom: 1 });
  // Nothing in view: the nearest one comes into the middle.
  assert.deepEqual(actualSizeView(out, size, [box("far", -5000, 0), box("near", 3000, 1200)]), { x: 2600, y: 950, zoom: 1 });
  assert.deepEqual(actualSizeView({ x: 100, y: 100, zoom: 2 }, size, []), { x: -150, y: -50, zoom: 1 });
});
