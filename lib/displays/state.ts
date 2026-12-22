// What a display is told (#1473, docs/specs/displays.md §3 and §5): its
// state document, the content of its playlist items and their pictures.
//
// Rights: every item is rendered as the person who assigned it, loaded
// fresh without a session or administration rights, with read rights only –
// and checked again on every read (checkContent). Without that person, or
// once they may not read it any more, the item is `unavailable`: left out of
// the state's playlist, and named so when it is asked for.
//
// Rendering a dashboard costs far more than checking it: the rendered model
// is kept for a few seconds per person, content and language, so fifty TVs
// with the same dashboard render it once.
import { createHash } from "node:crypto";
import { ct, withContentLocale } from "../content-locale";
import { brandAsset, brandFor } from "../branding";
import { languageHours } from "../clock-pref";
import { ensureCatalog } from "../i18n-catalogs-server";
import { isLocale, localeTag, pickLocale, type Locale } from "../i18n";
import { FLOWPLAN_THEME } from "../mobile-widget-theme";
import { roomState } from "../rooms";
import { mediaServerConfigured } from "../calls/media-config";
import { sharpModule } from "../sharp-module";
import { runnerIdentity } from "../workflows/runner";
import type { Identity } from "../types";
import { callTitle, roomCall } from "./call-rooms";
import { shareAllowed, shareState, type ShareState } from "./share";
import { checkContent, mediaHosts, renderContent, renderMedia } from "./render";
import { powerAt, slotAt } from "./schedule";
import { DisplayError, displayItems, messageOf, scheduleOf, type DisplayItem, type DisplayRow, type ItemConfig } from "./store";
import type { DisplayItemType, MediaWidth, RenderContext, RenderedContent, Room } from "./types";

export function displayLocale(display: Pick<DisplayRow, "lang" | "device_lang">): Locale {
  return isLocale(display.lang) ? display.lang : pickLocale(null, display.device_lang || null);
}
// The person content is shown by, as the background sees them: no session
// (no unlocked journal), no administration, and read rights only – also none
// a running call lends them (lib/permissions.ts callShareRole).
export async function sharerIdentity(userId: string | null): Promise<Identity | null> {
  const user = await runnerIdentity(userId);
  return user ? { ...user, apiScope: "read" } : null;
}
export async function renderContext(display: Pick<DisplayRow, "workspace_id" | "zone" | "lang" | "device_lang">, sharedBy: string | null, now: number): Promise<RenderContext | null> {
  const sharer = display.workspace_id ? await sharerIdentity(sharedBy) : null;
  if (!sharer || !display.workspace_id) return null;
  const lang = displayLocale(display);
  return { sharer, workspaceId: display.workspace_id, lang, zone: display.zone, hour12: languageHours(localeTag(lang)) === 12, now };
}
// Whether the item may be shown right now, and its title.
export async function itemTitle(item: Pick<DisplayItem, "type" | "config">, ctx: RenderContext | null): Promise<string | null> {
  if (!ctx) return null;
  try {
    return (await checkContent(item.type, item.config, ctx)).title;
  } catch (e) {
    // A refusal; anything else is a fault worth a line in the log.
    if (!(e as { status?: number }).status) console.error("Display content could not be checked", e);
    return null;
  }
}

/* ---------- Rendered models, kept for a few seconds ---------- */

type Rendered = RenderedContent | { type: "unavailable" };
const KEEP_MS = 20_000;
const KEEP_MAX = 300;
const holder = globalThis as { flowplanDisplayRenders?: Map<string, { at: number; content: Promise<Rendered> }> };
const renders = (holder.flowplanDisplayRenders ??= new Map());
export const forgetDisplayRenders = () => renders.clear();

function rendered(type: DisplayItemType, config: ItemConfig, ctx: RenderContext): Promise<Rendered> {
  const key = JSON.stringify([ctx.sharer.id, ctx.workspaceId, ctx.lang, ctx.zone, type, config]);
  const kept = renders.get(key);
  if (kept && ctx.now - kept.at < KEEP_MS && ctx.now >= kept.at) return kept.content;
  const content = renderContent(type, config, ctx).catch((e): Rendered => {
    if (!(e as { status?: number }).status) console.error("Display content could not be rendered", e);
    renders.delete(key);
    return { type: "unavailable" };
  });
  renders.delete(key);
  renders.set(key, { at: ctx.now, content });
  if (renders.size > KEEP_MAX) renders.delete(renders.keys().next().value as string);
  return content;
}
async function itemContent(display: DisplayRow, item: DisplayItem, now: number): Promise<Rendered> {
  const ctx = await renderContext(display, item.sharedBy, now);
  if (!ctx || (await itemTitle(item, ctx)) === null) return { type: "unavailable" };
  return await rendered(item.type, item.config, ctx);
}

/* ---------- The state ---------- */

export type DisplayState = {
  version: 1;
  at: number;
  zone: string;
  lang: Locale;
  hour12: boolean;
  display: { id: string; name: string; kind: DisplayRow["kind"] };
  brand: { name: string; accent: string; logoUrl: string | null };
  appearance: DisplayRow["appearance"];
  power: { on: boolean; until: number | null };
  message: { id: string; text: string; level: "info" | "urgent"; until: number } | null;
  room: Room | null;
  playlist: { rotateSeconds: number; items: { id: string; type: DisplayItemType; title: string; rev: string; seconds: number | null }[]; until: number | null };
  present: null;
  // The call the room is in, on every display of the room.
  call: { callId: string; title: string; since: number } | null;
  share: ShareState | null;
  features: { book: boolean; checkin: boolean; calls: boolean; screenShare: boolean; notes: false };
};

async function roomOf(display: DisplayRow, now: number, lang: Locale): Promise<Room | null> {
  if (!display.room_id) return null;
  try {
    return await roomState(display.room_id, now, lang);
  } catch (e) {
    console.error("A display's room could not be read", e);
    return null;
  }
}

export async function displayState(display: DisplayRow, now = Date.now()): Promise<{ state: DisplayState; etag: string }> {
  const lang = displayLocale(display);
  await ensureCatalog(lang);
  return await withContentLocale(lang, async () => {
    const schedule = scheduleOf(display);
    const items = await displayItems(display.id);
    const due = slotAt(schedule, display.zone, now, new Set(items.map((i) => i.slot)));
    const known = new Set(schedule.slots.map((s) => s.id));
    // An item of a time slot that is gone belongs to the default playlist.
    const shown = items.filter((i) => (known.has(i.slot) ? i.slot : "") === due.slot);
    const playlist: DisplayState["playlist"]["items"] = [];
    for (const item of shown) {
      const content = await itemContent(display, item, now);
      if (content.type !== "unavailable") playlist.push({ id: item.id, type: item.type, title: content.title, rev: content.rev, seconds: item.seconds });
    }
    const room = await roomOf(display, now, lang);
    const brand = await brandFor(null);
    const inCall = room && display.room_id ? await roomCall(display.room_id, now) : undefined;
    const { share, tag } = await shareState(display, now);
    const state: DisplayState = {
      version: 1,
      at: now,
      zone: display.zone,
      lang,
      hour12: languageHours(localeTag(lang)) === 12,
      display: { id: display.id, name: display.name, kind: display.kind },
      brand: { name: brand.name || brand.appName, accent: brand.accent || FLOWPLAN_THEME.accent, logoUrl: brand.logo ? `/api/display/media/logo?v=${createHash("sha256").update(brand.logo).digest("hex").slice(0, 12)}` : null },
      appearance: display.appearance,
      power: powerAt(schedule, display.zone, now),
      message: messageOf(display, now),
      room,
      playlist: { rotateSeconds: Number(display.rotate_seconds), items: playlist, until: due.until },
      call: inCall && display.room_id ? { callId: inCall.call_id, title: await callTitle(inCall.slot_id, display.room_id, lang), since: Number(inCall.joined_at) } : null,
      share,
      // Later steps of the contract (§7, §9).
      present: null,
      features: { book: !!room, checkin: !!room, calls: !!room && mediaServerConfigured(), screenShare: shareAllowed(display), notes: false },
    };
    // `at` and the token to watch a laptop with change with every read;
    // everything else is the state.
    return { state, etag: etagOf({ ...state, at: 0, share: tag }) };
  });
}
export const etagOf = (value: unknown) => `"${createHash("sha256").update(JSON.stringify(value)).digest("base64url").slice(0, 27)}"`;

/* ---------- Content and pictures ---------- */

export async function displayContent(display: DisplayRow, itemId: string, now = Date.now()): Promise<{ body: Record<string, unknown>; etag: string }> {
  const item = (await displayItems(display.id)).find((i) => i.id === itemId);
  if (!item) throw new DisplayError(403, "not_assigned", ct("Dieser Inhalt gehört nicht zu diesem Display.", "This content does not belong to this display."));
  const lang = displayLocale(display);
  await ensureCatalog(lang);
  const content = await withContentLocale(lang, () => itemContent(display, item, now));
  const body = { id: item.id, ...content };
  return { body, etag: etagOf(body) };
}

export const MEDIA_WIDTHS: readonly MediaWidth[] = [480, 960, 1920, 3840];
// The instance's logo as a PNG (it may be stored as SVG or WebP).
async function logo(width: MediaWidth): Promise<{ bytes: Buffer; mime: string; etag: string } | null> {
  const address = (await brandFor(null)).logo?.match(/^\/api\/branding\/([\w-]+)\/logo(?:\?|$)/);
  const sharp = address ? await sharpModule() : null;
  if (!address || !sharp) return null;
  const stored = await brandAsset(address[1], "logo");
  const svg = stored.mime === "image/svg+xml";
  const bytes = await sharp(stored.data, { limitInputPixels: 8192 * 8192, ...(svg ? { density: 300 } : {}) })
    .resize({ width, height: width, fit: "inside", withoutEnlargement: !svg })
    .png()
    .toBuffer();
  return { bytes, mime: "image/png", etag: `"logo-${stored.version}-${width}"` };
}
// A picture one of the display's models names. The id is signed by the
// renderer; here it must also belong to an item the display still shows, by
// somebody who may still read it.
export async function displayMedia(display: DisplayRow, mediaId: string, width: MediaWidth, now = Date.now()) {
  if (mediaId === "logo") return await logo(width);
  const bySharer = new Map<string, DisplayItem[]>();
  for (const item of await displayItems(display.id)) if (item.sharedBy) bySharer.set(item.sharedBy, [...(bySharer.get(item.sharedBy) ?? []), item]);
  for (const [sharer, items] of bySharer) {
    const ctx = await renderContext(display, sharer, now);
    if (!ctx) continue;
    const hosts = new Set<string>();
    for (const item of items) {
      const own = mediaHosts(item.type, item.config);
      if (own.length && (await itemTitle(item, ctx)) !== null) for (const host of own) hosts.add(host);
    }
    const found = await renderMedia(mediaId, width, (host) => hosts.has(host), ctx);
    if (found) return found;
  }
  return null;
}
