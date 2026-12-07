// A guest link for a running call (#974): "Gastlink für diesen Anruf" on a
// page, a whiteboard, in a channel or a direct conversation. The meeting
// guest links' machinery (./guests.ts, ./guest-call.ts) with the call's own
// link as the guests' host: the signed link (scope "call", ./tokens.ts),
// the waiting room with its limits per address and per link, the guest's
// own key, and in the call only audio, video and screen – no chat, no
// pointer, nothing else of the workspace; a page only when a moderator
// picked one shared through a share link (shown through that link with its
// own rules). A recording asks guests for consent as for meeting guests.
//
// Who: the call's moderators (lib/calls/media-rules.ts isModerator – who
// started it, a page's owners and editors) while they are in it, with the
// workspace switches "calls" and "guestlinks" on. A meeting's call has its
// meeting's guest link instead.
//
// How long: until the call ends – call_guest_links goes with the call's
// row (ON DELETE CASCADE), its guests with it – or until a moderator
// revokes it; the guests in the call hear "revoked" then. The moderators'
// call screen asks for the waiting room every few seconds
// (components/calls/call-guests.tsx).
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { HttpError, appUrl } from "../auth";
import { audit, id as newId, one, run } from "../db";
import { moduleOffIn } from "../workspace-modules";
import type { Identity } from "../types";
import { callRow, contextOf } from "../calls/store";
import { contextAccess } from "../calls/rights";
import { signToken } from "./tokens";
import { GUEST_TEXTS, decideGuest, dropHostGuests, hostGuests, type CallGuestLinkRow, type GuestHost } from "./guests";

const DAY = 86_400_000;
// The token's own end; the link ends with the call long before.
const LINK_MS = 7 * DAY;
export const CALL_LINK_TEXTS = {
  moderators: "Einen Gastlink für diesen Anruf erstellt, wer ihn moderiert.",
  meeting: "Dieser Anruf gehört zu einem Meeting – nimm dessen Gastlink.",
  ended: "Dieser Anruf ist beendet.",
  notInCall: "Du bist nicht (mehr) in diesem Anruf.",
  demo: "In der Demo nicht verfügbar. Registriere dich, um das zu nutzen.",
};
const fail = (status: number, message: string): never => {
  throw new HttpError(status, message);
};

export const callGuestsOn = async (workspaceId: string) => !(await moduleOffIn("calls", workspaceId)) && !(await moduleOffIn("guestlinks", workspaceId));
const callHost = (link: CallGuestLinkRow): GuestHost => ({ kind: "call", id: link.id, link });

// A link that still counts: not revoked, its call still there (the row
// goes with the call), and the switches on.
export async function callLinkOf(linkId: string) {
  const link = await one<CallGuestLinkRow>("SELECT * FROM call_guest_links WHERE id=?", linkId);
  if (!link || !(await callGuestsOn(link.workspace_id))) return null;
  return link;
}
export function callLinkUrl(link: CallGuestLinkRow) {
  const token = signToken({ scope: "call", meeting: link.id, attendee: null, nonce: link.nonce, expires: Number(link.created_at) + LINK_MS });
  return `${appUrl().replace(/\/$/, "")}/meet/${token}`;
}

// The call, when this person moderates it now: in it, with the right to
// speak and the moderator's role.
async function requireModerator(user: Identity, callId: string) {
  const row = await callRow(callId);
  if (!row) return fail(404, CALL_LINK_TEXTS.ended);
  if (row.context_kind === "meeting") fail(409, CALL_LINK_TEXTS.meeting);
  const member = await one<{ moderator: number }>("SELECT moderator FROM call_members WHERE call_id=? AND user_id=?", callId, user.id);
  if (!member) fail(409, CALL_LINK_TEXTS.notInCall);
  const access = await contextAccess(user, contextOf(row));
  if (user.apiScope || access.right !== "speak" || !Number(member!.moderator)) fail(403, CALL_LINK_TEXTS.moderators);
  return { row, access };
}

export type CallGuestLinkView = {
  // Guest links are on in the workspace (else the call screen hides it).
  available: boolean;
  url: string | null;
  share: string | null;
  guests: { id: string; name: string; since: number; state: "waiting" | "admitted" | "refused" | "incall" }[];
};
async function linkView(available: boolean, link: CallGuestLinkRow | undefined, now: number): Promise<CallGuestLinkView> {
  if (!available || !link) return { available, url: null, share: null, guests: [] };
  return { available, url: callLinkUrl(link), share: link.share, guests: await hostGuests(callHost(link), now) };
}

// GET /api/calls/guest-link: the link and its waiting room, for moderators.
export async function callGuestLink(user: Identity, callId: string, now = Date.now()) {
  const { row } = await requireModerator(user, callId);
  const available = await callGuestsOn(row.workspace_id);
  return await linkView(available, await one<CallGuestLinkRow>("SELECT * FROM call_guest_links WHERE call_id=?", callId), now);
}

// on: a link (kept when there is one); off: revoked – every guest goes.
// `share`: the share link (its token) of a page guests may see, or null.
export const callGuestLinkInput = z.object({ mode: z.enum(["on", "off"]), share: z.uuid().nullable().optional() });
export async function setCallGuestLink(user: Identity, callId: string, input: unknown, now = Date.now()) {
  const b = callGuestLinkInput.parse(input);
  const { row, access } = await requireModerator(user, callId);
  if (b.mode === "on") {
    if (user.demo) fail(403, CALL_LINK_TEXTS.demo);
    if (!(await callGuestsOn(row.workspace_id))) fail(403, GUEST_TEXTS.off);
  }
  if (b.share) {
    const shared = await one<{ workspace_id: string }>("SELECT p.workspace_id FROM share_links l JOIN pages p ON p.id=l.root_id WHERE l.token=? AND p.deleted_at IS NULL", b.share);
    if (!shared || shared.workspace_id !== row.workspace_id) fail(400, GUEST_TEXTS.share);
  }
  const link = await one<CallGuestLinkRow>("SELECT * FROM call_guest_links WHERE call_id=?", callId);
  if (b.mode === "off") {
    if (link) {
      await dropHostGuests(callHost(link));
      await run("DELETE FROM call_guest_links WHERE id=?", link.id);
    }
  } else if (!link)
    await run(
      "INSERT INTO call_guest_links(id,call_id,workspace_id,nonce,title,share,created_by,created_at) VALUES(?,?,?,?,?,?,?,?)",
      newId(),
      callId,
      row.workspace_id,
      randomBytes(16).toString("base64url"),
      access.title.slice(0, 200),
      b.share ?? null,
      user.id,
      now,
    );
  else if (b.share !== undefined) await run("UPDATE call_guest_links SET share=? WHERE id=?", b.share, link.id);
  await audit(user.id, "calls.guestLink", callId, b.mode);
  return await callGuestLink(user, callId, now);
}

// A moderator lets a waiting guest in, or sends a guest away (out of the
// call as well).
export async function admitCallGuest(user: Identity, callId: string, guestId: unknown, allowed: boolean, now = Date.now()) {
  const id = z.uuid().parse(guestId);
  const { row } = await requireModerator(user, callId);
  const link = await one<CallGuestLinkRow>("SELECT * FROM call_guest_links WHERE call_id=?", callId);
  if (!link) return fail(404, GUEST_TEXTS.gone);
  if (allowed && !(await callGuestsOn(row.workspace_id))) fail(403, GUEST_TEXTS.off);
  const name = await decideGuest(callHost(link!), id, allowed);
  await audit(user.id, allowed ? "calls.guestAdmit" : "calls.guestRefuse", callId, name.slice(0, 60));
  return await callGuestLink(user, callId, now);
}
