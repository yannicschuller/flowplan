// Workshop facilitation on whiteboards beyond what the board document
// itself carries (timer, votes and "Folge mir" live in its meta map):
//
// - Private mode: everyone brainstorms on their own; others' new items are
//   only counted until "Aufdecken". The private changes of each person are
//   stored here, outside the board (see modules/whiteboards/whiteboard-private-mode.ts), so
//   nothing private reaches another browser, the search, exports, previews,
//   AI features or the API until they are merged into the board.
// - Planning poker: a deck, the items to estimate one after another and
//   every person's card – sent to the others only after the reveal.
// - "Alle zu mir holen": a one-time jump of everyone's view.
//
// Changes are announced on the board's live channel (modules/whiteboards/whiteboard-
// presence.ts) as a bare signal; each browser then asks for its own view.
import * as Y from "yjs";
import { z } from "zod";
import { isCellText } from "@/modules/database-model/empty-value";
import { and, asc, count, desc, eq, gt, isNull, lt, sql } from "drizzle-orm";
import { id, transaction, nowText } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { snapshotsTable } from "@/modules/platform/db-schema/snapshots";
import { whiteboardPrivatePartsTable } from "@/modules/platform/db-schema/whiteboard-private-parts";
import { whiteboardPrivateTable } from "@/modules/platform/db-schema/whiteboard-private";
import { whiteboardsTable } from "@/modules/platform/db-schema/whiteboards";
import { whiteboardEstimateVotesTable } from "./db-schema/whiteboard-estimate-votes";
import { whiteboardEstimationTable } from "./db-schema/whiteboard-estimation";
import { whiteboardPrivateClientsTable } from "./db-schema/whiteboard-private-clients";
import { HttpError } from "@/modules/platform/http-error";
import { requirePage } from "@/modules/workspaces/permissions";
import { requireUnlocked } from "@/modules/page-locks/page-locks";
import { signalBoard } from "./whiteboard-presence";
import { boardChanged, whiteboardItems, whiteboardSnapshotItems, whiteboardSummary } from "./whiteboard";
import { PRIVATE_LIMITS, privateItemCount, updateClients } from "./whiteboard-private-mode";
import {
  deckSchema,
  deckValue,
  estimationSchema,
  estimationView,
  type EstimateVote,
  type Estimation,
  type EstimationView,
} from "./whiteboard-estimation";
import { registeredCommandRunner } from "@/modules/platform/command-runner";
import type { Field, Identity, Page } from "@/modules/shared/types";
import { onBus } from "@/modules/platform/cluster/bus";

const uuid = z.string().uuid();
const coordinate = z.number().finite().min(-1e7).max(1e7);
const viewRect = z.object({
  x: coordinate,
  y: coordinate,
  w: z.number().finite().min(1).max(1e6),
  h: z.number().finite().min(1).max(1e6),
});
export type BoardRect = z.infer<typeof viewRect>;
const itemId = z.string().min(1).max(100);
export const facilitationAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("private.start"), frame: itemId.nullable().optional() }),
  z.object({
    action: z.literal("private.sync"),
    session: uuid,
    // The tab's private writer (a Yjs client id).
    client: z.number().int().min(1).max(0xffffffff),
    update: z.string().max(Math.ceil((PRIVATE_LIMITS.update * 4) / 3) + 4).optional(),
    // The revision of the person's private changes the tab already has.
    known: z.number().int().min(-1).optional(),
  }),
  z.object({ action: z.literal("private.reveal"), session: uuid }),
  z.object({ action: z.literal("estimate.start"), items: z.array(itemId).min(1).max(100), deck: deckSchema }),
  // null takes the own card back.
  z.object({ action: z.literal("estimate.vote"), round: uuid, value: deckValue.nullable() }),
  z.object({ action: z.literal("estimate.reveal"), round: uuid }),
  z.object({ action: z.literal("estimate.next"), round: uuid, index: z.number().int().min(0).max(99).optional() }),
  z.object({ action: z.literal("estimate.revote"), round: uuid }),
  z.object({ action: z.literal("estimate.end") }),
  z.object({
    action: z.literal("estimate.result"),
    item: itemId,
    value: deckValue,
    // A record card: the property the value goes into.
    record: z.object({ pageId: uuid, rowId: uuid, fieldId: z.string().min(1).max(100) }).optional(),
  }),
  z.object({ action: z.literal("gather"), view: viewRect, frame: itemId.optional() }),
]);
export type FacilitationAction = z.infer<typeof facilitationAction>;

export type Gather = { type: "gather"; id: string; by: string; name: string; view: BoardRect; frame?: string; at: number };
export type PrivateView = {
  id: string;
  frame: string | null;
  by: string;
  name: string;
  since: number;
  // Items: own, everybody else's together (never who or what), people with any.
  mine: number;
  others: number;
  people: number;
  // The private writers of this person (all their tabs).
  clients: number[];
};
export type FacilitationState = {
  private: PrivateView | null;
  // The last reveal (a minute long), for those who missed the moment.
  revealed: { id: string; at: number; count: number } | null;
  estimation: EstimationView | null;
  gather: Gather | null;
  now: number;
};

const GATHER_MS = 60_000;
const hub: typeof globalThis & { flowplanGathers?: Map<string, Gather>; flowplanGatherBus?: boolean } = globalThis;
const gathers = (hub.flowplanGathers ??= new Map());
// Cluster mode: a gather started on another instance arrives as its board
// signal (modules/whiteboards/whiteboard-presence.ts); late joiners here see it too.
if (!hub.flowplanGatherBus) {
  hub.flowplanGatherBus = true;
  const gather = z.custom<Gather>((value) => z.util.isObject(value) && value.type === "gather");
  onBus("board", (message) => {
    if (!z.util.isObject(message) || message.k !== "signal" || !isCellText(message.pageId)) return;
    const parsed = gather.safeParse(message.payload);
    if (parsed.success) gathers.set(message.pageId, parsed.data);
  });
}

type Session = { id: string; page_id: string; frame_id: string | null; started_by: string | null; started_name: string; started_at: number; revealed_at: number | null; revealed_count: number | null };
const activeSession = async (pageId: string): Promise<Session | undefined> =>
  (
    await orm
      .select()
      .from(whiteboardPrivateTable)
      .where(and(eq(whiteboardPrivateTable.page_id, pageId), isNull(whiteboardPrivateTable.revealed_at)))
      .orderBy(desc(whiteboardPrivateTable.started_at))
      .limit(1)
  )[0];
// Locks (PostgreSQL): a private sync takes the session, then the person's
// private part, then (after the reveal) the board; a reveal takes the
// session, then the board and its page, then the parts it clears; the normal sync
// (whiteboard.ts) only the board. A reveal locks the session for update, a
// private sync for share: syncs run side by side, a reveal waits for them
// and they for the reveal, so a sync and a reveal never wait on each other's
// part and board locks. A snapshot restore can lock the page before the
// board, the reverse of a reveal that updates the page: PostgreSQL then
// aborts one of the two (deadlock), that request fails.
const sessionOf = async (sessionId: string, pageId: string, lock?: "update" | "share"): Promise<Session | undefined> => {
  const query = orm
    .select()
    .from(whiteboardPrivateTable)
    .where(and(eq(whiteboardPrivateTable.id, sessionId), eq(whiteboardPrivateTable.page_id, pageId)))
    .limit(1)
    .$dynamic();
  return (await (lock ? query.for(lock) : query))[0];
};
// The private writers (Yjs client ids) of a person in a session.
const clientsOf = async (sessionId: string, userId: string) =>
  (
    await orm
      .select({ client: whiteboardPrivateClientsTable.client })
      .from(whiteboardPrivateClientsTable)
      .where(and(eq(whiteboardPrivateClientsTable.session_id, sessionId), eq(whiteboardPrivateClientsTable.user_id, userId)))
  ).map((r) => Number(r.client));
async function board(user: Identity, pageId: string, write: boolean) {
  const page = await requirePage(user, pageId, write);
  if (page.kind !== "whiteboard") throw new HttpError(400, "Kein Whiteboard.");
  await requireUnlocked(user, page);
  return page;
}
const unlocked = (page: Page) => {
  if (page.locked) throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
};
const announce = (pageId: string) => signalBoard(pageId, { type: "facilitation" });

// ---- the state one person sees ----
export async function facilitationState(user: Identity, pageId: string): Promise<FacilitationState> {
  const page = await board(user, pageId, false);
  const now = Date.now();
  const session = await activeSession(page.id);
  let view: PrivateView | null = null;
  if (session) {
    const parts = await orm
      .select({ user_id: whiteboardPrivatePartsTable.user_id, items: whiteboardPrivatePartsTable.items })
      .from(whiteboardPrivatePartsTable)
      .where(eq(whiteboardPrivatePartsTable.session_id, session.id));
    view = {
      id: session.id,
      frame: session.frame_id,
      by: session.started_by || "",
      name: session.started_name,
      since: session.started_at,
      mine: parts.find((p) => p.user_id === user.id)?.items || 0,
      others: parts.filter((p) => p.user_id !== user.id).reduce((n, p) => n + p.items, 0),
      people: parts.filter((p) => p.items > 0).length,
      clients: await clientsOf(session.id, user.id),
    };
  }
  const [last] = await orm
    .select()
    .from(whiteboardPrivateTable)
    .where(and(eq(whiteboardPrivateTable.page_id, page.id), gt(whiteboardPrivateTable.revealed_at, now - 60_000)))
    .orderBy(desc(whiteboardPrivateTable.revealed_at))
    .limit(1);
  const gather = gathers.get(page.id);
  return {
    private: view,
    revealed: last ? { id: last.id, at: last.revealed_at!, count: last.revealed_count || 0 } : null,
    estimation: await estimationFor(page.id, user.id),
    gather: gather && now - gather.at < GATHER_MS ? gather : null,
    now,
  };
}
async function estimation(pageId: string): Promise<Estimation | null> {
  const [row] = await orm
    .select({ data: whiteboardEstimationTable.data })
    .from(whiteboardEstimationTable)
    .where(eq(whiteboardEstimationTable.page_id, pageId))
    .limit(1);
  if (!row) return null;
  const parsed = estimationSchema.safeParse(JSON.parse(row.data));
  return parsed.success ? parsed.data : null;
}
const votesOf = async (pageId: string, round: string): Promise<EstimateVote[]> =>
  await orm
    .select({ userId: whiteboardEstimateVotesTable.user_id, name: whiteboardEstimateVotesTable.name, value: whiteboardEstimateVotesTable.value })
    .from(whiteboardEstimateVotesTable)
    .where(and(eq(whiteboardEstimateVotesTable.page_id, pageId), eq(whiteboardEstimateVotesTable.round, round)))
    .orderBy(asc(whiteboardEstimateVotesTable.at));
async function estimationFor(pageId: string, viewer: string) {
  const session = await estimation(pageId);
  return session ? estimationView(session, await votesOf(pageId, session.round), viewer) : null;
}
async function saveEstimation(pageId: string, session: Estimation) {
  await orm
    .insert(whiteboardEstimationTable)
    .values({ page_id: pageId, data: JSON.stringify(estimationSchema.parse(session)), updated_at: Date.now() })
    .onConflictDoUpdate({
      target: whiteboardEstimationTable.page_id,
      set: { data: sql`excluded.data`, updated_at: sql`excluded.updated_at` },
    });
}

// ---- the shared board ----
// `forUpdate`: locked until the commit (PostgreSQL), for a merge – the lock
// the normal sync takes, so a merge here and a save there take turns.
const sharedState = async (pageId: string, forUpdate = false) => {
  const query = orm.select({ state: whiteboardsTable.state }).from(whiteboardsTable).where(eq(whiteboardsTable.page_id, pageId)).limit(1).$dynamic();
  return (await (forUpdate ? query.for("update") : query))[0]?.state;
};
// Merges changes into the board like the normal sync does (a snapshot of the
// state before at most every five minutes, the search summary).
async function applyToBoard(page: Page, user: Identity, updates: Uint8Array[]) {
  const state = await sharedState(page.id, true);
  if (!state) throw new HttpError(404, "Seite nicht gefunden.");
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, state);
    const before = Y.encodeStateVector(doc);
    for (const update of updates) Y.applyUpdate(doc, update);
    if (Y.encodeStateAsUpdate(doc, before).length <= 2) return;
    const items = whiteboardItems(doc);
    if (items.length > 5000) throw new HttpError(413, "Zu viele Elemente auf dem Whiteboard.");
    const [recent] = await orm
      .select({ id: snapshotsTable.id })
      .from(snapshotsTable)
      .where(and(eq(snapshotsTable.page_id, page.id), gt(snapshotsTable.created_at, nowText(Date.now() - 300_000))))
      .limit(1);
    if (!recent)
      await orm.insert(snapshotsTable).values({
        id: id(),
        page_id: page.id,
        state,
        html: whiteboardSummary(await whiteboardSnapshotItems(page)),
        title: page.title,
        created_by: user.id,
      });
    await orm.update(whiteboardsTable).set({ state: Y.encodeStateAsUpdate(doc), updated_at: nowText() }).where(eq(whiteboardsTable.page_id, page.id));
    boardChanged(page.id);
    await orm.update(documentsTable).set({ html: whiteboardSummary(items), updated_at: nowText() }).where(eq(documentsTable.page_id, page.id));
    await orm.update(pagesTable).set({ updated_at: nowText() }).where(eq(pagesTable.id, page.id));
  } finally {
    doc.destroy();
  }
}
async function boardItem(page: Page, key: string) {
  return (await whiteboardSnapshotItems(page)).find((item) => item.id === key);
}
const decode = (text: string) => {
  const bytes = Buffer.from(text, "base64");
  if (bytes.length > PRIVATE_LIMITS.update) throw new HttpError(413, "Anfrage zu groß.");
  try {
    return { bytes, clients: updateClients(bytes) };
  } catch {
    throw new HttpError(400, "Ungültige Eingabe.");
  }
};

// ---- actions ----
export async function facilitate(user: Identity, pageId: string, raw: Parameters<typeof facilitationAction.parse>[0]) {
  const body = facilitationAction.parse(raw);
  const page = await board(user, pageId, true);
  switch (body.action) {
    case "private.start": {
      const started = await transaction(async () => {
        if (await activeSession(page.id)) throw new HttpError(409, "Der private Modus läuft bereits.");
        if (body.frame && (await boardItem(page, body.frame))?.type !== "frame") throw new HttpError(400, "Rahmen nicht gefunden.");
        // Sessions revealed long ago are of no use any more.
        await orm
          .delete(whiteboardPrivateTable)
          .where(and(eq(whiteboardPrivateTable.page_id, page.id), lt(whiteboardPrivateTable.revealed_at, Date.now() - 7 * 86400_000)));
        const sid = id();
        await orm.insert(whiteboardPrivateTable).values({
          id: sid,
          page_id: page.id,
          frame_id: body.frame || null,
          started_by: user.id,
          started_name: user.name,
          started_at: Date.now(),
        });
        return sid;
      }, user);
      announce(page.id);
      return { id: started };
    }
    case "private.sync":
      return await privateSync(user, page, body);
    case "private.reveal": {
      const count = await transaction(async () => {
        const session = await sessionOf(body.session, page.id, "update");
        if (!session) throw new HttpError(404, "Der private Modus ist beendet.");
        if (session.revealed_at) return session.revealed_count || 0;
        unlocked(page);
        const parts = await orm
          .select({ state: whiteboardPrivatePartsTable.state, items: whiteboardPrivatePartsTable.items })
          .from(whiteboardPrivatePartsTable)
          .where(eq(whiteboardPrivatePartsTable.session_id, session.id));
        await applyToBoard(page, user, parts.flatMap((p) => (p.state ? [p.state] : [])));
        const total = parts.reduce((n, p) => n + p.items, 0);
        await orm.update(whiteboardPrivateTable).set({ revealed_at: Date.now(), revealed_count: total }).where(eq(whiteboardPrivateTable.id, session.id));
        await orm.update(whiteboardPrivatePartsTable).set({ state: null }).where(eq(whiteboardPrivatePartsTable.session_id, session.id));
        return total;
      }, user);
      announce(page.id);
      return { count };
    }
    case "estimate.start": {
      const items = await whiteboardSnapshotItems(page);
      const keys = [...new Set(body.items)].filter((key) => {
        const item = items.find((i) => i.id === key);
        return item && (item.type === "sticky" || (item.type === "card" && !!item.rowId));
      });
      if (!keys.length) throw new HttpError(400, "Wähle Zettel oder Datensatzkarten zum Schätzen aus.");
      await transaction(async () => {
        const previous = await estimation(page.id);
        if (previous) await orm.delete(whiteboardEstimateVotesTable).where(eq(whiteboardEstimateVotesTable.page_id, page.id));
        await saveEstimation(page.id, {
          id: id(),
          deck: body.deck,
          items: keys,
          index: 0,
          round: id(),
          revealed: false,
          by: user.id,
          name: user.name,
          startedAt: Date.now(),
          results: {},
        });
      }, user);
      announce(page.id);
      return await estimationFor(page.id, user.id);
    }
    case "estimate.vote":
    case "estimate.reveal":
    case "estimate.next":
    case "estimate.revote": {
      await transaction(async () => {
        const session = await estimation(page.id);
        if (!session || session.round !== body.round) throw new HttpError(409, "Diese Schätzrunde ist schon vorbei.");
        if (body.action === "estimate.vote") {
          if (session.revealed) throw new HttpError(409, "Die Karten sind schon aufgedeckt.");
          if (body.value === null)
            await orm
              .delete(whiteboardEstimateVotesTable)
              .where(
                and(
                  eq(whiteboardEstimateVotesTable.page_id, page.id),
                  eq(whiteboardEstimateVotesTable.round, session.round),
                  eq(whiteboardEstimateVotesTable.user_id, user.id),
                ),
              );
          else {
            if (!session.deck.values.includes(body.value)) throw new HttpError(400, "Diesen Wert gibt es im Kartensatz nicht.");
            await orm
              .insert(whiteboardEstimateVotesTable)
              .values({ page_id: page.id, round: session.round, user_id: user.id, name: user.name, value: body.value, at: Date.now() })
              .onConflictDoUpdate({
                target: [whiteboardEstimateVotesTable.page_id, whiteboardEstimateVotesTable.round, whiteboardEstimateVotesTable.user_id],
                set: { value: sql`excluded.value`, name: sql`excluded.name` },
              });
          }
          return;
        }
        if (body.action === "estimate.reveal") {
          await saveEstimation(page.id, { ...session, revealed: true });
          return;
        }
        // Next item (or a chosen one), or the same item once more.
        const index =
          body.action === "estimate.revote"
            ? session.index
            : Math.min(session.items.length - 1, body.index ?? session.index + 1);
        await orm
          .delete(whiteboardEstimateVotesTable)
          .where(and(eq(whiteboardEstimateVotesTable.page_id, page.id), eq(whiteboardEstimateVotesTable.round, session.round)));
        await saveEstimation(page.id, { ...session, index, round: id(), revealed: false });
      }, user);
      announce(page.id);
      return await estimationFor(page.id, user.id);
    }
    case "estimate.end":
      await transaction(async () => {
        await orm.delete(whiteboardEstimationTable).where(eq(whiteboardEstimationTable.page_id, page.id));
        await orm.delete(whiteboardEstimateVotesTable).where(eq(whiteboardEstimateVotesTable.page_id, page.id));
      }, user);
      announce(page.id);
      return { ok: true };
    case "estimate.result": {
      const session = await estimation(page.id);
      if (!session || !session.items.includes(body.item)) throw new HttpError(409, "Diese Schätzrunde ist schon vorbei.");
      if (!session.deck.values.includes(body.value)) throw new HttpError(400, "Diesen Wert gibt es im Kartensatz nicht.");
      if (body.record) {
        const card = await boardItem(page, body.item);
        if (card?.type !== "card" || card.pageId !== body.record.pageId || card.rowId !== body.record.rowId)
          throw new HttpError(400, "Diese Karte zeigt einen anderen Datensatz.");
        await writeEstimate(user, body.record, body.value);
      }
      await transaction(async () => {
        const now = await estimation(page.id);
        if (now) await saveEstimation(page.id, { ...now, results: { ...now.results, [body.item]: body.value } });
      }, user);
      announce(page.id);
      return await estimationFor(page.id, user.id);
    }
    case "gather": {
      if (body.frame) {
        const frame = await boardItem(page, body.frame);
        if (frame?.type !== "frame") throw new HttpError(400, "Rahmen nicht gefunden.");
      }
      const gather: Gather = {
        type: "gather",
        id: id(),
        by: user.id,
        name: user.name,
        view: body.view,
        ...(!!body.frame && { frame: body.frame }),
        at: Date.now(),
      };
      gathers.set(page.id, gather);
      signalBoard(page.id, gather, user.id);
      return gather;
    }
  }
}

// One tab's private changes: registers its writer, keeps the changes with
// the person's others and answers with all of them (other tabs, a reload).
async function privateSync(user: Identity, page: Page, body: Extract<FacilitationAction, { action: "private.sync" }>) {
  let changed = false;
  const result = await transaction(async () => {
    const session = await sessionOf(body.session, page.id, "share");
    if (!session) throw new HttpError(404, "Der private Modus ist beendet.");
    const [registered] = await orm
      .select({ session_id: whiteboardPrivateClientsTable.session_id, user_id: whiteboardPrivateClientsTable.user_id })
      .from(whiteboardPrivateClientsTable)
      .where(and(eq(whiteboardPrivateClientsTable.page_id, page.id), eq(whiteboardPrivateClientsTable.client, body.client)))
      .limit(1);
    if (registered && (registered.session_id !== session.id || registered.user_id !== user.id))
      throw new HttpError(409, "Diese Kennung ist schon vergeben.");
    if (!registered) {
      if (session.revealed_at) throw new HttpError(409, "Der private Modus ist beendet.");
      const state = await sharedState(page.id);
      if (state && Y.decodeStateVector(Y.encodeStateVectorFromUpdate(state)).has(body.client))
        throw new HttpError(409, "Diese Kennung ist schon vergeben.");
      const [registeredByPerson] = await orm
        .select({ n: count() })
        .from(whiteboardPrivateClientsTable)
        .where(and(eq(whiteboardPrivateClientsTable.session_id, session.id), eq(whiteboardPrivateClientsTable.user_id, user.id)));
      if ((registeredByPerson?.n || 0) >= 200) throw new HttpError(429, "Zu viele Anfragen. Bitte gleich erneut versuchen.");
      await orm.insert(whiteboardPrivateClientsTable).values({ page_id: page.id, client: body.client, session_id: session.id, user_id: user.id });
    }
    const clients = await clientsOf(session.id, user.id);
    if (body.update) {
      const { bytes, clients: writers } = decode(body.update);
      if ([...writers].some((c) => !clients.includes(c))) throw new HttpError(403, "Nur eigene private Änderungen.");
      if (session.revealed_at) {
        // Late changes (a tab that was offline): they are public by now.
        unlocked(page);
        await applyToBoard(page, user, [bytes]);
        changed = true;
      } else {
        // The person's other tabs merge into the same part: it exists and is
        // locked before it is read, so they take turns.
        await orm
          .insert(whiteboardPrivatePartsTable)
          .values({ session_id: session.id, user_id: user.id, state: null, items: 0, rev: 0 })
          .onConflictDoNothing();
        const [part] = await orm
          .select({ state: whiteboardPrivatePartsTable.state, items: whiteboardPrivatePartsTable.items })
          .from(whiteboardPrivatePartsTable)
          .where(and(eq(whiteboardPrivatePartsTable.session_id, session.id), eq(whiteboardPrivatePartsTable.user_id, user.id)))
          .limit(1)
          .for("update");
        // Gone while this sync waited for the lock (an account merge moved
        // it, an account deletion removed it): the change was not kept.
        if (!part) throw new HttpError(409, "Deine privaten Inhalte wurden verschoben. Lade die Seite neu.");
        const merged = part.state ? Y.mergeUpdates([part.state, bytes]) : bytes;
        if (merged.length > PRIVATE_LIMITS.bytes) throw new HttpError(413, "Zu viele private Inhalte.");
        const items = privateItemCount(merged);
        if (items > PRIVATE_LIMITS.items) throw new HttpError(413, "Zu viele private Inhalte.");
        await orm
          .update(whiteboardPrivatePartsTable)
          .set({ state: merged, items, rev: sql`${whiteboardPrivatePartsTable.rev} + 1` })
          .where(and(eq(whiteboardPrivatePartsTable.session_id, session.id), eq(whiteboardPrivatePartsTable.user_id, user.id)));
        changed = items !== (part.items || 0);
      }
    }
    const [part] = await orm
      .select({ state: whiteboardPrivatePartsTable.state, rev: whiteboardPrivatePartsTable.rev })
      .from(whiteboardPrivatePartsTable)
      .where(and(eq(whiteboardPrivatePartsTable.session_id, session.id), eq(whiteboardPrivatePartsTable.user_id, user.id)))
      .limit(1);
    const rev = part?.rev || 0;
    return {
      clients,
      rev,
      revealed: !!session.revealed_at,
      ...(!!part?.state && rev !== body.known && { state: Buffer.from(part.state).toString("base64") }),
    };
  }, user);
  if (changed) announce(page.id);
  return result;
}

// "Ergebnis übernehmen" on a record card: into a number, select or text
// property, with every check of a normal change of the record.
async function writeEstimate(user: Identity, ref: { pageId: string; rowId: string; fieldId: string }, value: string) {
  const [database] = await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, ref.pageId)).limit(1);
  const fields: Field[] = JSON.parse(database?.fields || "[]");
  const field = fields.find((f) => f.id === ref.fieldId);
  if (!field || !["number", "select", "text"].includes(field.type)) throw new HttpError(400, "Eigenschaft kann nicht bearbeitet werden.");
  let cell: unknown = value;
  if (field.type === "number") {
    const n = Number(value.replace(",", "."));
    if (!Number.isFinite(n)) throw new HttpError(400, "Dieser Wert ist keine Zahl.");
    cell = n;
  } else if (field.type === "select" && !field.options?.includes(value))
    throw new HttpError(400, "Diesen Wert gibt es in der Auswahl nicht.");
  const [row] = await orm
    .select({ version: rowsTable.version })
    .from(rowsTable)
    .where(and(eq(rowsTable.id, ref.rowId), eq(rowsTable.page_id, ref.pageId)))
    .limit(1);
  if (!row) throw new HttpError(404, "Datensatz fehlt.");
  await registeredCommandRunner()(user, { action: "row.update", pageId: ref.pageId, rowId: ref.rowId, version: row.version!, cells: { [field.id]: cell } });
}
