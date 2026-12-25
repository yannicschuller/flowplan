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

// ---- #1722: seeing the board, sides, order, locks, pictures ----

// Read by hand: the shared MCP client (tests/helpers/mcp-response.ts) takes text parts only.
const shown = z.object({
  result: z.object({ content: z.array(z.object({ type: z.string(), text: z.string().optional(), data: z.string().optional(), mimeType: z.string().optional() })).min(1), isError: z.boolean().optional() }),
});
let renderSeq = 100_000;
async function render(user: Identity, args: McpArguments) {
  const answer = shown.parse(await handleMcpMessage(user, { jsonrpc: "2.0", id: ++renderSeq, method: "tools/call", params: { name: "render_whiteboard", arguments: args } }));
  const { content, isError } = answer.result;
  const image = content.find((part) => part.type === "image");
  return { error: !!isError, text: content[0].text!, facts: isError ? {} : JSON.parse(content[0].text!), image: image && { mime: image.mimeType, bytes: Buffer.from(image.data!, "base64") } };
}
const pixels = async (bytes: Buffer) => {
  const sharp = (await import("sharp")).default;
  const { data, info } = await sharp(bytes).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const at = (x: number, y: number) => [...data.subarray((y * info.width + x) * 3, (y * info.width + x) * 3 + 3)];
  return { width: info.width, height: info.height, at };
};
// A red picture of 600 × 300 pixels, uploaded like an assistant does.
async function redPicture(user: Identity, pageId: string, width = 600) {
  const sharp = (await import("sharp")).default;
  const png = await sharp({ create: { width, height: 300, channels: 3, background: "#ff0000" } }).png().toBuffer();
  return z.object({ url: z.string() }).parse(await ok(user, "upload_file", { pageId, name: "red.png", content: png.toString("base64") }));
}

test("render_whiteboard: the board, a frame and a region as PNG", async () => {
  assert.ok(mcpToolNames(benRead).includes("render_whiteboard"));
  const pageId = await createPage(wid, team, ana.id, "Bild", "whiteboard");
  const empty = await render(benRead, { pageId });
  assert.equal(empty.facts.empty, true);
  assert.equal(empty.image, undefined);

  const { added } = await ok(benWrite, "add_whiteboard_items", {
    pageId,
    items: [
      { type: "frame", ref: "f", text: "Lane", x: 1000, y: 0, w: 400, h: 300 },
      { type: "shape", ref: "a", color: "#00ff00", stroke: "#00ff00", x: 0, y: 0, w: 200, h: 100 },
      { type: "shape", ref: "b", text: "In lane", color: "#0000ff", stroke: "#0000ff", x: 1100, y: 100, w: 100, h: 100 },
    ],
  });
  const whole = await render(benRead, { pageId, width: 800 });
  assert.equal(whole.error, false, whole.text);
  assert.ok(whole.facts.contentNote, "marked as content of other people");
  assert.equal(whole.image!.mime, "image/png");
  const all = await pixels(whole.image!.bytes);
  assert.deepEqual([all.width, all.height], [whole.facts.width, whole.facts.height]);
  assert.equal(all.width, 800);
  // As the description says: image x = (board x - region.x) * scale.
  const on = (x: number, y: number) => all.at(Math.round((x - whole.facts.region.x) * whole.facts.scale), Math.round((y - whole.facts.region.y) * whole.facts.scale));
  assert.deepEqual(on(100, 50), [0, 255, 0]);
  assert.deepEqual(on(600, 150), [255, 255, 255]);

  const frame = await render(benRead, { pageId, frame: added[0].id, width: 600 });
  assert.ok(frame.facts.region.x > 900 && frame.facts.region.w < 500);
  const region = await render(benRead, { pageId, region: { x: -500, y: 0, w: 600, h: 100 }, width: 600 });
  assert.deepEqual(region.facts.region, { x: -500, y: 0, w: 600, h: 100 });
  const part = await pixels(region.image!.bytes);
  assert.deepEqual([part.at(100, 50), part.at(550, 50)], [[255, 255, 255], [0, 255, 0]], "white beside the content");

  assert.equal((await render(benRead, { pageId, frame: added[1].id })).error, true, "not a frame");
  assert.equal((await render(benRead, { pageId: await createPage(wid, team, ana.id, "Kein Board") })).error, true);
  const stranger = await tokenFor(await person("Dora"), "read");
  assert.equal((await render(stranger, { pageId })).error, true);
});

test("pictures from upload_file on a board, drawn only for who may read them", async () => {
  const pageId = await createPage(wid, team, ana.id, "Bilder", "whiteboard");
  const { url } = await redPicture(benWrite, pageId);
  const { added } = await ok(benWrite, "add_whiteboard_items", { pageId, items: [{ type: "image", file: url, x: 0, y: 0 }, { type: "image", file: url.split("/").pop()!, x: 600, y: 0, w: 100 }] });
  const [first, second] = added.map((a: { id: string }) => a.id);
  const placed = new Map((await items(pageId)).map((i) => [i.id, i]));
  assert.deepEqual([placed.get(first)!.src, placed.get(first)!.w, placed.get(first)!.h], [url, 480, 240]);
  assert.deepEqual([placed.get(second)!.src, placed.get(second)!.w, placed.get(second)!.h], [url, 100, 50]);
  assert.equal((await ok(benRead, "read_whiteboard", { pageId })).items[0].file, url);
  const shown = await render(benRead, { pageId, region: { x: 0, y: 0, w: 480, h: 240 }, width: 480 });
  const [r, g] = (await pixels(shown.image!.bytes)).at(240, 120);
  assert.ok(r > 240 && g < 20);
  assert.equal(shown.facts.picturesLeftOut, undefined);

  // Not without a file, not a file on something else, not a text file.
  assert.equal((await call(benWrite, "add_whiteboard_items", { pageId, items: [{ type: "image" }] })).error, true);
  assert.equal((await call(benWrite, "add_whiteboard_items", { pageId, items: [{ type: "sticky", file: url }] })).error, true);
  const text = await ok(benWrite, "upload_file", { pageId, name: "a.txt", content: Buffer.from("Hello").toString("base64") });
  assert.match((await call(benWrite, "add_whiteboard_items", { pageId, items: [{ type: "image", file: text.url }] })).text, /not an image/);

  // A picture of Ana's private space: Ben can't put it on a board, and a
  // board that names it all the same shows it to Ana only.
  const own = await id();
  await run("INSERT INTO spaces(id,workspace_id,name,icon,visibility,owner_id) VALUES(?,?,?,?,?,?)", own, wid, "Ana", "", "private", ana.id);
  const secret = await createPage(wid, own, ana.id, "Privat");
  const hidden = await redPicture(await tokenFor(ana, "write"), secret, 300);
  assert.notEqual(hidden.url, url);
  assert.equal((await call(benWrite, "add_whiteboard_items", { pageId, items: [{ type: "image", file: hidden.url }] })).error, true);
  const { changeBoard, setItem } = await import("../modules/whiteboards/whiteboard-change");
  await changeBoard(ben, (await one<Page>("SELECT * FROM pages WHERE id=?", pageId))!, (map) => setItem(map, { id: "x", type: "image", src: hidden.url, x: 0, y: 1000, w: 100, h: 100, z: 9 }));
  const forBen = await render(benRead, { pageId, region: { x: 0, y: 1000, w: 100, h: 100 }, width: 200 });
  assert.equal(forBen.facts.picturesLeftOut, 1);
  assert.notDeepEqual((await pixels(forBen.image!.bytes)).at(100, 100), [255, 0, 0]);
  const forAna = await render(await tokenFor(ana, "read"), { pageId, region: { x: 0, y: 1000, w: 100, h: 100 }, width: 200 });
  assert.equal(forAna.facts.picturesLeftOut, undefined);
});

test("connector ends on a side, order and locks", async () => {
  const pageId = await createPage(wid, team, ana.id, "Seiten", "whiteboard");
  const { added } = await ok(benWrite, "add_whiteboard_items", {
    pageId,
    items: [
      { type: "shape", ref: "a", x: 0, y: 0, w: 100, h: 100 },
      { type: "shape", ref: "b", x: 300, y: 0, w: 100, h: 100 },
      { type: "connector", from: { id: "a", side: "bottom" }, to: { id: "b", side: "top" } },
      { type: "shape", ref: "bg", x: -50, y: -50, w: 600, h: 300, order: "back", locked: true },
    ],
  });
  const [a, b, line, lane] = added.map((i: { id: string }) => i.id);
  const end = z.looseObject({ side: z.string().optional() }).optional();
  const listedItems = z.array(z.object({ id: z.string(), locked: z.boolean().optional(), from: end, to: end }));
  const listed = async () => listedItems.parse((await ok(benRead, "read_whiteboard", { pageId })).items);
  let list = await listed();
  assert.deepEqual(list.map((i) => i.id), [lane, a, b, line], "back to front");
  assert.equal(list[0].locked, true);
  assert.deepEqual(list[3].from, { id: a, x: 50, y: 100, side: "bottom" });
  assert.equal(list[3].to!.side, "top");

  // Named again by its id the end stays fixed; auto lets it go.
  await ok(benWrite, "update_whiteboard_items", { pageId, items: [{ id: line, from: a, to: { id: b, side: "auto" } }, { id: a, order: "front" }] });
  list = await listed();
  assert.deepEqual(list.map((i) => i.id), [lane, b, line, a]);
  assert.equal(list[2].from!.side, "bottom");
  assert.equal(list[2].to!.side, undefined);

  // Locked: only a change that unlocks it by name goes through.
  assert.equal((await call(benWrite, "update_whiteboard_items", { pageId, items: [{ id: lane, x: 5 }] })).error, true);
  assert.equal((await call(benWrite, "update_whiteboard_items", { pageId, items: [{ id: lane, locked: true, x: 5 }] })).error, true);
  assert.equal((await call(benWrite, "remove_whiteboard_items", { pageId, ids: [lane] })).error, true);
  await ok(benWrite, "update_whiteboard_items", { pageId, items: [{ id: lane, locked: false, x: 5 }, { id: lane, y: 6, locked: true }] });
  const moved = (await items(pageId)).find((i) => i.id === lane)!;
  assert.deepEqual([moved.x, moved.y, moved.locked], [5, 6, true]);
});
