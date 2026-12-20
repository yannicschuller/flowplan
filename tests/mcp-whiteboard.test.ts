// Whiteboards over MCP (#923, modules/mcp/mcp-whiteboard.ts): create_page with a
// Mermaid diagram or a JSON Canvas, read_whiteboard, add_, update_ and
// remove_whiteboard_items – saved like the board's own saving, with its
// rights and limits.
import { test } from "node:test";
import { z } from "zod";
import { mcpClient, mcpJson, type McpArguments } from "./helpers/mcp-response";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-mcp-whiteboard-"));
process.env.APP_URL = "https://flowplan.example.test";
const { run, one, id } = await import("../modules/platform/db");
const { createWorkspace, createPage } = await import("../modules/workspaces/seed");
const { identityFromToken } = await import("../modules/auth/auth");
const { command } = await import("../modules/api/api");
const { identityFromApiToken } = await import("../modules/auth/api-tokens");
const { handleMcpMessage, mcpToolNames } = await import("../modules/mcp/mcp");
const { whiteboardSnapshotItems } = await import("../modules/whiteboards/whiteboard");
import type { Identity, Page } from "../modules/shared/types";
import { tokenResult } from "./helpers/token-result";
import type { WhiteboardItem } from "../modules/whiteboards/whiteboard-model";
const { enterContentLocale } = await import("../modules/platform/content-locale");
// German texts expected: content outside of a request in German, not in the default language.
enterContentLocale("de");

async function person(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  const token = randomBytes(16).toString("hex");
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600_000);
  return (await identityFromToken(token))!;
}
async function tokenFor(user: Identity, scope: "read" | "write") {
  const { token } = tokenResult(await command(user, { action: "token.create", name: `MCP ${scope}`, scope }));
  return (await identityFromApiToken(`Bearer ${token}`))!;
}
const { call } = mcpClient(handleMcpMessage);
const ok = async (user: Identity, name: string, args: McpArguments) => {
  const answer = await call(user, name, args);
  assert.equal(answer.error, false);
  return JSON.parse(answer.text);
};
const items = async (pageId: string) => await whiteboardSnapshotItems((await one<Page>("SELECT * FROM pages WHERE id=?", pageId))!);

const ana = await person("Ana"),
  ben = await person("Ben"),
  cleo = await person("Cleo");
const wid = await createWorkspace(ana.id, "Team");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, cleo.id, "viewer");
const team = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
const benWrite = await tokenFor(ben, "write"),
  benRead = await tokenFor(ben, "read"),
  cleoWrite = await tokenFor(cleo, "write");

test("the whiteboard tools are listed, writing ones only for write tokens", () => {
  for (const name of ["add_whiteboard_items", "update_whiteboard_items", "remove_whiteboard_items"]) {
    assert.ok(mcpToolNames(benWrite).includes(name), name);
    assert.equal(mcpToolNames(benRead).includes(name), false, name);
  }
  assert.ok(mcpToolNames(benRead).includes("read_whiteboard"));
});

test("create_page makes a board from Mermaid through the diagram import", async () => {
  const created = await ok(benWrite, "create_page", {
    workspaceId: wid,
    spaceId: team,
    title: "Ablauf",
    kind: "whiteboard",
    mermaid: "flowchart LR\n  A[Antrag] --> B{Prüfen}\n  B -->|ja| C[Freigabe]\n  B -->|nein| A",
  });
  assert.equal(created.kind, "whiteboard");
  const board = await items(created.id);
  const diagramNodes = board.filter((i) => i.type === "shape");
  const connectors = board.filter((i) => i.type === "connector");
  assert.deepEqual(diagramNodes.map((s) => s.text).sort(), ["Antrag", "Freigabe", "Prüfen"]);
  assert.equal(connectors.length, 3);
  const byText = new Map(diagramNodes.map((s) => [s.text, s.id]));
  assert.ok(connectors.some((c) => c.from?.id === byText.get("Prüfen") && c.to?.id === byText.get("Freigabe") && c.text === "ja"));
  // The summary for search and previews, and a version once changed.
  assert.match((await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", created.id))!.html, /Freigabe/);
  // What cannot be read creates no page.
  const before = Number((await one<{ n: number }>("SELECT COUNT(*) n FROM pages WHERE workspace_id=?", wid))!.n);
  const refused = await call(benWrite, "create_page", { workspaceId: wid, spaceId: team, title: "Nichts", kind: "whiteboard", mermaid: "pie\n  \"a\": 1" });
  assert.equal(refused.error, true);
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM pages WHERE workspace_id=?", wid))!.n), before);
  const wrongKind = await call(benWrite, "create_page", { workspaceId: wid, spaceId: team, title: "Doc", mermaid: "flowchart LR\n A-->B" });
  assert.equal(wrongKind.error, true);
});

test("create_page takes a JSON Canvas: notes, groups, links, edges and page cards", async () => {
  const target = await createPage(wid, team, ana.id, "Handbuch");
  const canvas = {
    nodes: [
      { id: "n1", type: "text", text: "# Idee\n**wichtig**", x: 0, y: 0, width: 250, height: 120, color: "4" },
      { id: "n2", type: "link", url: "https://example.org/doc", x: 400, y: 0, width: 300, height: 100 },
      { id: "n3", type: "file", file: "Ordner/Handbuch.md", x: 0, y: 300, width: 300, height: 120 },
      { id: "n4", type: "file", file: "bild.png", x: 400, y: 300, width: 200, height: 200 },
      { id: "g1", type: "group", label: "Gruppe", x: -50, y: -50, width: 800, height: 600 },
    ],
    edges: [{ id: "e1", fromNode: "n1", toNode: "n2", label: "führt zu" }],
  };
  const created = await ok(benWrite, "create_page", { workspaceId: wid, spaceId: team, title: "Canvas", kind: "whiteboard", canvas: JSON.stringify(canvas) });
  const board = await items(created.id);
  const note = board.find((i) => i.type === "sticky" && i.text?.includes("Idee"))!;
  assert.equal(note.fill, "#b2f2bb");
  assert.ok(board.some((i) => i.type === "embed" && i.url === "https://example.org/doc"));
  assert.ok(board.some((i) => i.type === "card" && i.pageId === target));
  assert.ok(board.some((i) => i.type === "frame" && i.text === "Gruppe"));
  const edge = board.find((i) => i.type === "connector")!;
  assert.equal(edge.from?.id, note.id);
  assert.equal(edge.text, "führt zu");
  // The picture is not in a vault here: a note, and named.
  assert.ok(Array.isArray(created.skipped) && created.skipped.length >= 1);
  assert.equal((await call(benWrite, "create_page", { workspaceId: wid, spaceId: team, title: "Kaputt", kind: "whiteboard", canvas: "{nicht json" })).error, true);
});

test("add, read, update and remove elements like the board's own saving", async () => {
  const pageId = await createPage(wid, team, ana.id, "Planung", "whiteboard");
  const added = await ok(benWrite, "add_whiteboard_items", {
    pageId,
    items: [
      { type: "connector", from: "a", to: "b", arrow: "both", text: "hängt ab" },
      { type: "sticky", ref: "a", text: "Erste **Notiz**", color: "pink", x: 100, y: 100 },
      { type: "shape", ref: "b", shape: "ellipse", text: "Ziel", x: 500, y: 100, w: 200, h: 120, color: "#123456" },
      { type: "text", text: "Überschrift", fontSize: 32, bold: true },
      { type: "frame", text: "Sprint", x: 0, y: 0, w: 900, h: 500 },
      { type: "linkcard", url: "https://example.org/spec", title: "Spezifikation" },
    ],
  });
  assert.equal(added.added.length, 6);
  const ids = Object.fromEntries(added.added.filter((a: { ref?: string }) => a.ref).map((a: { ref: string; id: string }) => [a.ref, a.id]));
  const board = await items(pageId);
  const byId = new Map(board.map((i) => [i.id, i]));
  const sticky = byId.get(ids.a)!;
  assert.equal(sticky.fill, "#fcc2d7");
  assert.equal(sticky.author, ben.id);
  const targetEllipse = byId.get(ids.b)!;
  assert.equal(targetEllipse.shape, "ellipse");
  assert.equal(targetEllipse.fill, "#123456");
  assert.deepEqual(targetEllipse.ownColors, ["#123456"]);
  const connector = board.find((i) => i.type === "connector")!;
  assert.deepEqual([connector.from?.id, connector.to?.id, connector.startArrow, connector.endArrow, connector.text], [ids.a, ids.b, true, true, "hängt ab"]);
  const frame = board.find((i) => i.type === "frame")!;
  assert.ok(frame.z < 0 && board.filter((i) => i.type !== "frame").every((i) => i.z > 0));
  const card = board.find((i) => i.type === "embed")!;
  assert.deepEqual([card.url, card.preview?.title, card.preview?.site], ["https://example.org/spec", "Spezifikation", "example.org"]);
  // Unplaced elements go right of the content, not on top of it.
  const text = board.find((i) => i.type === "text")!;
  assert.ok(text.x >= 900);

  // read_whiteboard: ids, types, places, texts, connections, frames.
  const read = mcpJson(await call(benRead, "read_whiteboard", { pageId }), z.object({
    count: z.number(),
    contentNote: z.string(),
    items: z.array(z.object({
      id: z.string(), type: z.string(), text: z.string().optional(), frame: z.string().optional(),
      from: z.object({ id: z.string().optional(), x: z.number(), y: z.number() }).optional(),
      arrow: z.enum(["start", "end", "both", "none"]).optional(),
    })),
  }));
  assert.equal(read.count, 6);
  assert.ok(read.contentNote);
  const listed = new Map(read.items.map((i) => [i.id, i]));
  assert.deepEqual(
    { type: listed.get(ids.a)!.type, text: listed.get(ids.a)!.text, frame: listed.get(ids.a)!.frame },
    { type: "sticky", text: "Erste **Notiz**", frame: frame.id },
  );
  assert.deepEqual(listed.get(connector.id)!.from, { id: ids.a, x: connector.from!.x, y: connector.from!.y });
  assert.equal(listed.get(connector.id)!.arrow, "both");
  assert.equal(listed.get(card.id)!.type, "linkcard");

  // Changes: only the given fields; bound connectors follow.
  await ok(benWrite, "update_whiteboard_items", { pageId, items: [{ id: ids.a, text: "Geändert", x: 140, color: "green" }, { id: connector.id, arrow: "none", to: { x: 50, y: 60 } }] });
  const after = new Map((await items(pageId)).map((i) => [i.id, i]));
  assert.deepEqual([after.get(ids.a)!.text, after.get(ids.a)!.x, after.get(ids.a)!.y, after.get(ids.a)!.fill], ["Geändert", 140, 100, "#b2f2bb"]);
  const moved = after.get(connector.id)!;
  assert.deepEqual([moved.from?.x, moved.to?.id, moved.to?.x, moved.startArrow, moved.endArrow], [240, undefined, 50, false, false]);
  assert.equal((await call(benWrite, "update_whiteboard_items", { pageId, items: [{ id: "nope", text: "x" }] })).error, true);
  assert.equal((await call(benWrite, "update_whiteboard_items", { pageId, items: [{ id: ids.b, from: ids.a }] })).error, true);

  // Locked elements stay as they are.
  await ok(benWrite, "add_whiteboard_items", { pageId, items: [{ type: "sticky", ref: "c", text: "C" }] });
  const third = (await items(pageId)).find((i) => i.text === "C")!;
  const connected = await ok(benWrite, "add_whiteboard_items", { pageId, items: [{ type: "connector", from: ids.b, to: third.id }] });
  await lock(pageId, third.id);
  const locked = await call(benWrite, "remove_whiteboard_items", { pageId, ids: [third.id] });
  assert.equal(locked.error, true);
  assert.match(locked.text, /gesperrt|locked/);

  // Removing takes the connectors attached along.
  const removed = await ok(benWrite, "remove_whiteboard_items", { pageId, ids: [ids.b] });
  assert.ok(removed.removed.includes(connected.added[0].id));
  const left = await items(pageId);
  assert.equal(left.some((i) => i.id === ids.b || i.id === connected.added[0].id), false);
  // Every change went through the board's saving: versions are kept.
  assert.ok(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM snapshots WHERE page_id=?", pageId))!.n) >= 1);
});

async function lock(pageId: string, itemId: string) {
  const Y = await import("yjs");
  const row = (await one<{ state: Uint8Array }>("SELECT state FROM whiteboards WHERE page_id=?", pageId))!;
  const doc = new Y.Doc();
  Y.applyUpdate(doc, row.state);
  doc.getMap<InstanceType<typeof Y.Map>>("items").get(itemId)!.set("locked", true);
  await run("UPDATE whiteboards SET state=? WHERE page_id=?", Y.encodeStateAsUpdate(doc), pageId);
  doc.destroy();
}

test("Mermaid onto an existing board goes right of its content", async () => {
  const pageId = await createPage(wid, team, ana.id, "Erweitern", "whiteboard");
  await ok(benWrite, "add_whiteboard_items", { pageId, items: [{ type: "sticky", text: "Da", x: 0, y: 0 }] });
  const added = await ok(benWrite, "add_whiteboard_items", { pageId, mermaid: "graph TD\n  X --> Y" });
  assert.equal(added.added, 3);
  const board: WhiteboardItem[] = await items(pageId);
  const diagramNodes = board.filter((i) => i.type === "shape");
  assert.ok(diagramNodes.every((s) => s.x >= 200));
  assert.equal((await call(benWrite, "add_whiteboard_items", { pageId, mermaid: "graph TD\n A-->B", items: [{ type: "sticky" }] })).error, true);
});

test("rights like the board: viewers, read tokens, other kinds, locked pages", async () => {
  const pageId = await createPage(wid, team, ana.id, "Nur lesen", "whiteboard");
  assert.equal((await call(cleoWrite, "add_whiteboard_items", { pageId, items: [{ type: "sticky", text: "x" }] })).error, true);
  assert.ok((await ok(cleoWrite, "read_whiteboard", { pageId })).items);
  assert.equal((await call(benRead, "add_whiteboard_items", { pageId, items: [{ type: "sticky", text: "x" }] })).error, true);
  const doc = await createPage(wid, team, ana.id, "Text");
  const notBoard = await call(benWrite, "read_whiteboard", { pageId: doc });
  assert.equal(notBoard.error, true);
  await run("UPDATE pages SET locked=1 WHERE id=?", pageId);
  assert.equal((await call(benWrite, "add_whiteboard_items", { pageId, items: [{ type: "sticky", text: "x" }] })).error, true);
  assert.equal((await items(pageId)).length, 0);
});

test("mind maps: topics listed with their tree, lines never listed, a topic removed with its branch", async () => {
  const pageId = await createPage(wid, team, ana.id, "Karte", "whiteboard");
  const page = (await one<Page>("SELECT * FROM pages WHERE id=?", pageId))!;
  const { changeBoard, setItem } = await import("../modules/whiteboards/whiteboard-change");
  const topic = (id: string, props: Partial<WhiteboardItem>): WhiteboardItem => ({ id, type: "shape", shape: "rounded", x: 0, y: 0, w: 150, h: 40, z: 1, mindMap: "r", ...props });
  await changeBoard(ben, page, (map) => {
    setItem(map, topic("r", { text: "Root", mindLayout: "both", w: 220, h: 60 }));
    setItem(map, topic("a", { text: "Alpha", mindParent: "r", mindOrder: 1, mindSide: "right" }));
    setItem(map, topic("b", { text: "Beta", mindParent: "r", mindOrder: 2, mindSide: "left", mindFolded: true }));
    setItem(map, topic("c", { text: "Gamma", mindParent: "b", mindOrder: 1 }));
    setItem(map, topic("d", { text: "Delta", mindParent: "a", mindOrder: 1 }));
    setItem(map, { id: "n", type: "sticky", text: "Notiz", x: 900, y: 0, w: 200, h: 200, z: 2 });
    setItem(map, { id: "k", type: "connector", from: { id: "d", x: 0, y: 0 }, to: { id: "n", x: 0, y: 0 }, x: 0, y: 0, w: 0, h: 0, z: 3 });
  });
  const read = await ok(benRead, "read_whiteboard", { pageId });
  const topics = z.array(z.object({
    id: z.string(), x: z.number().optional(), level: z.number().optional(), mindMap: z.string().optional(),
    mindParent: z.string().optional(), folded: z.boolean().optional(), hidden: z.boolean().optional(),
  })).parse(read.items);
  const byId = new Map(topics.map((i) => [i.id, i]));
  assert.equal(read.count, 7, "no virtual lines");
  assert.ok(!read.items.some((i: { id: string }) => i.id.startsWith("mind-line:")));
  assert.deepEqual([byId.get("r")!.level, byId.get("r")!.mindMap, byId.get("r")!.mindParent], [0, "r", undefined]);
  assert.deepEqual([byId.get("d")!.level, byId.get("d")!.mindParent], [2, "a"]);
  assert.equal(byId.get("b")!.folded, true);
  assert.equal(byId.get("c")!.hidden, true);
  assert.equal(byId.get("a")!.hidden, undefined);
  assert.equal(byId.get("n")!.mindMap, undefined);
  // Laid out: Alpha right of the central topic, Beta left of it.
  assert.ok(z.number().parse(byId.get("a")?.x) > 220 && z.number().parse(byId.get("b")?.x) < 0);

  // Removing Alpha takes Delta and the connector on Delta with it.
  const removed = await ok(benWrite, "remove_whiteboard_items", { pageId, ids: ["a"] });
  assert.deepEqual([...removed.removed].sort(), ["a", "d", "k"]);
  // A locked topic in the branch keeps it.
  await changeBoard(ben, page, (map) => map.get("c")!.set("locked", true));
  assert.equal((await call(benWrite, "remove_whiteboard_items", { pageId, ids: ["b"] })).error, true);
  const left = (await items(pageId)).map((i) => i.id).sort();
  assert.deepEqual(left, ["b", "c", "n", "r"]);
  assert.ok(!(await items(pageId)).some((i) => i.mindLine));
});
