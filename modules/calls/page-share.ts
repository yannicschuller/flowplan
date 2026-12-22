// "Seite freigeben" in a call (calls package): whoever may share a page
// (edits it) picks one – any kind: document, database, whiteboard … – and
// a right: Lesen, Kommentieren or Bearbeiten. Everyone in the call gets
// that right on the page while they are in the call and while the share
// runs; the page opens beside the call for everyone ("Folge mir" on the
// call screen). One page per call at a time: a new share replaces the old.
//
//   Accounts  the right is a call-scoped grant checked in the permission
//             checks themselves (modules/workspaces/permissions.ts pageRole →
//             callShareRole): the share's row joined with the person's
//             presence in the call (call_members, not gone stale) – so it
//             ends when they leave, when the share stops and when the call
//             ends (the row goes with it). "Lesen" gives no comments
//             (modules/api/api.ts comment.create).
//   Guests    of the call (#953, #974) have no account: the share makes a
//             call-scoped share link (share_links.call_id, never shown in
//             the share dialog) with the same right, protected by a secret
//             nobody knows. A guest in the call gets the link's unlock
//             (modules/publishing/share-access.ts, the cookie of a password-protected
//             link) from the guest API while they are in the call; when a
//             guest leaves, the secret is renewed (`rev`), so their unlock
//             ends with them, and the others fetch a new one. Stopping the
//             share or the call's end deletes the link. Without
//             "Veröffentlichen & öffentliche Links" (or when the sharer may
//             not share publicly) there is no link: guests do not get the
//             page.
//   Never     a page in an end-to-end encrypted space (the server cannot
//             show it to guests and must not decide on plaintext), behind
//             a journal PIN or protected (#950), a workflow page.
//
// Start and stop go into the audit log ("calls.pageShare").
export type { PageShareView } from "@/modules/document-model/call-view";
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { and, desc, eq, isNotNull, isNull, ne, notInArray, or, sql } from "drizzle-orm";
import { audit, id as newId } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { callPageSharesTable } from "@/modules/platform/db-schema/call-page-shares";
import { callsTable } from "@/modules/platform/db-schema/calls";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { shareLinkPagesTable } from "@/modules/platform/db-schema/share-link-pages";
import { shareLinksTable } from "@/modules/platform/db-schema/share-links";
import type { Identity, Page } from "@/modules/shared/types";
import { canModerate, announce, participant } from "./store";
import { endPageShare, guestKey, secret, shareOf } from "./page-share-state";
export { endPageShare, guestsChanged, pageShareView } from "./page-share-state";

import { PAGE_SHARE_ROLES, type PageShareRole } from "./feature-rules";

export { PAGE_SHARE_ROLES, type PageShareRole };
export const PAGE_SHARE_TEXTS = {
  mayNot: "Freigeben kann, wer diese Seite bearbeiten darf.",
  speak: "Seiten freigeben kann, wer in diesem Anruf sprechen darf.",
  otherWorkspace: "Diese Seite gehört zu einem anderen Arbeitsbereich.",
  encrypted: "Seiten aus verschlüsselten Bereichen lassen sich im Anruf nicht freigeben.",
  locked: "Ein Journal mit PIN oder eine geschützte Seite lässt sich nicht freigeben.",
  workflow: "Workflow-Seiten lassen sich nicht freigeben.",
  none: "Gerade ist keine Seite freigegeben.",
  stop: "Beenden kann, wer die Seite freigegeben hat oder den Anruf moderiert.",
  readOnly: "In diesem Anruf darfst du diese Seite nur lesen.",
} as const;
// How long a guest's unlock lasts; their screen renews it while in the call.
export const GUEST_UNLOCK_SECONDS = 15 * 60;
// The call-scoped link ends at the latest after this (a call that never ended cleanly).
const LINK_MAX_MS = 24 * 3_600_000;

export const pageShareInput = z.object({ page: z.uuid(), role: z.enum(PAGE_SHARE_ROLES) });
export async function startPageShare(user: Identity, callId: string, clientId: string, body: Parameters<typeof pageShareInput.parse>[0], now = Date.now()) {
  const b = pageShareInput.parse(body);
  const { row, member, right } = await participant(user, callId, clientId);
  if (right !== "speak" || !member.speaker) throw new HttpError(403, PAGE_SHARE_TEXTS.speak);
  const { requirePageSharer } = await import("@/modules/workspaces/permissions");
  const { requireUnlocked, inPinJournal } = await import("@/modules/page-locks/page-locks");
  const { isEncryptedPage } = await import("@/modules/auth/e2ee-server");
  let page: Page;
  try {
    // Shared in a call only by someone with an editing right of their own
    // (not one another call gives, modules/workspaces/permissions.ts assertSharingRight).
    page = await requirePageSharer(user, b.page);
  } catch (e) {
    if (e instanceof HttpError && e.status === 403) throw new HttpError(403, PAGE_SHARE_TEXTS.mayNot);
    throw e;
  }
  if (page.workspace_id !== row.workspace_id) throw new HttpError(400, PAGE_SHARE_TEXTS.otherWorkspace);
  if (page.kind === "workflow") throw new HttpError(409, PAGE_SHARE_TEXTS.workflow);
  if (await isEncryptedPage(page)) throw new HttpError(409, PAGE_SHARE_TEXTS.encrypted);
  await requireUnlocked(user, page);
  if (await inPinJournal(page)) throw new HttpError(423, PAGE_SHARE_TEXTS.locked);
  // "Kommentieren" only while comments are on.
  if (b.role === "commenter") {
    const { requireModuleIn } = await import("@/modules/feature-modules/workspace-modules");
    await requireModuleIn("comments", page.workspace_id);
  }
  // A share running before ends first (its link with it).
  await endPageShare(callId, user.id, "replaced");
  await orm.delete(shareLinksTable).where(and(isNotNull(shareLinksTable.call_id), notInArray(shareLinksTable.call_id, orm.select({ id: callsTable.id }).from(callsTable))));
  await orm.delete(callPageSharesTable).where(notInArray(callPageSharesTable.call_id, orm.select({ id: callsTable.id }).from(callsTable)));
  const token = await guestLink(user, page, b.role, callId, now);
  await orm
    .insert(callPageSharesTable)
    .values({ call_id: callId, page_id: page.id, role: b.role, by_id: user.id, started_at: now, token, rev: 0, guests: await guestKey(callId) });
  await audit(user.id, "calls.pageShare", page.id, `start ${b.role} ${callId}`);
  await announce(row);
  return { ok: true, guests: !!token };
}
// The guests' link – only where links may go out and this person may make one.
async function guestLink(user: Identity, page: Page, role: PageShareRole, callId: string, now: number) {
  try {
    const { assertMayPublish } = await import("@/modules/publishing/public-sharing");
    await assertMayPublish(user, page.workspace_id, now);
  } catch (e) {
    if (e instanceof HttpError) return null;
    throw e;
  }
  const token = newId();
  await orm.insert(shareLinksTable).values({
    token,
    root_id: page.id,
    name: "Anruf",
    role,
    include_children: 0,
    created_by: user.id,
    password_hash: secret(),
    expires_at: now + LINK_MAX_MS,
    call_id: callId,
  });
  await orm.insert(shareLinkPagesTable).values({ token, page_id: page.id });
  return token;
}

// Stopped by who shared it or a moderator.
export async function stopPageShare(user: Identity, callId: string, clientId: string) {
  const { row, member, right } = await participant(user, callId, clientId);
  const s = await shareOf(callId);
  if (!s) throw new HttpError(409, PAGE_SHARE_TEXTS.none);
  if (s.by_id !== user.id && !canModerate(member.moderator, right)) throw new HttpError(403, PAGE_SHARE_TEXTS.stop);
  await endPageShare(callId, user.id, "stop");
  await announce(row);
  return { ok: true };
}
// A guest in the call (checked by modules/calls/guest-call.ts): the unlock
// of the call's share link – the cookie a password would give.
export async function guestShareUnlock(callId: string, now = Date.now()) {
  const s = await shareOf(callId);
  if (!s?.token) throw new HttpError(409, PAGE_SHARE_TEXTS.none);
  const [link] = await orm
    .select({ password_hash: shareLinksTable.password_hash, expires_at: shareLinksTable.expires_at })
    .from(shareLinksTable)
    .where(and(eq(shareLinksTable.token, s.token), eq(shareLinksTable.call_id, callId)))
    .limit(1);
  if (!link?.password_hash) throw new HttpError(409, PAGE_SHARE_TEXTS.none);
  const { unlockValue, unlockCookies } = await import("@/modules/publishing/share-access");
  const seconds = Math.max(60, Math.min(GUEST_UNLOCK_SECONDS, link.expires_at ? Math.floor((link.expires_at - now) / 1000) : GUEST_UNLOCK_SECONDS));
  return { token: s.token, rev: Number(s.rev) || 0, cookies: unlockCookies(s.token, unlockValue(s.token, link.password_hash, now + seconds * 1000), seconds) };
}

// The pages this person could share in the call: those they edit in the
// call's workspace, matching `q` (by title), the page open beside the call
// (`current`) first. Not encrypted, protected or workflow pages. At most 20.
export async function shareCandidates(user: Identity, callId: string, clientId: string, q: string | undefined, current: string | undefined) {
  const { row } = await participant(user, callId, clientId);
  const text = z.string().trim().max(100).catch("").parse(q ?? "");
  const here = z.uuid().safeParse(current);
  const { workspaceRoles } = await import("@/modules/workspaces/permissions");
  const { encryptedPageIds } = await import("@/modules/workspaces/e2ee-encrypted");
  const { pinJournalPageIds } = await import("@/modules/page-locks/page-locks");
  const roles = await workspaceRoles(user, row.workspace_id);
  const hidden = new Set([...(await encryptedPageIds(row.workspace_id)), ...(await pinJournalPageIds(row.workspace_id))]);
  const like = `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const pages = await orm
    .select({ id: pagesTable.id, title: pagesTable.title, kind: pagesTable.kind, icon: pagesTable.icon })
    .from(pagesTable)
    .where(
      and(
        eq(pagesTable.workspace_id, row.workspace_id),
        isNull(pagesTable.deleted_at),
        ne(pagesTable.kind, "workflow"),
        isNull(pagesTable.template_draft),
        or(eq(pagesTable.id, here.success ? here.data : ""), sql`${pagesTable.title} like ${like} escape '\\'`),
      ),
    )
    .orderBy(sql`case when ${pagesTable.id} = ${here.success ? here.data : ""} then 0 else 1 end`, desc(pagesTable.updated_at))
    .limit(200);
  return pages
    .filter((p) => !hidden.has(p.id) && ["owner", "editor"].includes(roles.roles.get(p.id) ?? ""))
    .slice(0, 20)
    .map((p) => ({ id: p.id, title: p.title || "", kind: p.kind ?? "document", icon: p.icon, current: here.success && p.id === here.data }));
}
