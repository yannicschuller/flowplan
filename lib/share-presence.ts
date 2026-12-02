// Guests on edit links: their cursor as text address (lib/text-anchors.ts)
// and the cursors of members and other guests on the same page or record.
import { z } from "zod";
import { one } from "./db";
import { HttpError } from "./auth";
import { publicPage } from "./publication";
import { textCursorSchema } from "./cursor-protocol";
import { presencePrefix, setTextPresence, textPeers } from "./text-presence";
import { publishPresenceFor } from "./document-live";
import { recordScope } from "./record-share";

// Only edit links have the live editor; the row must be shared too.
export async function shareAccess(token: string, pageId: string, rowId?: string | null) {
  // A shared record (lib/record-share.ts): only its own record.
  const record = await recordScope(token);
  if (record && record.page.id === pageId) {
    if (record.row.id !== rowId) throw new HttpError(404, "Datensatz nicht gefunden.");
    if (record.role !== "editor") throw new HttpError(403, "Dieser Link erlaubt keine Live-Bearbeitung.");
    if (record.row.access === "readonly") throw new HttpError(404, "Datensatz nicht gefunden.");
    return record.page;
  }
  const { page, role } = await publicPage(token, pageId);
  if (role !== "editor") throw new HttpError(403, "Dieser Link erlaubt keine Live-Bearbeitung.");
  if (rowId && !(await one("SELECT 1 FROM rows WHERE id=? AND page_id=? AND access NOT IN ('private','readonly')", rowId, page.id)))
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
export async function sharePresence(token: string, input: unknown) {
  const b = presenceSchema.parse(input);
  const page = await shareAccess(token, b.pageId, b.rowId);
  const prefix = presencePrefix(page.id, b.rowId);
  const id = `guest:${b.clientId}`;
  const link =
    (await one<{ name: string }>("SELECT name FROM share_links WHERE token=?", token)) ||
    (await one<{ name: string }>("SELECT name FROM record_shares WHERE token=?", token));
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
// lib/cursor-ride.ts) instead of a request of its own: taken off the save
// and checked before it runs (an invalid one refuses the request), applied
// after it like a presence request.
export function carriedGuestPresence(body: unknown) {
  if (!body || typeof body !== "object" || !("presence" in body)) return null;
  const b = body as Record<string, unknown>;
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
