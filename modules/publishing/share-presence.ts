// Guests on edit links: their cursor as text address (modules/editor-kit/text-anchors.ts)
// and the cursors of members and other guests on the same page or record.
import { z } from "zod";
import { and, eq, notInArray, sql } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { recordSharesTable } from "@/modules/platform/db-schema/record-shares";
import { shareLinksTable } from "@/modules/platform/db-schema/share-links";
import { HttpError } from "@/modules/platform/http-error";
import { publicPage } from "./publication";
import { textCursorSchema } from "@/modules/document-model/cursor-protocol";
import { presencePrefix, setTextPresence, textPeers } from "@/modules/document-model/text-presence";
import { publishPresenceFor } from "@/modules/document-model/document-live";
import { recordScope } from "./record-share";

// Only edit links have the live editor; the row must be shared too.
export async function shareAccess(token: string, pageId: string, rowId?: string | null) {
  // A shared record (modules/publishing/record-share.ts): only its own record.
  const record = await recordScope(token);
  if (record && record.page.id === pageId) {
    if (record.row.id !== rowId) throw new HttpError(404, "Datensatz nicht gefunden.");
    if (record.role !== "editor") throw new HttpError(403, "Dieser Link erlaubt keine Live-Bearbeitung.");
    if (record.row.access === "readonly") throw new HttpError(404, "Datensatz nicht gefunden.");
    return record.page;
  }
  const { page, role } = await publicPage(token, pageId);
  if (role !== "editor") throw new HttpError(403, "Dieser Link erlaubt keine Live-Bearbeitung.");
  if (
    rowId &&
    !(
      await orm
        .select({ one: sql`1` })
        .from(rowsTable)
        .where(and(eq(rowsTable.id, rowId), eq(rowsTable.page_id, page.id), notInArray(rowsTable.access, ["private", "readonly"])))
        .limit(1)
    ).length
  )
    throw new HttpError(404, "Datensatz nicht gefunden.");
  return page;
}

const presenceSchema = z.object({
  action: z.literal("presence"),
  pageId: z.uuid(),
  rowId: z.uuid().optional(),
  clientId: z.uuid(),
  text: textCursorSchema.nullable(),
});
export async function sharePresence(token: string, input: Parameters<typeof presenceSchema.parse>[0]) {
  const b = presenceSchema.parse(input);
  const page = await shareAccess(token, b.pageId, b.rowId);
  const prefix = presencePrefix(page.id, b.rowId);
  const id = `guest:${b.clientId}`;
  const link =
    (await orm.select({ name: shareLinksTable.name }).from(shareLinksTable).where(eq(shareLinksTable.token, token)).limit(1))[0] ||
    (await orm.select({ name: recordSharesTable.name }).from(recordSharesTable).where(eq(recordSharesTable.token, token)).limit(1))[0];
  const changed = setTextPresence(
    prefix,
    b.text
      ? { id, userId: id, name: link?.name ? `Gast · ${link.name}`.slice(0, 100) : "Gast", text: b.text, source: "guest" }
      : { id, text: null },
  );
  if (changed) publishPresenceFor(page.id, b.rowId, b.clientId);
  return { peers: textPeers(prefix, id) };
}

// #418: the guest's cursor carried in its live save (`presence` of "live",
// modules/editor-kit/cursor-ride.ts) instead of a request of its own: taken off the save
// and checked before it runs (an invalid one refuses the request), applied
// after it like a presence request.
type LiveRequest = { action?: unknown; presence?: unknown; pageId?: unknown; rowId?: unknown };
export function carriedGuestPresence(body: LiveRequest | z.JSONType | undefined) {
  if ((!z.util.isObject(body) && !Array.isArray(body)) || !("presence" in body)) return null;
  const b: LiveRequest = body;
  const input = b.presence;
  delete b.presence;
  if (b.action !== "live") throw new HttpError(400, "Ungültige Cursoranfrage.");
  const carried = z.object({ clientId: z.uuid(), text: textCursorSchema.nullable() }).strict().parse(input);
  return presenceSchema.parse({ action: "presence", pageId: b.pageId, rowId: b.rowId, ...carried });
}
// The answer's `peers`; undefined when refused (the cursor then goes alone).
export async function guestPresenceAfterSync(token: string, data: z.infer<typeof presenceSchema>) {
  try {
    return (await sharePresence(token, data)).peers;
  } catch {
    return undefined;
  }
}
