// "Auf Whiteboards" (#1072): the whiteboards that show a card – or a pin
// (#1071) – of a page or record, listed with the page or record and opened
// at that card (#page=<board>&item=<card>, modules/whiteboards/ui/
// board-extras.tsx flies there and lights it up).
//
// whiteboard_cards (schema 199) is the index: per board and card element
// the page and record it shows, looked up by (page_id,row_id) – no board is
// read when a page opens. Triggers (modules/platform/db.ts migrateWhiteboardCards) only
// mark a board in whiteboard_card_dirty whenever its stored state is
// written – syncs, guests' edits, copies, imports, restored versions,
// private mode's reveal, anything that writes whiteboards.state – and
// drainBoardCards() reads the marked boards again before a lookup, like
// text_links (modules/document-model/text-links.ts). Schema 199's data step (modules/api/data-steps.ts
// whiteboard-cards-199) marks every board once.
//
// Only what the reader may see: the page or record itself (else nothing),
// and of the boards only those they may open (not in the trash, not behind
// a journal PIN). Covered cards (workshops) stay out until uncovered.
import { isCellText } from "@/modules/database-model/empty-value";
import * as Y from "yjs";
import { all, one, run, transaction } from "@/modules/platform/db";
import { readerThread } from "@/modules/platform/db-driver/context";
import { pageRole, requirePage } from "@/modules/workspaces/permissions";
import { journalLocked, requireUnlocked } from "@/modules/workspaces/page-lock-check";
import { rowRole } from "@/modules/record-access/row-access";
import { HttpError } from "@/modules/platform/http-error";
import type { WhiteboardItem } from "./whiteboard-model";
import type { Identity, Page } from "@/modules/shared/types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ITEM_ID = /^[\w-]{1,64}$/;
// At most this many boards are listed (the most recently changed first).
export const BOARD_BACKLINKS_LIMIT = 50;

export type BoardCardRef = { itemId: string; pageId: string; rowId: string };
// The cards of a board's items: page and record cards (pins too), not
// covered ones, each with a well-formed target.
type StoredCard = Pick<WhiteboardItem, "id" | "type"> & { pageId?: unknown; rowId?: unknown; covered?: unknown };
const isTargetId = (id: StoredCard["pageId"]): id is string => isCellText(id) && UUID.test(id);
export function boardCardRefs(items: readonly StoredCard[]): BoardCardRef[] {
  const out: BoardCardRef[] = [];
  for (const item of items) {
    if (item.type !== "card" || item.covered || !isTargetId(item.pageId) || !ITEM_ID.test(item.id)) continue;
    const rowId = isTargetId(item.rowId) ? item.rowId : "";
    if (item.rowId && !rowId) continue;
    out.push({ itemId: item.id, pageId: item.pageId.toLowerCase(), rowId: rowId.toLowerCase() });
  }
  return out;
}
// The cards in a stored board state (Yjs update).
export function stateCardRefs(state: Uint8Array): BoardCardRef[] {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, state);
    const items: StoredCard[] = [];
    doc.getMap<Y.Map<unknown>>("items").forEach((map, id) => {
      if (!(map instanceof Y.Map) || map.get("type") !== "card") return;
      items.push({ id, type: "card", pageId: map.get("pageId"), rowId: map.get("rowId"), covered: map.get("covered") });
    });
    return boardCardRefs(items);
  } catch {
    // An unreadable state has no cards to list.
    return [];
  } finally {
    doc.destroy();
  }
}

// Writes a board's cards into the index (replacing what was there).
export async function indexBoardCards(boardId: string, refs: readonly BoardCardRef[]) {
  await run("DELETE FROM whiteboard_cards WHERE board_id=?", boardId);
  for (const ref of refs.slice(0, 5000))
    await run(
      "INSERT INTO whiteboard_cards(board_id,item_id,page_id,row_id) VALUES(?,?,?,?) ON CONFLICT DO NOTHING",
      boardId,
      ref.itemId,
      ref.pageId,
      ref.rowId,
    );
}

const BATCH = 20;
// Reads the marked boards again: the index is current afterwards. Cheap
// when nothing is marked (one indexed read). A worker thread only reads.
export async function drainBoardCards() {
  if (readerThread()) return;
  for (;;) {
    const marked = await all<{ board_id: string }>("SELECT board_id FROM whiteboard_card_dirty ORDER BY board_id LIMIT ?", BATCH);
    if (!marked.length) return;
    for (const { board_id } of marked)
      await transaction(async () => {
        // The mark goes first: a change that comes in meanwhile marks the
        // board again.
        await run("DELETE FROM whiteboard_card_dirty WHERE board_id=?", board_id);
        const stored = await one<{ state: Uint8Array }>("SELECT state FROM whiteboards WHERE page_id=?", board_id);
        if (!stored) await run("DELETE FROM whiteboard_cards WHERE board_id=?", board_id);
        else await indexBoardCards(board_id, stateCardRefs(stored.state));
      });
  }
}

export type BoardBacklink = { id: string; title: string; icon: string; itemId: string; cards: number };
// The boards with a card of the page (or of its record `rowId`) that the
// reader may open, each with its first card (the one to fly to).
export async function boardBacklinks(user: Identity, pageId: string, rowId?: string): Promise<BoardBacklink[]> {
  const page = await requirePage(user, pageId);
  await requireUnlocked(user, page);
  if (rowId) {
    if (page.kind !== "database") throw new HttpError(404, "Eintrag nicht gefunden.");
    const row = await one<{ id: string; access: string; created_by: string }>("SELECT id,access,created_by FROM rows WHERE id=? AND page_id=?", rowId, page.id);
    if (!row || !(await rowRole(user, page, row))) throw new HttpError(404, "Eintrag nicht gefunden.");
  }
  await drainBoardCards();
  const found = await all<Page & { item_id: string }>(
    `SELECT p.*,c.item_id FROM whiteboard_cards c JOIN pages p ON p.id=c.board_id
     WHERE c.page_id=? AND c.row_id=? AND p.deleted_at IS NULL AND p.kind='whiteboard'
     ORDER BY p.updated_at DESC,p.id,c.item_id`,
    page.id.toLowerCase(),
    (rowId || "").toLowerCase(),
  );
  const out: BoardBacklink[] = [];
  const seen = new Map<string, BoardBacklink | null>();
  for (const board of found) {
    if (seen.has(board.id)) {
      const known = seen.get(board.id);
      if (known) known.cards++;
      continue;
    }
    if (out.length >= BOARD_BACKLINKS_LIMIT) break;
    const readable = !!(await pageRole(user, board)) && !(await journalLocked(user, board));
    const entry = readable ? { id: board.id, title: board.title, icon: board.icon || "", itemId: board.item_id, cards: 1 } : null;
    seen.set(board.id, entry);
    if (entry) out.push(entry);
  }
  return out;
}
