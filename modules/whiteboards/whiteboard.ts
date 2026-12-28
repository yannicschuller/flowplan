import { movedBindings } from "@/modules/shared/flowlet-surfaces";
import * as Y from "yjs";
import { isCellText } from "@/modules/database-model/empty-value";
import { z } from "zod";
import { and, eq, gt, ne, sql } from "drizzle-orm";
import { id, nowText } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { notificationsTable } from "@/modules/platform/db-schema/notifications";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { snapshotsTable } from "@/modules/platform/db-schema/snapshots";
import { usersTable } from "@/modules/platform/db-schema/users";
import { whiteboardPresenceTable } from "@/modules/platform/db-schema/whiteboard-presence";
import { whiteboardsTable } from "@/modules/platform/db-schema/whiteboards";
import { HttpError } from "@/modules/platform/http-error";
import { pageRole, requirePage } from "@/modules/workspaces/permissions";
import { retitleMentions, summaryHtml } from "./whiteboard-richtext";
import { notificationFields } from "@/modules/platform/notification-fields";
import { requireUnlocked } from "@/modules/page-locks/page-locks";
import { escaped } from "@/modules/document-model/document-server";
import { itemText, type WhiteboardItem, type WhiteboardMessage } from "./whiteboard-model";
import { applyRackLayout } from "./whiteboard-rack";
import type { Identity, Page } from "@/modules/shared/types";
// Private mode: private writers' changes stay out of the shared board.
import { assertNoPrivateGap, withoutPrivateChanges } from "./whiteboard-private-guard";
import { afterTransaction } from "@/modules/platform/db-driver/context";
import { signalBoard } from "./whiteboard-presence";

// Whiteboards: the board is a Yjs document (see whiteboard-model.ts) that
// clients exchange like documents. The texts on the board are kept as a
// summary in documents.html for search, previews and exports.
type Stored = { state: Uint8Array; generation: string };
// The board changed: everyone on it syncs now (modules/whiteboards/ui,
// modules/publishing/share-canvas.ts for guests) instead of asking every second. Once the
// write has committed – asked before, they would read the old state. `from`
// names the browser that wrote, which needs no signal.
export function boardChanged(pageId: string, from?: string) {
  afterTransaction(() => signalBoard(pageId, { type: "changed", ...(!!from && { from }) }));
}
// What a client is missing: with its state vector only the difference
// (and the delete set), without one – older clients – the whole state.
export function missingFor(doc: Y.Doc, vector?: string) {
  if (vector)
    try {
      return Y.encodeStateAsUpdate(doc, Buffer.from(vector, "base64"));
    } catch {
      // Not a state vector: the whole state.
    }
  return Y.encodeStateAsUpdate(doc);
}
export function whiteboardItems(doc: Y.Doc): WhiteboardItem[] {
  const items: WhiteboardItem[] = [];
  type StoredItem = { toJSON(): Omit<WhiteboardItem, "id"> } & Y.Map<unknown>;
  doc.getMap<StoredItem>("items").forEach((value, key) => {
    if (value instanceof Y.Map)
      items.push({ ...value.toJSON(), id: key });
  });
  // Racks give devices their place (modules/whiteboards/whiteboard-rack.ts).
  return applyRackLayout(items.sort((a, b) => (a.z || 0) - (b.z || 0)));
}
export function whiteboardSummary(items: WhiteboardItem[]) {
  return items
    // Covered cards stay out of search and previews until uncovered.
    .filter((item) => !item.covered)
    .map((item) => {
      // Mentions (#567) stay links here: backlinks, the graph, renames and
      // notifications read them from documents.html as in documents.
      if (isCellText(item.text) && MENTION_IN_TEXT.test(item.text)) {
        const rest = itemText({ ...item, text: undefined });
        const text = summaryHtml(item.text);
        return text || rest ? `<p>${text}${text && rest ? " " : ""}${escaped(rest.slice(0, 2000))}</p>` : "";
      }
      const text = itemText(item);
      return text ? `<p>${escaped(text.slice(0, 2000))}</p>` : "";
    })
    .join("")
    .slice(0, 400000);
}
const MENTION_IN_TEXT = /\]\((?:\/?#page=|mention:)/;
// People mentioned in a board's text for the first time are told, like in
// documents (modules/api/api.ts document.update): not the writer, only people who
// may open the board, once per mention (the summary before had none).
async function notifyBoardMentions(user: Identity, page: Page, before: string, after: string) {
  const seen = new Set<string>();
  for (const match of after.matchAll(/data-mention="([^"]+)"/g)) {
    const uid = match[1];
    if (seen.has(uid) || uid === user.id || before.includes(`data-mention="${uid}"`)) continue;
    seen.add(uid);
    const [person] = await orm.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, uid)).limit(1);
    if (!person || !(await pageRole({ ...user, id: uid }, page))) continue;
    const [actor_id, subtype, severity, params, excerpt] = notificationFields({ actorId: user.id, subtype: "mention", params: { actor: user.name, page: page.title } });
    await orm.insert(notificationsTable).values({
      id: id(),
      user_id: uid,
      body: `${user.name} hat dich in „${page.title}“ erwähnt`,
      page_id: page.id,
      kind: "mention",
      actor_id,
      subtype,
      severity,
      params,
      excerpt,
    });
    const { mentionWebhook } = await import("@/modules/notifications/webhook-emit");
    await mentionWebhook(page.workspace_id, page.id, null, uid, user.name, user.id);
  }
}
// A page or record was renamed (modules/documents/link-titles.ts followRename): its
// mentions on this board that read the old title get the new one. The
// open boards sync the change like any other.
export async function retitleBoardMentions(page: Page, target: { pageId: string; rowId?: string }, before: string, after: string) {
  const s = await stored(page, true);
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, s.state);
    const vector = Y.encodeStateVector(doc);
    doc.transact(() => {
      doc.getMap<Y.Map<unknown>>("items").forEach((map) => {
        if (!(map instanceof Y.Map)) return;
        const text = map.get("text");
        if (!isCellText(text)) return;
        const next = retitleMentions(text, target, before, after);
        if (next !== null) map.set("text", next);
      });
    });
    if (Y.encodeStateAsUpdate(doc, vector).length <= 2) return false;
    await orm.update(whiteboardsTable).set({ state: Y.encodeStateAsUpdate(doc), updated_at: nowText() }).where(eq(whiteboardsTable.page_id, page.id));
    await orm.update(documentsTable).set({ html: whiteboardSummary(whiteboardItems(doc)) }).where(eq(documentsTable.page_id, page.id));
    boardChanged(page.id);
    return true;
  } finally {
    doc.destroy();
  }
}
// `forUpdate`: locked until the commit (PostgreSQL), for a merge.
// The stored board of a page, if any.
async function storedRow(pageId: string, forUpdate = false): Promise<Stored | undefined> {
  const query = orm
    .select({ state: whiteboardsTable.state, generation: whiteboardsTable.generation })
    .from(whiteboardsTable)
    .where(eq(whiteboardsTable.page_id, pageId))
    .$dynamic();
  const [row] = await (forUpdate ? query.for("update") : query);
  return row;
}
async function stored(page: Page, forUpdate = false): Promise<Stored> {
  let row = await storedRow(page.id, forUpdate);
  if (!row) {
    const doc = new Y.Doc();
    doc.getMap("items");
    await orm.insert(whiteboardsTable).values({ page_id: page.id, state: Y.encodeStateAsUpdate(doc), generation: id() }).onConflictDoNothing();
    doc.destroy();
    row = (await storedRow(page.id, forUpdate))!;
  }
  return row;
}
export async function whiteboardData(page: Page) {
  const s = await stored(page);
  return {
    state: Buffer.from(s.state).toString("base64"),
    generation: s.generation,
  };
}
export async function whiteboardSnapshotItems(page: Page) {
  // Only read: a board that was never opened has no row yet and no items
  // (the exports read it in a worker thread, which does not write).
  const row = await storedRow(page.id);
  if (!row) return [];
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, row.state);
    return whiteboardItems(doc);
  } finally {
    doc.destroy();
  }
}
// The state before a change as a version, at most one every five minutes.
async function snapshotBefore(page: Page, user: Identity, state: Uint8Array) {
  const [recent] = await orm
    .select({ id: snapshotsTable.id })
    .from(snapshotsTable)
    .where(and(eq(snapshotsTable.page_id, page.id), gt(snapshotsTable.created_at, nowText(Date.now() - 300_000))))
    .limit(1);
  if (recent) return;
  await orm.insert(snapshotsTable).values({
    id: id(),
    page_id: page.id,
    state,
    html: whiteboardSummary(await whiteboardSnapshotItems(page)),
    title: page.title,
    created_by: user.id,
  });
}
const syncInput = z.object({
  pageId: z.string().uuid(),
  generation: z.string().max(100),
  update: z.string().max(8_000_000).optional(),
  // The client's state vector: the answer carries only what it lacks.
  vector: z.string().max(100_000).optional(),
  // The client's id on the board's live channel (no signal back to it).
  client: z.string().max(100).optional(),
  cursor: z
    .object({ x: z.number().finite(), y: z.number().finite() })
    .nullable()
    .optional(),
});
// `onChange`: called when the update changed the board (#1562).
export async function syncWhiteboard(user: Identity, raw: Partial<z.input<typeof syncInput>>, onChange?: () => void) {
  const b = syncInput.parse(raw);
  const page = await requirePage(user, b.pageId, !!b.update);
  if (page.kind !== "whiteboard") throw new HttpError(400, "Kein Whiteboard.");
  await requireUnlocked(user, page);
  const s = await stored(page, !!b.update);
  if (b.generation !== s.generation)
    throw new HttpError(
      409,
      "Eine neue Version des Whiteboards ist verfügbar. Es wird neu geladen.",
    );
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, s.state);
    if (b.update) {
      if (page.locked) throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
      const update = await withoutPrivateChanges(page.id, Buffer.from(b.update, "base64"));
      // Yjs reports an update only when something in it is new.
      let changed = false;
      const note = () => (changed = true);
      doc.on("update", note);
      Y.applyUpdate(doc, update);
      doc.off("update", note);
      await assertNoPrivateGap(page.id, doc);
      if (changed) {
        onChange?.();
        const items = whiteboardItems(doc);
        if (items.length > 5000)
          throw new HttpError(413, "Zu viele Elemente auf dem Whiteboard.");
        await snapshotBefore(page, user, s.state);
        await orm.update(whiteboardsTable).set({ state: Y.encodeStateAsUpdate(doc), updated_at: nowText() }).where(eq(whiteboardsTable.page_id, page.id));
        const summary = whiteboardSummary(items);
        const [document] = await orm.select({ html: documentsTable.html }).from(documentsTable).where(eq(documentsTable.page_id, page.id)).limit(1);
        const previous = document?.html || "";
        if (summary.includes("data-mention=")) await notifyBoardMentions(user, page, previous, summary);
        await orm.update(documentsTable).set({ html: summary, updated_at: nowText() }).where(eq(documentsTable.page_id, page.id));
        await orm.update(pagesTable).set({ updated_at: nowText() }).where(eq(pagesTable.id, page.id));
        boardChanged(page.id, b.client);
      }
    }
    if (b.cursor !== undefined)
      if (b.cursor)
        await orm
          .insert(whiteboardPresenceTable)
          .values({ page_id: page.id, user_id: user.id, name: user.name, x: b.cursor.x, y: b.cursor.y, seen: Date.now() })
          .onConflictDoUpdate({
            target: [whiteboardPresenceTable.page_id, whiteboardPresenceTable.user_id],
            set: { name: sql`excluded.name`, x: sql`excluded.x`, y: sql`excluded.y`, seen: sql`excluded.seen` },
          });
      else
        await orm
          .delete(whiteboardPresenceTable)
          .where(and(eq(whiteboardPresenceTable.page_id, page.id), eq(whiteboardPresenceTable.user_id, user.id)));
    return {
      state: Buffer.from(missingFor(doc, b.vector)).toString("base64"),
      presence: await orm
        .select({
          user_id: whiteboardPresenceTable.user_id,
          name: whiteboardPresenceTable.name,
          x: whiteboardPresenceTable.x,
          y: whiteboardPresenceTable.y,
        })
        .from(whiteboardPresenceTable)
        .where(
          and(
            eq(whiteboardPresenceTable.page_id, page.id),
            ne(whiteboardPresenceTable.user_id, user.id),
            gt(whiteboardPresenceTable.seen, Date.now() - 8000),
          ),
        ),
    };
  } finally {
    doc.destroy();
  }
}
// Copies (page duplicates, templates, archives) get the same board with a
// new identity; ids of pages on cards are mapped when copied along.
export async function copyWhiteboard(
  source: string,
  target: string,
  pageIds?: Map<string, string>,
  rewrite: (value: string) => string = (value) => value,
) {
  const s = await storedRow(source);
  if (s) await writeWhiteboard(target, s.state, pageIds, rewrite);
}
// Properties that hold file addresses inside them: the pictures of link
// cards and table previews (#455) and the attachments of comment messages.
const REWRITTEN = new Set(["preview", "links", "messages"]);
type BoardValue = WhiteboardItem[keyof WhiteboardItem] | WhiteboardMessage | null | bigint | Uint8Array | BoardValue[] | { [key: string]: BoardValue };
const isBoardObject = (value: BoardValue): value is { [key: string]: BoardValue } => z.util.isObject(value);
function rewriteJson(value: BoardValue, rewrite: (value: string) => string): BoardValue {
  if (isCellText(value)) return rewrite(value);
  if (Array.isArray(value)) return value.map((v) => rewriteJson(v, rewrite));
  if (isBoardObject(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, rewriteJson(v, rewrite)]));
  return value;
}
// Stores a board for a new page from another board's state (copies,
// archives), with page ids on cards and image addresses mapped.
export async function writeWhiteboard(
  target: string,
  state: Uint8Array,
  pageIds?: Map<string, string>,
  rewrite: (value: string) => string = (value) => value,
  // Records on cards (archives give their records new ids).
  rowIds?: Map<string, string>,
) {
  const from = new Y.Doc(),
    to = new Y.Doc();
  try {
    Y.applyUpdate(from, state);
    const items = to.getMap<Y.Map<unknown>>("items");
    for (const item of whiteboardItems(from)) {
      const map = new Y.Map<unknown>();
      for (const [key, value] of Object.entries(item))
        if (key !== "id")
          map.set(
            key,
            key === "pageId" && isCellText(value)
              ? pageIds?.get(value) || value
              : key === "flowletBindings" && isCellText(value)
              ? movedBindings(value, pageIds ?? new Map())
              : key === "rowId" && isCellText(value)
                ? rowIds?.get(value) || value
                : key === "src" && isCellText(value)
                  ? rewrite(value)
                  : REWRITTEN.has(key) && (z.util.isObject(value) || Array.isArray(value))
                    ? rewriteJson(value, rewrite)
                    : value,
          );
      items.set(item.id, map);
    }
    await orm
      .insert(whiteboardsTable)
      .values({ page_id: target, state: Y.encodeStateAsUpdate(to), generation: id() })
      .onConflictDoUpdate({
        target: whiteboardsTable.page_id,
        set: { state: sql`excluded.state`, generation: sql`excluded.generation`, updated_at: sql`excluded.updated_at` },
      });
    const summary = whiteboardSummary(whiteboardItems(to));
    await orm
      .insert(documentsTable)
      .values({ page_id: target, html: summary })
      .onConflictDoUpdate({ target: documentsTable.page_id, set: { html: sql`excluded.html` } });
  } finally {
    from.destroy();
    to.destroy();
  }
}
export async function restoreWhiteboardSnapshot(page: Page, state: Uint8Array) {
  await orm.update(whiteboardsTable).set({ state, generation: id(), updated_at: nowText() }).where(eq(whiteboardsTable.page_id, page.id));
  // A new generation: the open boards reload.
  boardChanged(page.id);
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, state);
    await orm.update(documentsTable).set({ html: whiteboardSummary(whiteboardItems(doc)) }).where(eq(documentsTable.page_id, page.id));
  } finally {
    doc.destroy();
  }
}
