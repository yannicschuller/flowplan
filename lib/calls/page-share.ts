// "Seite freigeben" in a call (calls package): whoever may share a page
// (edits it) picks one – any kind: document, database, whiteboard … – and
// a right: Lesen, Kommentieren or Bearbeiten. Everyone in the call gets
// that right on the page while they are in the call and while the share
// runs; the page opens beside the call for everyone ("Folge mir" on the
// call screen). One page per call at a time: a new share replaces the old.
//
//   Accounts  the right is a call-scoped grant checked in the permission
//             checks themselves (lib/permissions.ts pageRole →
//             callShareRole): the share's row joined with the person's
//             presence in the call (call_members, not gone stale) – so it
//             ends when they leave, when the share stops and when the call
//             ends (the row goes with it). "Lesen" gives no comments
//             (lib/api.ts comment.create).
//   Guests    of the call (#953, #974) have no account: the share makes a
//             call-scoped share link (share_links.call_id, never shown in
//             the share dialog) with the same right, protected by a secret
//             nobody knows. A guest in the call gets the link's unlock
//             (lib/share-access.ts, the cookie of a password-protected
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
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { HttpError } from "../auth";
import { all, audit, id as newId, one, run } from "../db";
import type { Identity, Page } from "../types";
import { announce, participant } from "./store";

import { PAGE_SHARE_ROLES, type PageShareRole } from "./feature-rules";

export { PAGE_SHARE_ROLES, type PageShareRole };
export type PageShareView = {
  pageId: string;
  title: string;
  kind: string;
  role: PageShareRole;
  by: string | null;
  byId: string | null;
  at: number;
  // The call-scoped share link of guests (null: guests do not get it).
  token: string | null;
  // Renewed when a guest left: the guests fetch their unlock again.
  rev: number;
};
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

type ShareRow = { call_id: string; page_id: string; role: PageShareRole; by_id: string | null; started_at: number; token: string | null; rev: number; guests: string | null };

export async function pageShareView(callId: string): Promise<PageShareView | null> {
  const s = await one<ShareRow & { title: string; kind: string; by_name: string | null }>(
    "SELECT s.*,p.title,p.kind,u.name by_name FROM call_page_shares s JOIN pages p ON p.id=s.page_id LEFT JOIN users u ON u.id=s.by_id WHERE s.call_id=? AND p.deleted_at IS NULL",
    callId,
  );
  if (!s) return null;
  return { pageId: s.page_id, title: s.title || "", kind: s.kind, role: s.role, by: s.by_name?.slice(0, 200) ?? null, byId: s.by_id, at: Number(s.started_at), token: s.token, rev: Number(s.rev) || 0 };
}

const secret = () => `call:${randomBytes(24).toString("base64url")}`;

export const pageShareInput = z.object({ page: z.uuid(), role: z.enum(PAGE_SHARE_ROLES) });
export async function startPageShare(user: Identity, callId: string, clientId: string, body: unknown, now = Date.now()) {
  const b = pageShareInput.parse(body);
  const { row, member, right } = await participant(user, callId, clientId);
  if (right !== "speak" || !member.speaker) throw new HttpError(403, PAGE_SHARE_TEXTS.speak);
  const { requirePageSharer } = await import("../permissions");
  const { requireUnlocked, inPinJournal } = await import("../journal-extras");
  const { isEncryptedPage } = await import("../e2ee-server");
  let page: Page;
  try {
    // Shared in a call only by someone with an editing right of their own
    // (not one another call gives, lib/permissions.ts assertSharingRight).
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
    const { requireModuleIn } = await import("../workspace-modules");
    await requireModuleIn("comments", page.workspace_id);
  }
  // A share running before ends first (its link with it).
  await endPageShare(callId, user.id, "replaced");
  await run("DELETE FROM share_links WHERE call_id IS NOT NULL AND call_id NOT IN (SELECT id FROM calls)");
  await run("DELETE FROM call_page_shares WHERE call_id NOT IN (SELECT id FROM calls)");
  const token = await guestLink(user, page, b.role, callId, now);
  await run("INSERT INTO call_page_shares(call_id,page_id,role,by_id,started_at,token,rev,guests) VALUES(?,?,?,?,?,?,0,?)", callId, page.id, b.role, user.id, now, token, await guestKey(callId));
  await audit(user.id, "calls.pageShare", page.id, `start ${b.role} ${callId}`);
  await announce(row);
  return { ok: true, guests: !!token };
}
// The guests' link – only where links may go out and this person may make one.
async function guestLink(user: Identity, page: Page, role: PageShareRole, callId: string, now: number) {
  try {
    const { assertMayPublish } = await import("../public-sharing");
    await assertMayPublish(user, page.workspace_id, now);
  } catch (e) {
    if (e instanceof HttpError) return null;
    throw e;
  }
  const token = newId();
  await run(
    "INSERT INTO share_links(token,root_id,name,role,include_children,created_by,password_hash,expires_at,call_id) VALUES(?,?,?,?,0,?,?,?,?)",
    token,
    page.id,
    "Anruf",
    role,
    user.id,
    secret(),
    now + LINK_MAX_MS,
    callId,
  );
  await run("INSERT INTO share_link_pages VALUES(?,?)", token, page.id);
  return token;
}

// Stopped by who shared it or a moderator.
export async function stopPageShare(user: Identity, callId: string, clientId: string) {
  const { row, member, right } = await participant(user, callId, clientId);
  const s = await one<ShareRow>("SELECT * FROM call_page_shares WHERE call_id=?", callId);
  if (!s) throw new HttpError(409, PAGE_SHARE_TEXTS.none);
  if (s.by_id !== user.id && !(member.moderator && right === "speak")) throw new HttpError(403, PAGE_SHARE_TEXTS.stop);
  await endPageShare(callId, user.id, "stop");
  await announce(row);
  return { ok: true };
}
// Ends the share of a call (stopped, replaced, the call ended): the row,
// the guests' link and their live views of it.
export async function endPageShare(callId: string, actor: string | null = null, why = "ended") {
  const s = await one<ShareRow>("SELECT * FROM call_page_shares WHERE call_id=?", callId);
  const links = await all<{ token: string }>("SELECT token FROM share_links WHERE call_id=?", callId);
  if (s) await run("DELETE FROM call_page_shares WHERE call_id=?", callId);
  if (links.length) {
    await run("DELETE FROM share_links WHERE call_id=?", callId);
    const { dropLiveProjections } = await import("../shared-live");
    await dropLiveProjections(links.map((l) => l.token));
  }
  if (s) await audit(actor ?? s.by_id ?? "", "calls.pageShare", s.page_id, `${why} ${callId}`);
}

// The guests in the call now, as the share remembers them.
async function guestKey(callId: string) {
  const { extraParticipants } = await import("./extras");
  return (await extraParticipants(callId).catch(() => []))
    .map((g) => g.id)
    .sort()
    .join(",");
}
// After every change: a guest who left takes their unlock along – the
// link's secret is renewed, the others fetch a new unlock (rev).
export async function guestsChanged(callId: string) {
  const s = await one<ShareRow>("SELECT * FROM call_page_shares WHERE call_id=?", callId);
  if (!s?.token) return;
  const now = await guestKey(callId);
  if (now === (s.guests ?? "")) return;
  const here = new Set(now ? now.split(",") : []);
  const gone = (s.guests ? s.guests.split(",") : []).some((g) => !here.has(g));
  if (gone) {
    await run("UPDATE share_links SET password_hash=? WHERE token=? AND call_id=?", secret(), s.token, callId);
    await run("UPDATE call_page_shares SET guests=?,rev=rev+1 WHERE call_id=?", now, callId);
  } else await run("UPDATE call_page_shares SET guests=? WHERE call_id=?", now, callId);
}

// A guest in the call (checked by lib/scheduling/guest-call.ts): the unlock
// of the call's share link – the cookie a password would give.
export async function guestShareUnlock(callId: string, now = Date.now()) {
  const s = await one<ShareRow>("SELECT * FROM call_page_shares WHERE call_id=?", callId);
  if (!s?.token) throw new HttpError(409, PAGE_SHARE_TEXTS.none);
  const link = await one<{ password_hash: string | null; expires_at: number | null }>("SELECT password_hash,expires_at FROM share_links WHERE token=? AND call_id=?", s.token, callId);
  if (!link?.password_hash) throw new HttpError(409, PAGE_SHARE_TEXTS.none);
  const { unlockValue, unlockCookies } = await import("../share-access");
  const seconds = Math.max(60, Math.min(GUEST_UNLOCK_SECONDS, link.expires_at ? Math.floor((link.expires_at - now) / 1000) : GUEST_UNLOCK_SECONDS));
  return { token: s.token, rev: Number(s.rev) || 0, cookies: unlockCookies(s.token, unlockValue(s.token, link.password_hash, now + seconds * 1000), seconds) };
}


// The pages this person could share in the call: those they edit in the
// call's workspace, matching `q` (by title), the page open beside the call
// (`current`) first. Not encrypted, protected or workflow pages. At most 20.
export async function shareCandidates(user: Identity, callId: string, clientId: string, q: unknown, current: unknown) {
  const { row } = await participant(user, callId, clientId);
  const text = z.string().trim().max(100).catch("").parse(q ?? "");
  const here = z.uuid().safeParse(current);
  const { workspaceRoles } = await import("../permissions");
  const { encryptedPageIds } = await import("../e2ee-server");
  const { pinJournalPageIds } = await import("../journal-extras");
  const roles = await workspaceRoles(user, row.workspace_id);
  const hidden = new Set([...(await encryptedPageIds(row.workspace_id)), ...(await pinJournalPageIds(row.workspace_id))]);
  const like = `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const pages = await all<{ id: string; title: string; kind: string; icon: string | null }>(
    `SELECT id,title,kind,icon FROM pages WHERE workspace_id=? AND deleted_at IS NULL AND kind<>'workflow' AND template_draft IS NULL AND (id=? OR title LIKE ? ESCAPE '\\') ORDER BY CASE WHEN id=? THEN 0 ELSE 1 END,updated_at DESC LIMIT 200`,
    row.workspace_id,
    here.success ? here.data : "",
    like,
    here.success ? here.data : "",
  );
  return pages
    .filter((p) => !hidden.has(p.id) && ["owner", "editor"].includes(roles.roles.get(p.id) ?? ""))
    .slice(0, 20)
    .map((p) => ({ id: p.id, title: p.title || "", kind: p.kind, icon: p.icon, current: here.success && p.id === here.data }));
}
