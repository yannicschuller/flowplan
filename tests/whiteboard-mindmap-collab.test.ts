import { z } from "zod";
// Mind maps edited by two people at once, through the board's real sync
// (whiteboard.sync, Yjs): each client writes a change the way the board
// does (modules/whiteboards/ui/mindmap.tsx apply(): one transaction, new
// topics as maps of their own, props set or deleted, removed topics
// deleted), sends it and reads back what the server merged. Afterwards both
// hold the same items, every map is one valid tree (spec §6.1: one central
// topic, no cycles, no topic lost) and both lay the maps out the same way.
// Undo after deleting a branch uses the board's undo manager.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Y from "yjs";
import type { Identity } from "../modules/shared/types";
import type { WhiteboardItem } from "../modules/whiteboards/whiteboard-model";
import {
  applyMindLayout,
  isMindLine,
  isMindTopic,
  mindAddChild,
  mindDemote,
  mindMove,
  mindRemoveBranch,
  mindSetFolded,
  mindTrees,
  type MindChange,
} from "../modules/whiteboards/whiteboard-mindmap";
import { buildMindMap } from "./helpers/mind-map-board";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-wbmind-"));
const { id, run } = await import("../modules/platform/db");
const { command, bootstrap, pageData } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { whiteboardItems } = await import("../modules/whiteboards/whiteboard");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "owner", "owner@test.invalid");
const owner: Identity = { id: uid, name: "owner", email: "owner@test.invalid", groups: [], isAdmin: false, disabled: 0, created_at: "" };
const wid = await createWorkspace(owner.id, "Maps");
const space = (await bootstrap(owner, wid)).spaces[0].id;
const b64 = (u: Uint8Array) => Buffer.from(u).toString("base64");
// The board's own origin for local changes (whiteboard.tsx LOCAL).
const LOCAL = "local";

// r ─ a ─ a1, a2
//   ─ b ─ b1
//   ─ c
const SPEC = {
  text: "r",
  children: [{ text: "a", children: [{ text: "a1" }, { text: "a2" }] }, { text: "b", children: [{ text: "b1" }] }, { text: "c" }],
};

async function board() {
  const pageId = z.object({ id: z.string() }).parse(await command(owner, { action: "page.create", workspaceId: wid, spaceId: space, title: "Map", kind: "whiteboard" })).id;
  const built = buildMindMap(SPEC, { x: 0, y: 0 }, "t");
  const ids = built.ids;
  // All main branches on one side, in the order a, b, c.
  const items = built.items.map((i) => (i.id === built.rootId ? { ...i, mindLayout: "right" as const } : i));
  const first = await client(pageId);
  first.doc.transact(() => {
    for (const { id: key, ...props } of items) {
      const map = new Y.Map<unknown>();
      for (const [k, v] of Object.entries(props)) if (v !== undefined) map.set(k, v);
      first.itemsMap.set(key, map);
    }
  });
  await first.sync();
  return { pageId, ids };
}

async function client(pageId: string) {
  const data = z.object({ whiteboard: z.object({ state: z.string(), generation: z.string() }) }).parse(await pageData(owner, pageId));
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Buffer.from(data.whiteboard.state, "base64"));
  const itemsMap = doc.getMap<Y.Map<unknown>>("items");
  const undo = new Y.UndoManager(itemsMap, { trackedOrigins: new Set([LOCAL]), captureTimeout: 400 });
  let sent = Y.encodeStateVector(doc);
  const tag = crypto.randomUUID();
  const items = () => whiteboardItems(doc);
  return {
    doc,
    itemsMap,
    undo,
    items,
    // A change written the way the board writes it: one transaction, one undo step.
    apply(change: MindChange | null) {
      assert.ok(change, "the change exists");
      undo.stopCapturing();
      const removed = new Set(change.remove);
      doc.transact(() => {
        let z = Math.max(0, ...items().map((i) => i.z || 0));
        for (const { id: key, ...props } of change.add) {
          const map = new Y.Map<unknown>();
          for (const [k, v] of Object.entries({ ...props, z: props.z ?? ++z })) if (v !== undefined) map.set(k, v);
          itemsMap.set(key, map);
        }
        for (const [key, props] of change.set) {
          const map = itemsMap.get(key);
          if (!map || removed.has(key)) continue;
          for (const [k, v] of Object.entries(props))
            if (v === undefined) map.delete(k);
            else if (JSON.stringify(map.get(k)) !== JSON.stringify(v)) map.set(k, v);
        }
        for (const key of removed) itemsMap.delete(key);
      }, LOCAL);
      undo.stopCapturing();
    },
    setText(key: string, text: string) {
      undo.stopCapturing();
      doc.transact(() => itemsMap.get(key)!.set("text", text), LOCAL);
      undo.stopCapturing();
    },
    async sync() {
      const vector = Y.encodeStateVector(doc);
      const update = Y.encodeStateAsUpdate(doc, sent);
      sent = vector;
      const result = z.object({ state: z.string() }).parse(await command(owner, {
        action: "whiteboard.sync",
        pageId,
        generation: data.whiteboard.generation,
        update: b64(update),
        vector: b64(vector),
        client: tag,
      }));
      Y.applyUpdate(doc, Buffer.from(result.state, "base64"), "remote");
    },
  };
}
type Client = Awaited<ReturnType<typeof client>>;

const sorted = (items: WhiteboardItem[]) => [...items].sort((a, b) => (a.id < b.id ? -1 : 1));
// Both send, then both fetch again: everyone has everything.
async function exchange(a: Client, b: Client) {
  await a.sync();
  await b.sync();
  await a.sync();
}
// The same items and the same layout on both screens; every topic in
// exactly one tree, reached from its central topic.
function converged(a: Client, b: Client) {
  const one = sorted(a.items()),
    two = sorted(b.items());
  assert.deepEqual(one, two, "the same items on both");
  const topics = one.filter(isMindTopic);
  const trees = mindTrees(one);
  const seen = new Set<string>();
  for (const tree of trees.values()) {
    assert.equal(tree.depth.get(tree.rootId), 0);
    assert.ok(!tree.parent.has(tree.rootId), "the central topic has no parent");
    for (const id of tree.order) {
      assert.ok(!seen.has(id), `${id} in one tree only`);
      seen.add(id);
      if (id !== tree.rootId) assert.equal(tree.depth.get(id), tree.depth.get(tree.parent.get(id)!)! + 1, `${id} hangs from its parent`);
    }
  }
  assert.equal(seen.size, topics.length, "no topic lost");
  const layout = (items: WhiteboardItem[]) => sorted(applyMindLayout(items));
  assert.deepEqual(layout(one), layout(two), "laid out the same");
  const shown = layout(one);
  assert.equal(shown.filter(isMindLine).length, shown.filter(isMindTopic).length - trees.size, "one line per shown topic but the central ones");
  return { items: one, trees };
}
const parentOf = (items: WhiteboardItem[], id: string) => {
  for (const tree of mindTrees(items).values()) if (tree.depth.has(id)) return tree.parent.get(id);
  return undefined;
};
const childrenOf = (items: WhiteboardItem[], id: string) => {
  for (const tree of mindTrees(items).values()) if (tree.depth.has(id)) return tree.children.get(id);
  return undefined;
};

test("a subtopic added under a topic another person moves goes along", async () => {
  const { pageId, ids } = await board();
  const [a, b] = [await client(pageId), await client(pageId)];
  const [X, B] = [ids.get("c")!, ids.get("b")!];
  a.apply(mindAddChild(a.items(), X, "new-under-c"));
  a.setText("new-under-c", "Neu");
  // b demotes c under its previous sibling b at the same time.
  b.apply(mindDemote(b.items(), X));
  await exchange(a, b);
  const { items } = converged(a, b);
  assert.equal(parentOf(items, X), B);
  assert.equal(parentOf(items, "new-under-c"), X);
});

test("a subtopic added under a branch another person deletes is kept, hanging from the central topic", async () => {
  const { pageId, ids } = await board();
  const [a, b] = [await client(pageId), await client(pageId)];
  const [A, root] = [ids.get("a")!, ids.get("r")!];
  a.apply(mindAddChild(a.items(), ids.get("a1")!, "orphan"));
  b.apply(mindRemoveBranch(b.items(), A));
  await exchange(a, b);
  const { items, trees } = converged(a, b);
  assert.ok(!items.some((i) => i.id === A || i.id === ids.get("a1")));
  assert.equal(parentOf(items, "orphan"), root, "repaired to the central topic");
  assert.equal(trees.size, 1);
});

test("both reorder siblings at the same time: one order on both screens", async () => {
  const { pageId, ids } = await board();
  const [a, b] = [await client(pageId), await client(pageId)];
  const root = ids.get("r")!;
  a.apply(mindMove(a.items(), ids.get("c")!, -1));
  b.apply(mindMove(b.items(), ids.get("a")!, 1));
  await exchange(a, b);
  const { items } = converged(a, b);
  assert.equal(new Set(childrenOf(items, root)).size, 3);
});

test("two re-parentings that make a cycle together: repaired the same way on both", async () => {
  const { pageId, ids } = await board();
  const [a, b] = [await client(pageId), await client(pageId)];
  const [A, B] = [ids.get("a")!, ids.get("b")!];
  // a puts b under a (demote); b at the same time puts a under b.
  a.apply(mindDemote(a.items(), B));
  b.apply({ add: [], set: new Map([[A, { mindParent: B, mindSide: undefined, mindOrder: 9 }]]), remove: [] });
  await exchange(a, b);
  const { items, trees } = converged(a, b);
  const stored = (id: string) => items.find((i) => i.id === id)!.mindParent;
  assert.deepEqual([stored(A), stored(B)], [B, A], "the stored parents form a cycle");
  assert.equal(trees.size, 1, "still one map");
  assert.equal([...trees.values()][0].repaired.length, 1, "one topic of the cycle hangs from the centre");
});

test("folding and editing the same topic at once: both kept", async () => {
  const { pageId, ids } = await board();
  const [a, b] = [await client(pageId), await client(pageId)];
  const A = ids.get("a")!;
  a.apply(mindSetFolded(a.items(), A, true));
  b.setText(A, "Renamed");
  await exchange(a, b);
  const { items } = converged(a, b);
  const topic = items.find((i) => i.id === A)!;
  assert.equal(topic.mindFolded, true);
  assert.equal(topic.text, "Renamed");
  assert.ok(!applyMindLayout(items).some((i) => i.id === ids.get("a1")), "the folded branch is hidden on both");
});

test("one undo after deleting a branch brings it back with its parents and order, also after the other person's edits", async () => {
  const { pageId, ids } = await board();
  const [a, b] = [await client(pageId), await client(pageId)];
  const A = ids.get("a")!;
  const before = sorted(a.items());
  const order = childrenOf(before, ids.get("r")!);
  a.apply(mindRemoveBranch(a.items(), A));
  assert.ok(!a.items().some((i) => i.id === A || i.id === ids.get("a2")));
  // Meanwhile b renames c and adds a subtopic under the deleted a1.
  b.setText(ids.get("c")!, "C!");
  b.apply(mindAddChild(b.items(), ids.get("a1")!, "late"));
  await exchange(a, b);
  converged(a, b);
  assert.equal(parentOf(a.items(), "late"), ids.get("r"), "hangs from the centre while a1 is gone");
  // One undo on a: the whole branch is back.
  a.undo.undo();
  await exchange(a, b);
  const { items } = converged(a, b);
  // Stored x/y of topics other than the central one only follow the layout
  // for older readers (spec §6) and are not compared: both people wrote
  // the same new x of b at once, and undoing one of two concurrent writes of
  // a key leaves Yjs without that key. The board never reads it.
  const tree = (item: WhiteboardItem) => {
    if (item.id === ids.get("r")) return item;
    const { x: _x, y: _y, ...rest } = item;
    return rest;
  };
  for (const item of before.filter((i) => i.id !== ids.get("c")))
    assert.deepEqual(tree(items.find((i) => i.id === item.id)!), tree(item), `${item.id} as it was`);
  assert.equal(items.find((i) => i.id === ids.get("c"))!.text, "C!", "b's edit stays");
  assert.deepEqual(childrenOf(items, ids.get("r")!), order);
  assert.deepEqual(childrenOf(items, A), [ids.get("a1"), ids.get("a2")]);
  assert.equal(parentOf(items, "late"), ids.get("a1"), "the late subtopic is back under a1");
});
