// A whiteboard opened for a change on the server, and one change of it sent
// like the board's own saving ("whiteboard.sync", modules/whiteboards/whiteboard.ts
// syncWhiteboard): the MCP whiteboard tools (modules/mcp/mcp-whiteboard.ts)
// and the frames of breakout rooms (modules/calls/breakout-board.ts).
import * as Y from "yjs";
import { HttpError } from "@/modules/platform/http-error";
import { registeredCommandRunner } from "@/modules/platform/command-runner";
import { requirePlaintext } from "@/modules/auth/e2ee-server";
import { requireUnlocked } from "@/modules/page-locks/page-locks";
import { requirePage } from "@/modules/workspaces/permissions";
import { whiteboardData, whiteboardItems } from "@/modules/whiteboards/whiteboard";
import type { WhiteboardItem } from "@/modules/whiteboards/whiteboard-model";
import type { Identity, Page } from "@/modules/shared/types";

export async function board(user: Identity, pageId: string, write: boolean) {
  const page = await requirePage(user, pageId, write);
  if (page.kind !== "whiteboard") throw new HttpError(400, "Kein Whiteboard.");
  await requireUnlocked(user, page);
  if (write) {
    await requirePlaintext(page);
    if (page.locked) throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
  }
  return page;
}
// One change of the board, saved like the board's own saving. `change`
// gets the items map of the stored state.
export async function changeBoard(user: Identity, page: Page, change: (items: Y.Map<Y.Map<unknown>>, current: WhiteboardItem[]) => void) {
  const stored = await whiteboardData(page);
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, Buffer.from(stored.state, "base64"));
    const before = Y.encodeStateVector(doc);
    const current = whiteboardItems(doc);
    doc.transact(() => change(doc.getMap<Y.Map<unknown>>("items"), current));
    const update = Y.encodeStateAsUpdate(doc, before);
    if (update.length <= 2) return;
    await registeredCommandRunner()(user, { action: "whiteboard.sync", pageId: page.id, generation: stored.generation, update: Buffer.from(update).toString("base64") });
  } finally {
    doc.destroy();
  }
}
export function setItem(items: Y.Map<Y.Map<unknown>>, item: WhiteboardItem) {
  const map = new Y.Map<unknown>();
  for (const [key, value] of Object.entries(item)) if (key !== "id" && value !== undefined) map.set(key, value);
  items.set(item.id, map);
}
