// Sharing a laptop's screen to a room's display (#1477, docs/specs/
// displays.md §8): the display shows a short code, the laptop opens
// /share-screen/<code> in its browser – no account – and shares.
//
// A short code is guessable, so little hangs on it and little is allowed:
// - It exists only while the display is awake and its administration allows
//   sharing (off unless switched on, per display), for 15 minutes at most,
//   and opens one laptop: used, it is gone and the display shows a new one.
// - Ten tries in ten minutes per address, 300 for the instance, and a
//   display lets ten laptops in within ten minutes.
// - Behind it is a ticket (256 bits, only its hash is stored) that the
//   laptop's page holds in memory. It has three minutes to start.
// - The laptop may send a screen and nothing else, into one room; it
//   receives nothing. The display may only watch. A room of the media
//   server is made for every share and not used again.
// - One laptop at a time. The display names who shares and stops it.
//
// While the room is in a call, the screen goes into the call instead, as a
// device of the room (modules/displays/call-rooms.ts); when the room joins or
// leaves one meanwhile, the laptop's page moves along with its next sign of
// life.
import { CODE, newCode } from "./pairing";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { all, id as newId, one, run } from "@/modules/platform/db";
import { appUrl } from "@/modules/platform/app-url";
import { allow } from "@/modules/platform/action-limits";
import { clientAddress } from "@/modules/platform/client-address";
import { registerCallExtras } from "@/modules/calls/extras";
import { SCREENS_FULL, screensFull } from "@/modules/shared/limits";
import { bestEffort, livekitToken, roomName, TOKEN_TTL_SECONDS } from "@/modules/calls/livekit";
import { mediaServerConfig, mediaServerConfigured } from "@/modules/instance/media-config";
import { announceCall, callViewOf, STALE_MS } from "@/modules/calls/store";
import { ct } from "@/modules/platform/content-locale";
import { limitKey, securityEvent } from "@/modules/auth/security-events";
import { readOnlyState } from "@/modules/instance/instance-read-only";
import { roomCall, takesScreen, tellRoom } from "./call-rooms";
import { powerAt } from "./schedule";
import { DisplayError, displayRow, displaysOff, displaysOn, ONLINE_MS, scheduleOf, tooMany, type DisplayRow } from "./store";

export const SHARE_CODE_MS = 15 * 60_000;
const START_MS = 3 * 60_000;
const TEN_MINUTES = 10 * 60_000;
// The display's token to watch: it outlives a long presentation, and the
// room it opens ends with the share.
const WATCH_TTL_SECONDS = 4 * 3600;
const hashTicket = (ticket: string) => createHash("sha256").update(ticket).digest("hex");

type ShareRow = { id: string; display_id: string; name: string; call_id: string | null; created_at: number; started_at: number | null; seen_at: number };
const shareRoom = (share: Pick<ShareRow, "id">) => `share.${share.id}`;
const laptopIdentity = (share: Pick<ShareRow, "id">) => `laptop:${share.id}`;

export const shareAllowed = (display: DisplayRow) => !!Number(display.screen_share) && display.kind === "room" && !!display.room_id && mediaServerConfigured();
// Somebody can see who shares: the display is there, and – to begin – not
// black by its schedule (a share that runs goes on over it).
const there = (display: DisplayRow, now: number) => !!display.token_hash && now - Number(display.last_seen_at ?? 0) < ONLINE_MS;
const awake = (display: DisplayRow, now: number) => there(display, now) && powerAt(scheduleOf(display), display.zone, now).on;
const activeShare = async (displayId: string, now: number) =>
  await one<ShareRow>("SELECT * FROM display_shares WHERE display_id=? AND started_at IS NOT NULL AND seen_at>=? ORDER BY started_at DESC LIMIT 1", displayId, now - STALE_MS);

/* ---------- The display ---------- */

async function currentCode(display: DisplayRow, now: number) {
  const have = await one<{ code: string; expires_at: number }>("SELECT code,expires_at FROM display_share_codes WHERE display_id=?", display.id);
  if (have && Number(have.expires_at) > now) return { code: have.code, expiresAt: Number(have.expires_at) };
  await run("DELETE FROM display_share_codes WHERE expires_at<=?", now);
  const expiresAt = now + SHARE_CODE_MS;
  for (let i = 0; i < 20; i++) {
    const code = newCode();
    // Taken by another display: another one. Two reads of the same display
    // at once: the first one's counts.
    await run("INSERT INTO display_share_codes(display_id,code,expires_at) VALUES(?,?,?) ON CONFLICT DO NOTHING", display.id, code, expiresAt);
    const stored = await one<{ code: string; expires_at: number }>("SELECT code,expires_at FROM display_share_codes WHERE display_id=?", display.id);
    if (stored) return { code: stored.code, expiresAt: Number(stored.expires_at) };
  }
  return null;
}
export type ShareState = { code: string; url: string; expiresAt: number; active: { id: string; name: string; media: { url: string; token: string; expiresAt: number } } | null };
type ShareTag = Omit<ShareState, "active"> & { active: { id: string; name: string } | null };
// `tag`: what of it is a change for the display (the token is new on every read).
export async function shareState(display: DisplayRow, now: number): Promise<{ share: ShareState | null; tag: ShareTag | null }> {
  if (!shareAllowed(display) || (await readOnlyState()).readOnly) return { share: null, tag: null };
  const active = await activeShare(display.id, now);
  if (!active && !awake({ ...display, last_seen_at: now }, now)) return { share: null, tag: null };
  const code = await currentCode(display, now);
  if (!code) return { share: null, tag: null };
  const config = mediaServerConfig();
  const share: ShareState = { ...code, url: `${new URL(appUrl()).origin}/share-screen/${code.code}`, active: null };
  // In a call the screen arrives as a track of the call.
  if (active && !active.call_id && config)
    share.active = {
      id: active.id,
      name: laptopName(active),
      media: {
        url: config.url,
        token: await livekitToken({ room: shareRoom(active), speaker: false, identity: `display:${display.id}`, name: display.name, ttl: WATCH_TTL_SECONDS }, config),
        expiresAt: now + WATCH_TTL_SECONDS * 1000,
      },
    };
  return { share, tag: { ...share, active: share.active && { name: share.active.name, id: active!.id } } };
}
const laptopName = (share: Pick<ShareRow, "name">) => ct(`Laptop von ${share.name}`, `Laptop of ${share.name}`);

// Ends a share: the media server drops the laptop, the display goes on.
async function endShare(share: ShareRow) {
  if (!(await run("DELETE FROM display_shares WHERE id=?", share.id)).changes) return;
  const display = await displayRow(share.display_id);
  if (share.started_at !== null) {
    if (share.call_id) {
      if (display?.room_id) await bestEffort("remove", (api) => api.remove(roomName(share.call_id!), `${display.room_id}:${share.id}`));
      await announceCall(share.call_id);
    } else await bestEffort("remove", (api) => api.remove(shareRoom(share), laptopIdentity(share)));
  }
  if (display?.room_id) await tellRoom(display.room_id);
}
// From the remote, or because the display may not (any more).
export async function endShares(displayId: string) {
  for (const share of await all<ShareRow>("SELECT * FROM display_shares WHERE display_id=?", displayId)) await endShare(share);
  await run("DELETE FROM display_share_codes WHERE display_id=?", displayId);
}

/* ---------- The laptop's page ---------- */

const gone = () => new DisplayError(410, "ended", ct("Das Teilen ist beendet.", "Sharing has ended."));
const wrong = () => new DisplayError(404, "wrong_code", ct("Diesen Code gibt es nicht (mehr). Sieh auf dem Display nach dem aktuellen.", "This code doesn't exist (any more). Look at the display for the current one."));

const codeInput = z.object({ code: z.string().max(40) });
export async function openShare(headers: Headers, input: Parameters<typeof codeInput.parse>[0], now = Date.now()) {
  if (!(await displaysOn())) throw displaysOff();
  const { code } = codeInput.parse(input);
  const address = clientAddress(headers);
  // Every try counts, right or wrong. No limit for the whole instance, which
  // strangers could use up for everybody: the code is too long to guess.
  if (address && !allow(`share-code:${await limitKey("share-code", address)}`, 10, TEN_MINUTES, now)) {
    securityEvent("display.share_refused", { headers, detail: "too many codes" });
    throw tooMany(TEN_MINUTES / 1000);
  }
  const typed = code.replace(/[\s-]/g, "").toUpperCase();
  const found = CODE.test(typed) ? await one<{ display_id: string }>("SELECT display_id FROM display_share_codes WHERE code=? AND expires_at>?", typed, now) : undefined;
  const display = found && (await displayRow(found.display_id));
  if (!display || !shareAllowed(display) || !awake(display, now)) throw wrong();
  if (!allow(`share-open:${display.id}`, 10, TEN_MINUTES, now)) throw tooMany(TEN_MINUTES / 1000);
  // Used up: two laptops with the same code, one gets in.
  if (!(await run("DELETE FROM display_share_codes WHERE display_id=? AND code=?", display.id, typed)).changes) throw wrong();
  const ticket = randomBytes(32).toString("base64url");
  await run("INSERT INTO display_shares(id,display_id,ticket_hash,created_at,seen_at) VALUES(?,?,?,?,?)", newId(), display.id, hashTicket(ticket), now, now);
  await tellRoom(display.room_id!);
  return { ticket, display: display.name, expiresAt: now + START_MS };
}

const ticketInput = z.object({ ticket: z.string().min(1).max(100) });
async function shareOf(input: Parameters<typeof ticketInput.parse>[0], now: number) {
  const { ticket } = ticketInput.parse(input);
  const share = await one<ShareRow>("SELECT * FROM display_shares WHERE ticket_hash=?", hashTicket(ticket));
  const alive = share && (share.started_at === null ? now - Number(share.created_at) < START_MS : now - Number(share.seen_at) < STALE_MS);
  const display = alive ? await displayRow(share.display_id) : undefined;
  if (!share || !display) throw gone();
  if (!(await displaysOn()) || !shareAllowed(display) || !(share.started_at === null ? awake : there)(display, now)) {
    await endShare(share);
    throw gone();
  }
  return { share, display };
}
// Where the screen goes now: the call the room is in through this display,
// or the share's own room.
async function place(display: DisplayRow, now: number) {
  const call = await roomCall(display.room_id!, now);
  return call && call.display_id === display.id && (await takesScreen(call)) ? call : null;
}
async function laptopMedia(share: ShareRow, display: DisplayRow, call: Awaited<ReturnType<typeof place>>, now: number) {
  const config = mediaServerConfig()!;
  const room = call ? roomName(call.call_id) : shareRoom(share);
  const token = await livekitToken(
    {
      room,
      speaker: true,
      role: "screen",
      identity: call ? `${call.room_id}:${share.id}` : laptopIdentity(share),
      name: call ? `${call.name} · ${share.name}` : share.name,
      ...(call && { metadata: JSON.stringify({ person: call.room_id, device: share.id, room: true }) }),
    },
    config,
  );
  return { room, media: { url: config.url, token, expiresAt: now + TOKEN_TTL_SECONDS * 1000 } };
}
async function checkScreens(callId: string) {
  const people = (await callViewOf(callId))?.people ?? [];
  const sharing = people.reduce((n, p) => n + (p.media.screen ? 1 : 0) + (p.devices ?? []).filter((d) => d.media.screen).length, 0);
  if (screensFull(sharing)) throw new DisplayError(409, "full", SCREENS_FULL);
}
const nameInput = z.object({ name: z.string().transform((v) => v.replace(/[\p{C}\s]+/gu, " ").trim().slice(0, 60)).pipe(z.string().min(1)) });
export async function startShare(input: Parameters<typeof nameInput.parse>[0], now = Date.now()) {
  const { name } = nameInput.parse(input);
  const { share, display } = await shareOf(input, now);
  const other = await activeShare(display.id, now);
  if (other && other.id !== share.id) throw new DisplayError(409, "busy", ct("Auf diesem Display wird schon geteilt. Beende es dort zuerst.", "Somebody is already sharing to this display. Stop it there first."));
  const call = await place(display, now);
  if (call && share.started_at === null) await checkScreens(call.call_id);
  await run("UPDATE display_shares SET name=?,call_id=?,started_at=COALESCE(started_at,?),seen_at=? WHERE id=?", name, call?.call_id ?? null, now, now, share.id);
  const started = { ...share, name, call_id: call?.call_id ?? null };
  if (call) await announceCall(call.call_id);
  await tellRoom(display.room_id!);
  return { display: display.name, ...(await laptopMedia(started, display, call, now)) };
}
// Every five seconds. `room`: where the page sends now; `media` comes along
// when that is no longer the place (the room joined or left a call).
const roomInput = z.object({ room: z.string().max(100) });
export async function aliveShare(input: Parameters<typeof roomInput.parse>[0], now = Date.now()) {
  const { room } = roomInput.parse(input);
  const { share, display } = await shareOf(input, now);
  if (share.started_at === null) throw gone();
  const call = await place(display, now);
  await run("UPDATE display_shares SET seen_at=?,call_id=? WHERE id=?", now, call?.call_id ?? null, share.id);
  if ((share.call_id ?? null) !== (call?.call_id ?? null)) {
    for (const callId of [share.call_id, call?.call_id]) if (callId) await announceCall(callId);
    await tellRoom(display.room_id!);
  }
  const next = await laptopMedia(share, display, call, now);
  return next.room === room ? { ok: true, room } : { ok: true, ...next };
}
export async function stopShare(input: Parameters<typeof ticketInput.parse>[0]) {
  const { ticket } = ticketInput.parse(input);
  const share = await one<ShareRow>("SELECT * FROM display_shares WHERE ticket_hash=?", hashTicket(ticket));
  if (share) await endShare(share);
  return { ok: true };
}

// LiveKit says who came into a share's room (modules/calls/recording.ts): a token
// used after the share ended opens an empty room – out.
async function screenJoined(room: string, identity: string) {
  const share = await one<ShareRow>("SELECT * FROM display_shares WHERE id=? AND started_at IS NOT NULL", room.slice("share.".length));
  if (share && !share.call_id && (identity === laptopIdentity(share) || identity === `display:${share.display_id}`)) return { handled: true };
  await bestEffort("remove", (api) => api.remove(room, identity));
  return { handled: true, removed: true };
}
registerCallExtras("shares", { list: async () => [], connected: async (room, identity) => (room.startsWith("share.") ? await screenJoined(room, identity) : null) });
export { sweepDisplays } from "./store";
// Laptops gone without a word, unused tickets and old codes (the operations worker).
export async function sweepShares(now = Date.now()) {
  for (const share of await all<ShareRow>("SELECT * FROM display_shares WHERE seen_at<? OR (started_at IS NULL AND created_at<?)", now - STALE_MS, now - START_MS)) await endShare(share);
  await run("DELETE FROM display_share_codes WHERE expires_at<=?", now);
}
