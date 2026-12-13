// The shared page of a call: its view, its end and its guests. Moved out
// of modules/calls/page-share.ts so the call's view and change handling
// (modules/calls/call-features.ts) can read and end the share without
// importing the sharing machinery.
import { randomBytes } from "node:crypto";
import { and, eq, getTableColumns, isNull, sql } from "drizzle-orm";
import { audit } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { callPageSharesTable } from "@/modules/platform/db-schema/call-page-shares";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { shareLinksTable } from "@/modules/platform/db-schema/share-links";
import { usersTable } from "@/modules/platform/db-schema/users";
import type { PageShareRole, PageShareView } from "@/modules/document-model/call-view";

type ShareRow = { call_id: string; page_id: string; role: PageShareRole; by_id: string | null; started_at: number; token: string | null; rev: number; guests: string | null };

// The share of a call (one at most).
const shareColumns = { ...getTableColumns(callPageSharesTable), role: sql<PageShareRole>`${callPageSharesTable.role}` };
export const shareOf = async (callId: string): Promise<ShareRow | undefined> => (await orm.select(shareColumns).from(callPageSharesTable).where(eq(callPageSharesTable.call_id, callId)).limit(1))[0];

export async function pageShareView(callId: string): Promise<PageShareView | null> {
  const [s] = await orm
    .select({ ...shareColumns, title: pagesTable.title, kind: pagesTable.kind, by_name: usersTable.name })
    .from(callPageSharesTable)
    .innerJoin(pagesTable, eq(pagesTable.id, callPageSharesTable.page_id))
    .leftJoin(usersTable, eq(usersTable.id, callPageSharesTable.by_id))
    .where(and(eq(callPageSharesTable.call_id, callId), isNull(pagesTable.deleted_at)))
    .limit(1);
  if (!s) return null;
  return { pageId: s.page_id, title: s.title || "", kind: s.kind ?? "document", role: s.role, by: s.by_name?.slice(0, 200) ?? null, byId: s.by_id, at: Number(s.started_at), token: s.token, rev: Number(s.rev) || 0 };
}

export const secret = () => `call:${randomBytes(24).toString("base64url")}`;

// Ends the share of a call (stopped, replaced, the call ended): the row,
// the guests' link and their live views of it.
export async function endPageShare(callId: string, actor: string | null = null, why = "ended") {
  const s = await shareOf(callId);
  const links = await orm.select({ token: shareLinksTable.token }).from(shareLinksTable).where(eq(shareLinksTable.call_id, callId));
  if (s) await orm.delete(callPageSharesTable).where(eq(callPageSharesTable.call_id, callId));
  if (links.length) {
    await orm.delete(shareLinksTable).where(eq(shareLinksTable.call_id, callId));
    const { dropLiveProjections } = await import("@/modules/document-model/shared-live");
    await dropLiveProjections(links.map((l) => l.token));
  }
  if (s) await audit(actor ?? s.by_id ?? "", "calls.pageShare", s.page_id, `${why} ${callId}`);
}

// The guests in the call now, as the share remembers them.
export async function guestKey(callId: string) {
  const { extraParticipants } = await import("./extras");
  return (await extraParticipants(callId).catch(() => []))
    .map((g) => g.id)
    .sort()
    .join(",");
}
// After every change: a guest who left takes their unlock along – the
// link's secret is renewed, the others fetch a new unlock (rev).
export async function guestsChanged(callId: string) {
  const s = await shareOf(callId);
  if (!s?.token) return;
  const now = await guestKey(callId);
  if (now === (s.guests ?? "")) return;
  const here = new Set(now ? now.split(",") : []);
  const gone = (s.guests ? s.guests.split(",") : []).some((g) => !here.has(g));
  if (gone) {
    await orm
      .update(shareLinksTable)
      .set({ password_hash: secret() })
      .where(and(eq(shareLinksTable.token, s.token), eq(shareLinksTable.call_id, callId)));
    await orm
      .update(callPageSharesTable)
      .set({ guests: now, rev: sql`${callPageSharesTable.rev} + 1` })
      .where(eq(callPageSharesTable.call_id, callId));
  } else await orm.update(callPageSharesTable).set({ guests: now }).where(eq(callPageSharesTable.call_id, callId));
}
