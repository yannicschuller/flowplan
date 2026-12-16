import { z } from "zod";
import { storedObject } from "@/modules/shared/stored-object";
import { and, count, desc, eq, gt, isNotNull, lt, not, sql } from "drizzle-orm";
import { id } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { rowDocumentsTable } from "@/modules/platform/db-schema/row-documents";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { sessionsTable } from "@/modules/platform/db-schema/sessions";
import { usersTable } from "@/modules/platform/db-schema/users";
import { editorPresenceTable } from "./db-schema/editor-presence";
import { HttpError } from "@/modules/platform/http-error";
import { requirePage, pageRole } from "@/modules/workspaces/permissions";
import {
  cursorRequestSchema,
  CURSOR_LEASE_MS,
  HEARTBEAT_WITH_PEERS_MS,
  type CursorPeer,
  type CursorRequest,
} from "@/modules/document-model/cursor-protocol";
import type { Identity } from "@/modules/shared/types";
import { publishCursor, publishPresence } from "@/modules/document-model/document-live";
import { documentKey } from "@/modules/shared/live-key";
import { presencePrefix, setTextPresence, textPeers } from "@/modules/document-model/text-presence";
import { filterAsync } from "@/modules/shared/each-async";
import { foreignKeyViolation } from "@/modules/platform/db-driver";

const ep = editorPresenceTable;
const presenceOf = (sessionToken: string, clientId: string) => and(eq(ep.session_token, sessionToken), eq(ep.client_id, clientId));

// Tombstones outlive a lease so a delayed request cannot resurrect a departed tab.
const RETENTION_MS = 300_000;

// The editor's live channel closed (the tab went, modules/screens/ui/editor.tsx:
// its client id is the cursors' one): its cursor goes too. The departure
// the tab sends itself on pagehide (a keepalive request) does not always
// arrive – Chromium loses it now and then while a service worker controls
// the page – and the others then saw the cursor until its lease ran out.
// The sequence stays: a request of the same tab, should it still be there
// (a live channel that only reconnects), shows the cursor again. Returns
// the document's key and the cursor's id when a cursor went, for the
// others to hear about it.
export async function editorLeft(sessionToken: string, clientId: string) {
  const [row] = await orm
    .select({ id: ep.id, page_id: ep.page_id, row_id: ep.row_id, generation: ep.generation, cursor: ep.cursor })
    .from(ep)
    .where(presenceOf(sessionToken, clientId))
    .limit(1);
  if (!row) return null;
  const textGone = setTextPresence(presencePrefix(row.page_id, row.row_id), { id: clientId, text: null });
  if (row.cursor === null && !textGone) return null;
  if (row.cursor !== null)
    await orm.update(ep).set({ cursor: null }).where(presenceOf(sessionToken, clientId));
  return { key: documentKey(row.page_id, row.row_id, row.generation), id: row.id };
}
export async function editorPresence(
  user: Identity,
  sessionToken: string,
  input: z.JSONType | undefined,
  now = Date.now(),
) {
  const data = cursorRequestSchema.parse(input);
  const [session] = await orm
    .select({ user_id: sessionsTable.user_id })
    .from(sessionsTable)
    .innerJoin(usersTable, eq(usersTable.id, sessionsTable.user_id))
    .where(and(eq(sessionsTable.token, sessionToken), gt(sessionsTable.expires, now), eq(usersTable.disabled, 0)))
    .limit(1);
  if (session?.user_id !== user.id)
    throw new HttpError(401, "Bitte melde dich an.");
  const page = await requirePage(user, data.pageId);
  const document = data.rowId
    ? (
        await orm
          .select({ generation: rowDocumentsTable.generation })
          .from(rowDocumentsTable)
          .innerJoin(rowsTable, eq(rowsTable.id, rowDocumentsTable.row_id))
          .where(and(eq(rowsTable.id, data.rowId), eq(rowsTable.page_id, page.id)))
          .limit(1)
      )[0]
    : page.kind === "document"
      ? (await orm.select({ generation: documentsTable.generation }).from(documentsTable).where(eq(documentsTable.page_id, page.id)).limit(1))[0]
      : undefined;
  if (!document) throw new HttpError(404, "Dokument nicht gefunden.");
  if (document.generation !== data.generation)
    throw new HttpError(409, "Neue Dokumentversion verfügbar.");
  await orm.delete(ep).where(lt(ep.seen, now - RETENTION_MS));
  const [previous] = await orm
    .select({ id: ep.id, page_id: ep.page_id, row_id: ep.row_id, generation: ep.generation, seen: ep.seen, cursor: ep.cursor, sequence: ep.sequence })
    .from(ep)
    .where(presenceOf(sessionToken, data.clientId))
    .limit(1);
  if (
    previous &&
    (previous.page_id !== page.id ||
      previous.row_id !== (data.rowId || null) ||
      previous.generation !== data.generation)
  )
    throw new HttpError(
      409,
      "Diese Cursorinstanz gehört zu einem anderen Dokument.",
    );
  if (
    !previous &&
    Number(
      (await orm.select({ n: count() }).from(ep).where(eq(ep.session_token, sessionToken)))[0]?.n,
    ) >= 128
  )
    throw new HttpError(429, "Zu viele aktive Dokumentinstanzen.");
  const presenceId = previous?.id ?? id();
  try {
    await orm
      .insert(ep)
      .values({
        id: presenceId,
        session_token: sessionToken,
        client_id: data.clientId,
        page_id: page.id,
        row_id: data.rowId || null,
        generation: data.generation,
        sequence: data.sequence,
        cursor: data.cursor ? JSON.stringify(data.cursor) : null,
        seen: now,
      })
      .onConflictDoUpdate({
        target: [ep.session_token, ep.client_id],
        set: { sequence: sql`excluded.sequence`, cursor: sql`excluded.cursor`, seen: sql`excluded.seen` },
        setWhere: sql`excluded.sequence > ${ep.sequence}`,
      });
  } catch (error) {
    // The session, the page or the record went after the checks above (the
    // record deleted while its editor closes, the person signed out or
    // deleted, the page purged): nothing to note – the editor hears why and
    // stops (modules/editor-kit/collaboration-cursors.ts), instead of a 500.
    if (!foreignKeyViolation(error)) throw error;
    const signedIn = (await orm.select({ x: sql`1` }).from(sessionsTable).where(eq(sessionsTable.token, sessionToken)).limit(1)).length > 0;
    throw signedIn ? new HttpError(404, "Dokument nicht gefunden.") : new HttpError(401, "Bitte melde dich an.");
  }
  const peers = (await orm
    .select({ id: ep.id, user_id: sessionsTable.user_id, name: usersTable.name, cursor: ep.cursor, seen: ep.seen })
    .from(ep)
    .innerJoin(sessionsTable, eq(sessionsTable.token, ep.session_token))
    .innerJoin(usersTable, eq(usersTable.id, sessionsTable.user_id))
    .where(
      and(
        eq(ep.page_id, page.id),
        sql`${ep.row_id} is not distinct from ${data.rowId || null}`,
        eq(ep.generation, data.generation),
        isNotNull(ep.cursor),
        gt(ep.seen, now - CURSOR_LEASE_MS),
        gt(sessionsTable.expires, now),
        eq(usersTable.disabled, 0),
        not(and(eq(ep.session_token, sessionToken), eq(ep.client_id, data.clientId))!),
      ),
    )
    .orderBy(desc(ep.seen))
    .limit(200)) as { id: string; user_id: string; name: string; cursor: string; seen: number }[];
  // Guests on share links see members by text address, members see guests.
  const prefix = presencePrefix(page.id, data.rowId);
  const textChanged =
    data.sequence > (previous?.sequence ?? -1) &&
    setTextPresence(
      prefix,
      data.cursor && data.text
        ? { id: data.clientId, userId: user.id, name: user.name.slice(0, 100), text: data.text, source: "member" }
        : { id: data.clientId, text: null },
    );
  const guests = textPeers(prefix, data.clientId, "guest");
  const accepted = data.sequence > (previous?.sequence ?? -1);
  // A heartbeat at the same place shortly after the last update: the
  // others already draw this cursor and their own requests (every few
  // seconds while they see someone) renew its lease from the table, so
  // nothing goes out on the live channel. After a longer pause (alone, a
  // newcomer arrives) it goes out again (#383: cursor events doubled the
  // traffic on every editor's live channel).
  const unchanged =
    !!previous &&
    !!data.cursor &&
    previous.cursor === JSON.stringify(data.cursor) &&
    now - previous.seen < CURSOR_LEASE_MS - HEARTBEAT_WITH_PEERS_MS;
  return {
    // What the others' editors draw of this cursor (modules/document-model/document-live.ts
    // publishCursor()): every accepted update that moved it or renews it
    // after a pause; null when the cursor went (or was not there).
    peer: !accepted || unchanged
      ? undefined
      : data.cursor
        ? ({ id: presenceId, userId: user.id, name: user.name.slice(0, 100), cursor: data.cursor, expiresInMs: CURSOR_LEASE_MS } satisfies CursorPeer)
        : previous?.cursor
          ? { id: presenceId, cursor: null }
          : undefined,
    // The text address changed: the guests of share links ask again.
    textChanged,
    key: documentKey(page.id, data.rowId, data.generation),
    clientId: data.clientId,
    peers: [
      ...guests,
      ...(await filterAsync(peers, async (p) => await pageRole({ ...user, id: p.user_id }, page)))
      .map((p): CursorPeer => ({
        id: p.id,
        userId: p.user_id,
        name: p.name.slice(0, 100),
        cursor: JSON.parse(p.cursor),
        expiresInMs: Math.max(0, p.seen + CURSOR_LEASE_MS - now),
      })),
    ],
  };
}

// The cursor reaches the others' editors with the signal: they draw it
// without asking (modules/editor-kit/collaboration-cursors.ts). Guests of share links
// hear of a change and ask for their projection.
export function publishEditorPresence(presence: Awaited<ReturnType<typeof editorPresence>>) {
  if (presence.peer) publishCursor(presence.key, presence.peer, presence.clientId, presence.textChanged);
  else if (presence.textChanged) publishPresence(presence.key, presence.clientId);
}

// #418: the editor's cursor carried in its save (`presence` of
// document.sync / row.document.sync, modules/editor-kit/cursor-ride.ts) instead of a
// request of its own. Taken off the command and checked like a presence
// request before the save runs: an invalid one refuses the request.
export function carriedPresence(body: z.JSONType | undefined): CursorRequest | null {
  const stored = storedObject.safeParse(body).data;
  if (!stored || !("presence" in stored)) return null;
  const b: { presence?: unknown; action?: unknown; rowId?: unknown; pageId?: unknown; generation?: unknown } = stored;
  const input = b.presence;
  delete b.presence;
  if (b.action !== "document.sync" && b.action !== "row.document.sync")
    throw new HttpError(400, "Ungültige Cursoranfrage.");
  if (JSON.stringify(input ?? null).length > 4096) throw new HttpError(413, "Cursoranfrage zu groß.");
  const data = cursorRequestSchema.parse(input);
  // Only the cursor of the document saved.
  const rowId = b.action === "row.document.sync" ? (z.string().safeParse(b.rowId).data ?? null) : null;
  if (data.pageId !== b.pageId || (data.rowId || null) !== rowId || data.generation !== b.generation)
    throw new HttpError(400, "Ungültige Cursoranfrage.");
  return data;
}
// After the save, the same as /api/presence (session, rights, sequence,
// lease, signals): the answer's `peers`. Undefined when it was refused –
// the editor then sends its cursor alone and hears why.
export async function presenceAfterSync(user: Identity, sessionToken: string, data: CursorRequest) {
  try {
    const presence = await editorPresence(user, sessionToken, data);
    publishEditorPresence(presence);
    return presence.peers;
  } catch {
    return undefined;
  }
}
