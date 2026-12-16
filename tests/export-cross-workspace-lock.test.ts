// A whiteboard of another workspace embedded in an exported document keeps
// the locks of its own workspace: below a protected page the person has not
// unlocked, or in a journal with a PIN, its content stays out of the print
// view, the PDF and EPUB content (modules/import-export/export-content.ts) and the Markdown
// ZIP (modules/import-export/markdown-export.ts); an unlocked board of that workspace still
// comes along.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Y from "yjs";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-export-xws-"));
process.env.APP_URL = "https://flowplan.example.test";
process.env.FLOWPLAN_WORKERS = "0";
const { id, run } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { writeWhiteboard } = await import("../modules/whiteboards/whiteboard");
const { exportPrintHtml } = await import("../modules/import-export/export-pdf");
const { exportMarkdown } = await import("../modules/import-export/markdown-export");
const { sessionUnlockKey } = await import("../modules/auth/auth");
const { readExportZip } = await import("./helpers/read-export-zip");

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "", unlockKey: sessionUnlockKey(`${uid}-session`) };
}
const olga = await account("Olga"),
  max = await account("Max");
const maxToken: Identity = { ...max, unlockKey: undefined, apiScope: "write" };
const act = async <Input extends { action: string }>(body: Input, who: Identity) => await command(who, body);

// Workspace B: Max reads it, never unlocked its protected space.
const wB = await createWorkspace(olga.id, "B");
await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)", wB, max.id, "viewer");
const team = createdResult(await act({ action: "space.create", workspaceId: wB, name: "Team" }, olga)).id;
async function board(title: string, mark: string, parentId?: string) {
  const boardId = createdResult(await act({ action: "page.create", workspaceId: wB, spaceId: team, title, kind: "whiteboard", ...(parentId && { parentId }) }, olga)).id;
  const doc = new Y.Doc();
  const item = new Y.Map<unknown>();
  for (const [k, v] of Object.entries({ type: "sticky", x: 0, y: 0, w: 160, h: 120, z: 1, text: mark })) item.set(k, v);
  doc.getMap<Y.Map<unknown>>("items").set("a", item);
  await writeWhiteboard(boardId, Y.encodeStateAsUpdate(doc));
  return boardId;
}
const open = await board("Open", "OPEN-BOARD-MARK");
const protectedBoard = await board("Protected", "PROTECTED-BOARD-MARK");
const journal = createdResult(await act({ action: "page.create", workspaceId: wB, spaceId: team, title: "Journal" }, olga)).id;
await run("INSERT INTO journal_settings(page_id,lock_hash) VALUES(?,?)", journal, "pin-hash");
const pinBoard = await board("In the journal", "PIN-BOARD-MARK", journal);
await act({ action: "protection.set", spaceId: team, password: "geheim-123" }, olga);
await act({ action: "protection.page", pageId: protectedBoard, protected: true }, olga);
await act({ action: "protection.lock", spaceId: null }, olga);

// Max's own workspace: a document embedding all three boards.
const wA = await createWorkspace(max.id, "Own");
const own = (await bootstrap(max, wA)).spaces[0].id;
const docId = createdResult(await act({ action: "page.create", workspaceId: wA, spaceId: own, title: "Doc" }, max)).id;
await run(
  "UPDATE documents SET html=?,state=NULL WHERE page_id=?",
  `<p>x</p>${[open, protectedBoard, pinBoard].map((b) => `<div data-whiteboard="${b}" data-whiteboard-height="300"></div>`).join("")}`,
  docId,
);

const decoded = (html: string) =>
  html + [...html.matchAll(/data:image\/svg\+xml;base64,([A-Za-z0-9+/=]+)/g)].map((m) => Buffer.from(m[1], "base64").toString("utf8")).join("\n");

test("the print view (PDF, EPUB) leaves out boards locked in their own workspace, as a session and as a token", async () => {
  for (const who of [max, maxToken]) {
    const html = decoded((await exportPrintHtml(who, { pageId: docId })).html);
    assert.ok(html.includes("OPEN-BOARD-MARK"), "an unlocked board of another workspace still comes along");
    assert.ok(!html.includes("PROTECTED-BOARD-MARK"));
    assert.ok(!html.includes("PIN-BOARD-MARK"));
  }
});

test("the Markdown ZIP leaves them out too", async () => {
  const { bytes } = await exportMarkdown(max, { pageId: docId, format: "zip", includeSubpages: false });
  const text = [...(await readExportZip(bytes)).values()].map((b) => b.toString("utf8")).join("\n");
  assert.ok(text.includes("OPEN-BOARD-MARK"), "an unlocked board of another workspace still comes along");
  assert.ok(!text.includes("PROTECTED-BOARD-MARK"));
  assert.ok(!text.includes("PIN-BOARD-MARK"));
});
