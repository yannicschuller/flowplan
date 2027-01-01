// Presenting a page on a display (#1479, docs/specs/displays.md §7).
//
// - Offered are the displays an administrator opened for presenting (a
//   switch per display, off by default) that are online and belong to the
//   page's workspace, to its members – not to guests, never to API tokens.
// - The display gets slides as render models, read with the presenter's own
//   rights as the background sees them (context.ts): encrypted spaces,
//   journals with a PIN and protected pages are refused, and every read asks
//   again. Speaker notes go to the presenter's remote only.
// - One presentation per display. It ends when the presenter stops, signs
//   out (the session it was started from), loses the page or the workspace,
//   or is not heard of for two minutes (present-store.ts). Somebody else
//   takes a display over only by naming the presentation they end – the one
//   they were asked about.
// - A person presents in one place: one of their own that runs already, on
//   this or another display and from any device, is asked about as well, and
//   ends at once when the new one starts (#2099).
// - A step to another slide is stored (the state is the truth after a
//   reconnect); pointer and zoom are events only.
import { z } from "zod";
import { audit, id as newId, lockFor, all, one, run, transaction } from "../db";
import { HttpError } from "../auth";
import { allow } from "../action-limits";
import { ct } from "../content-locale";
import { isGuest, memberRole, requirePage } from "../permissions";
import type { Identity } from "../types";
import { renderContext } from "./context";
import { signalDisplay } from "./events";
import { endPresentations, endReason, noteEnd, presentationById, presentationOn, presentationsOf, remoteChannel, type EndReason, type PresentationRow } from "./present-store";
import { Reader, renderMedia, slideDeck, within, type SlideDeck } from "./render";
import { DisplayError, ONLINE_MS, displayRow, displaysOn, ownPresenting, presentable, tooMany, type DisplayRow } from "./store";
import type { Block, MediaWidth } from "./types";

export type Present = { id: string; kind: "slides" | "board"; title: string; by: string; count: number; index: number };

// `reason`: how, where that is known (present-store.ts).
export class PresentEnded extends DisplayError {
  constructor(public reason?: EndReason) {
    super(410, "ended", ct("Diese Präsentation ist beendet.", "This presentation has ended."));
  }
}
const ended = (reason?: EndReason) => new PresentEnded(reason);
const noDisplay = () => new HttpError(404, ct("Auf diesem Bildschirm lässt sich gerade nicht präsentieren.", "You can't present on this display right now."));
const clamp = (index: number, count: number) => Math.max(0, Math.min(count - 1, index));

// The deck in the display's language, with the presenter's rights as they
// are now; null when they may not show the page (any more).
async function deckFor<T>(display: DisplayRow, row: Pick<PresentationRow, "user_id" | "page_id">, now: number, use: (deck: SlideDeck) => Promise<T>): Promise<T | null> {
  const ctx = await renderContext(display, row.user_id, now);
  if (!ctx) return null;
  try {
    return await within(ctx, async () => await use(await slideDeck(row.page_id, ctx)));
  } catch (error) {
    if (error instanceof HttpError) return null;
    throw error;
  }
}

/* ---------- The display's side ---------- */

export async function presentState(display: DisplayRow, now: number): Promise<Present | null> {
  const row = await presentationOn(display.id, now);
  if (!row) return null;
  return await deckFor(display, row, now, async (deck) => ({ id: row.id, kind: deck.kind, title: deck.title, by: row.by_name, count: deck.count, index: clamp(row.slide, deck.count) }));
}
// GET /api/display/present/{id}/slides/{index}
export async function presentSlide(display: DisplayRow, presentId: string, index: number, now = Date.now()) {
  const row = await presentationOn(display.id, now);
  if (!row || row.id !== presentId) throw ended();
  const slide = await deckFor(display, row, now, async (deck) => (index < deck.count ? { index, ...(await deck.slide(index)) } : undefined));
  if (slide === null) throw ended();
  if (!slide) throw new DisplayError(404, "not_found", "Nicht gefunden.");
  return slide;
}
// Whose pictures a display may load while somebody presents on it.
export async function presentHost(display: DisplayRow, now: number) {
  const row = await presentationOn(display.id, now);
  const ctx = row && (await renderContext(display, row.user_id, now));
  return row && ctx ? { host: row.page_id, ctx } : null;
}
// POST /api/display/present/{id}: the display's own remote.
export async function displayMove(display: DisplayRow, presentId: string, body: unknown, now = Date.now()) {
  const { index } = z.object({ index: slideIndex }).parse(body);
  const row = await presentationOn(display.id, now);
  if (!row || row.id !== presentId) throw ended();
  return { ok: true, index: await step(display, row, { index }, now) };
}

const slideIndex = z.number().int().min(0).max(100_000);
const place = z.number().min(0).max(1);
const moveInput = z
  .object({
    index: slideIndex,
    pointer: z.object({ x: place, y: place }).strict().optional(),
    zoom: z.object({ x: place, y: place, scale: z.number().min(1).max(8) }).strict().optional(),
  })
  .strict();
// Answers with the slide shown now. Only a step to another slide reads the
// page and writes; a pointer that moves does neither.
async function step(display: DisplayRow, row: PresentationRow, move: z.infer<typeof moveInput>, now: number): Promise<number> {
  let index = row.slide;
  if (move.index !== row.slide) {
    const count = await deckFor(display, row, now, async (deck) => deck.count);
    if (count === null) {
      await endPresentations(display.id, row.id);
      throw ended();
    }
    index = clamp(move.index, count);
    await run("UPDATE display_presentations SET slide=? WHERE id=?", index, row.id);
  }
  const moved = { id: row.id, index, ...(move.pointer ? { pointer: move.pointer } : {}), ...(move.zoom && move.zoom.scale > 1 ? { zoom: move.zoom } : {}) };
  signalDisplay(display.id, "present", moved);
  signalDisplay(remoteChannel(row.id), "present", moved);
  return index;
}

/* ---------- The presenter's side ---------- */

// Signed in in the browser or the app; `session`: the stored hash of the
// session (its end is the presentation's end).
export type Presenter = { user: Identity; session: string };
function requirePresenter({ user, session }: Presenter) {
  if (user.apiScope || user.demo || !session) throw new HttpError(403, ct("Präsentieren geht nur angemeldet im Browser oder in der App.", "Presenting works only signed in, in the browser or the app."));
}
const isMember = async (user: Identity, workspaceId: string) => !!(await memberRole(user, workspaceId)) && !(await isGuest(user, workspaceId));

export type PresentTarget = { id: string; name: string; room: string | null; running: { id: string; by: string; mine: boolean } | null };
export async function presentTargets(who: Presenter, pageId: string, now = Date.now()): Promise<{ displays: PresentTarget[] }> {
  requirePresenter(who);
  const page = await requirePage(who.user, z.uuid().parse(pageId));
  if (!(await displaysOn()) || !(await isMember(who.user, page.workspace_id))) return { displays: [] };
  const rows = await all<{ id: string; name: string; room: string | null }>(
    `SELECT d.id,d.name,r.name room FROM displays d LEFT JOIN rooms r ON r.id=d.room_id WHERE d.workspace_id=? AND ${presentable("?")} AND d.token_hash IS NOT NULL AND d.last_seen_at>? ORDER BY lower(d.name),d.id LIMIT 200`,
    page.workspace_id,
    await ownPresenting(),
    who.user.id,
    now - ONLINE_MS,
  );
  const displays: PresentTarget[] = [];
  for (const row of rows) {
    const running = await presentationOn(row.id, now);
    displays.push({ ...row, running: running && { id: running.id, by: running.by_name, mine: running.user_id === who.user.id } });
  }
  return { displays };
}

const startInput = z.object({
  displayId: z.uuid(),
  pageId: z.uuid(),
  index: slideIndex.default(0),
  // The presentation of somebody else that this one ends: confirmed by name.
  takeover: z.uuid().optional(),
  // The person's own presentations that this one ends, confirmed one by one;
  // [] when they know of none. Left out by a client that does not ask (apps
  // and tabs from before 0.18.0): then one on another display goes on until
  // its remote is silent for two minutes, as it did before.
  ends: z.array(z.uuid()).max(50).optional(),
});
export async function startPresenting(who: Presenter, input: unknown, now = Date.now()): Promise<{ id: string }> {
  requirePresenter(who);
  const b = startInput.parse(input);
  if (!allow(`present-start:${who.user.id}`, 30, 60_000, now)) throw tooMany(60);
  const display = await displayRow(b.displayId);
  if (!(await displaysOn()) || !display?.token_hash || !(await one(`SELECT 1 FROM displays d WHERE d.id=? AND ${presentable("?")}`, display.id, await ownPresenting(), who.user.id)) || !display.workspace_id || !(await isMember(who.user, display.workspace_id))) throw noDisplay();
  if (now - Number(display.last_seen_at ?? 0) >= ONLINE_MS) throw new HttpError(409, ct("Dieser Bildschirm ist gerade nicht erreichbar.", "This display can't be reached right now."));
  // As the person's rights are in this session, and then without it: what is
  // unlocked only here stays closed. Says why (encrypted, protected, …).
  await requirePage(who.user, b.pageId);
  const ctx = await renderContext(display, who.user.id, now);
  if (!ctx) throw noDisplay();
  await within(ctx, async () => await new Reader(ctx, b.pageId).require(b.pageId));
  const count = await within(ctx, async () => (await slideDeck(b.pageId, ctx)).count);
  const id = newId();
  const { replaced, elsewhere } = await transaction(async () => {
    await lockFor(`present-own:${who.user.id}`);
    await lockFor(`display-present:${display.id}`);
    const running = await presentationOn(display.id, now);
    if (running && running.user_id !== who.user.id && running.id !== b.takeover)
      throw new PresentBusy(running.id, running.by_name);
    const own = b.ends ? await presentationsOf(who.user.id, now) : [];
    const unasked = own.find((row) => !b.ends!.includes(row.id));
    if (unasked) throw new PresentOwn(unasked.id, unasked.display_name);
    await run("DELETE FROM display_presentations WHERE display_id=?", display.id);
    await run("INSERT INTO display_presentations(id,display_id,page_id,user_id,session_token,slide,started_at,seen_at) VALUES(?,?,?,?,?,?,?,?)", id, display.id, b.pageId, who.user.id, who.session, clamp(b.index, count), now, now);
    await audit(who.user.id, "display.present", display.id, b.pageId);
    return { replaced: running, elsewhere: own.filter((row) => row.display_id !== display.id) };
  });
  if (replaced) {
    noteEnd({ id: replaced.id, userId: replaced.user_id, reason: replaced.user_id === who.user.id ? "restarted" : "taken" });
    signalDisplay(remoteChannel(replaced.id), "end");
  }
  signalDisplay(display.id, "state");
  for (const row of elsewhere) await endPresentations(row.display_id, row.id, "restarted");
  return { id };
}
export class PresentBusy extends DisplayError {
  constructor(
    public presentation: string,
    public by: string,
  ) {
    super(409, "busy", ct(`${by} präsentiert gerade auf diesem Bildschirm.`, `${by} is presenting on this display right now.`));
  }
}
// One of the person's own runs already, here or on another display.
export class PresentOwn extends DisplayError {
  constructor(
    public presentation: string,
    public display: string,
  ) {
    super(409, "own_running", ct(`Auf „${display}“ läuft schon deine Präsentation.`, `You are already presenting on “${display}”.`));
  }
}

// The own presentation, from any device the person is signed in on: the
// phone controls what the laptop started.
async function own(who: Presenter, presentId: string, now: number) {
  requirePresenter(who);
  const row = z.uuid().safeParse(presentId).success ? await presentationById(presentId, now) : null;
  const display = row && row.user_id === who.user.id ? await displayRow(row.display_id) : null;
  if (!row || !display || !(await displaysOn())) throw ended(endReason(presentId, who.user.id));
  return { row, display };
}
export type RemoteState = Present & { display: string; pageId: string; startedAt: number };
// What the remote shows, and the sign of life that keeps it running.
export async function remoteState(who: Presenter, presentId: string, alive: boolean, now = Date.now()): Promise<RemoteState> {
  const { row, display } = await own(who, presentId, now);
  const present = await presentState(display, now);
  if (!present) {
    if (alive) await endPresentations(display.id, row.id);
    throw ended();
  }
  if (alive) await run("UPDATE display_presentations SET seen_at=? WHERE id=?", now, row.id);
  return { ...present, display: display.name, pageId: row.page_id, startedAt: row.started_at };
}
export async function remoteMove(who: Presenter, presentId: string, body: unknown, now = Date.now()) {
  if (!allow(`present-move:${who.user.id}`, 1800, 60_000, now)) throw tooMany(10);
  const move = moveInput.parse(body);
  const { row, display } = await own(who, presentId, now);
  return { ok: true, index: await step(display, row, move, now) };
}
export async function stopPresenting(who: Presenter, presentId: string, now = Date.now()) {
  const { row, display } = await own(who, presentId, now);
  await endPresentations(display.id, row.id, "stopped");
  return { ok: true };
}
// The slide as the display draws it, its pictures under the remote's own
// address, and the notes.
export async function remoteSlide(who: Presenter, presentId: string, index: number, now = Date.now()) {
  const { row, display } = await own(who, presentId, now);
  const found = await deckFor(display, row, now, async (deck) => (index < deck.count ? { index, ...(await deck.slide(index)), notes: await deck.notes(index) } : undefined));
  if (found === null) throw ended();
  if (!found) throw new DisplayError(404, "not_found", "Nicht gefunden.");
  return readdressed(found, (url) => url.replace("/api/display/media/", `/api/displays/present/${row.id}/media/`));
}
export type RemoteSlide = ({ index: number; notes: Block[] } & Awaited<ReturnType<SlideDeck["slide"]>>);
function readdressed<T>(value: T, address: (url: string) => string): T {
  if (Array.isArray(value)) return value.map((v) => readdressed(v, address)) as T;
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, key === "imageUrl" && typeof v === "string" ? address(v) : readdressed(v, address)])) as T;
}
export async function remoteMedia(who: Presenter, presentId: string, mediaId: string, width: MediaWidth, now = Date.now()) {
  const { display } = await own(who, presentId, now);
  const shown = await presentHost(display, now);
  return shown && (await renderMedia(mediaId, width, (host) => host === shown.host, shown.ctx));
}
