// Copying a publication with whiteboards, notebooks and pages a copy cannot
// hold (#1414, modules/publishing/publication-copy.ts): no 500 any more. Whiteboards come
// along as their visitors see them, notebooks with their sheets, and a
// dashboard is left out and named in the answer – its sub-pages come along
// below the nearest copied page.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import * as Y from "yjs";
import type { Identity } from "../modules/shared/types";
import type { Props } from "../modules/publishing/share-canvas";
import { createdResult } from "./helpers/created-result";
import { hasStatus } from "./helpers/rejection";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-pubcopy-kinds-"));
const { all, one, run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { copiedBoardItem } = await import("../modules/publishing/publication-copy");

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await account("kinds-owner"),
  visitor = await account("kinds-visitor");
const wid = await createWorkspace(owner.id, "Quelle"),
  space = (await bootstrap(owner, wid)).spaces[0].id;
const theirs = await createWorkspace(visitor.id, "Besucher"),
  theirSpace = (await bootstrap(visitor, theirs)).spaces[0].id;
const create = async (title: string, kind: string, parentId?: string) =>
  createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: space, title, kind, parentId })).id;
async function board(pageId: string, items: Record<string, Props>) {
  const doc = new Y.Doc();
  const map = doc.getMap<Y.Map<unknown>>("items");
  for (const [key, props] of Object.entries(items)) map.set(key, new Y.Map<unknown>(Object.entries(props)));
  await run(
    "INSERT INTO whiteboards(page_id,state,generation) VALUES(?,?,?) ON CONFLICT(page_id) DO UPDATE SET state=excluded.state",
    pageId,
    Y.encodeStateAsUpdate(doc),
    id(),
  );
}
const boardItems = async (pageId: string) => {
  const row = (await one<{ state: Uint8Array }>("SELECT state FROM whiteboards WHERE page_id=?", pageId))!;
  const doc = new Y.Doc();
  Y.applyUpdate(doc, row.state);
  const items: Record<string, Props> = doc.getMap<Y.Map<unknown>>("items").toJSON();
  return items;
};

test("a whiteboard, a notebook and a dashboard below a published page copy without failing", async () => {
  const root = await create("Workshop", "document");
  const wb = await create("Tafel", "whiteboard", root);
  await create("Heft", "notebook", root);
  const dash = await create("Übersicht", "dashboard", root);
  const below = await create("Unter der Übersicht", "document", dash);
  const secret = await create("Privat", "document");
  await board(wb, {
    a: { type: "sticky", x: 0, y: 0, w: 100, h: 100, z: 1, text: `Siehe [Workshop](#page=${root}) und [Privat](#page=${secret}) von [Ann](mention:${owner.id})`, author: owner.id, votes: { [owner.id]: true }, stamps: { [owner.id]: "👍" } },
    b: { type: "card", x: 200, y: 0, w: 100, h: 60, z: 2, pageId: root },
    c: { type: "card", x: 400, y: 0, w: 100, h: 60, z: 3, pageId: secret },
    d: { type: "comment", x: 0, y: 200, w: 20, h: 20, z: 4, messages: [{ id: "m", author: owner.id, name: "Ann", text: "intern", at: 1 }] },
    e: { type: "sticky", x: 0, y: 300, w: 100, h: 100, z: 5, text: "verdeckt", covered: true },
  });
  await command(owner, { action: "page.publish", pageId: root, enabled: true, includeChildren: true });
  const token = (await one<{ public_token: string }>("SELECT public_token FROM pages WHERE id=?", root))!.public_token;

  const result = z
    .object({ id: z.string(), pages: z.number(), skipped: z.array(z.looseObject({ title: z.string(), kind: z.string() })) })
    .parse(await command(visitor, { action: "publication.copy", token, workspaceId: theirs, spaceId: theirSpace }));
  assert.deepEqual(result.skipped, [{ title: "Übersicht", kind: "dashboard" }]);
  assert.equal(result.pages, 4);
  const copies = await all<{ id: string; title: string; kind: string; parent_id: string | null }>(
    "SELECT id,title,kind,parent_id FROM pages WHERE workspace_id=? AND space_id=? AND deleted_at IS NULL AND id IN (SELECT id FROM pages WHERE created_by=?)",
    theirs,
    theirSpace,
    visitor.id,
  );
  const byTitle = new Map(copies.map((p) => [p.title, p]));
  const copiedRoot = copies.find((p) => p.id === result.id)!;
  assert.equal(copiedRoot.id, result.id);
  assert.equal(byTitle.get("Tafel")?.kind, "whiteboard");
  assert.equal(byTitle.get("Heft")?.kind, "notebook");
  assert.equal(byTitle.has("Übersicht"), false);
  // Below the dashboard: now below the copied root.
  assert.equal(byTitle.get("Unter der Übersicht")?.parent_id, copiedRoot.id);
  assert.ok(below);

  const items = await boardItems(byTitle.get("Tafel")!.id);
  assert.deepEqual(Object.keys(items).sort(), ["a", "b", "e"], "no comment, no card of a page outside");
  assert.equal(items.b.pageId, copiedRoot.id);
  assert.equal(items.a.text, `Siehe [Workshop](#page=${copiedRoot.id}) und Privat von Ann`);
  for (const key of ["author", "votes", "stamps"]) assert.equal(items.a[key], undefined, key);
  assert.equal(items.e.text, undefined, "a covered note as visitors see it");
  // The notebook came with its sheet.
  assert.ok(await one("SELECT 1 FROM notebook_sheets WHERE page_id=?", byTitle.get("Heft")!.id));
});

test("a publication with nothing a copy can hold answers 409, not 500", async () => {
  const dash = await create("Nur Übersicht", "dashboard");
  await command(owner, { action: "page.publish", pageId: dash, enabled: true });
  const token = (await one<{ public_token: string }>("SELECT public_token FROM pages WHERE id=?", dash))!.public_token;
  await assert.rejects(command(visitor, { action: "publication.copy", token, workspaceId: theirs, spaceId: theirSpace }), (cause) => hasStatus(cause, 409));
});

test("a board element's files and page links map to the copies", () => {
  const pages = new Map([["p1", "c1"]]);
  const files = new Map([["/api/share/t/files/f1", "/api/files/n1"]]);
  assert.deepEqual(copiedBoardItem({ type: "image", src: "/api/share/t/files/f1", link: "#page=p1&item=x" }, pages, files), { type: "image", src: "/api/files/n1", link: "#page=c1&item=x" });
  assert.deepEqual(copiedBoardItem({ type: "image", src: "/api/share/t/files/f2", link: "#page=p2" }, pages, files), { type: "image" });
  assert.equal(copiedBoardItem({ type: "comment" }, pages, files), null);
});
