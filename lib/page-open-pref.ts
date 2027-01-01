import { z } from "zod";
import { openModeOf } from "./open-place";
import type { RecordLayout, RecordOpenMode } from "./record-layout";
import type { View } from "./types";
import { viewRecordOpenMode } from "./view-toolbar";

// "Seiten öffnen" (#859, Settings → Appearance & language): how a click
// opens a page or a record in an overview (a sub-space's wiki, cards and
// list), a database view and the search results –
//   "full"   the page itself (the default, as before #859; records open as
//            their view or database says),
//   "center" a large window over the page one is on (components/
//            center-page.tsx; records: their centred dialog), with "Ganz
//            öffnen" to go there and "Daneben öffnen",
//   "side"   beside it: a page in the split view's other frame, a record in
//            the side panel (#392).
// The page tree in the sidebar always opens the page itself. Right-click
// offers all three every time. Stored per person on the server
// (users.page_open: NULL = the default, or 'center' / 'side'), delivered
// with the bootstrap, so it applies on all devices.
export const PAGE_OPEN_PREFS = ["full", "center", "side"] as const;
export type PageOpenPref = (typeof PAGE_OPEN_PREFS)[number];
export const DEFAULT_PAGE_OPEN: PageOpenPref = "full";
export const pageOpenSchema = z.enum(PAGE_OPEN_PREFS);

// What a stored value means: anything unknown is the default.
export function pageOpenOf(value: unknown): PageOpenPref {
  return value === "center" || value === "side" ? value : DEFAULT_PAGE_OPEN;
}

type Click = { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey?: boolean; button?: number };

// How a click on a page opens it: the person's choice for a plain click
// (or a keyboard's Enter: no click), null for any other (⌘/Ctrl-click, the
// middle button, with Shift or Alt) – those keep their meaning (a new tab,
// the other frame, lib/open-place.ts). "Beside" needs the split view
// (tablets and computers wider than 1024 px); without it the page opens
// itself.
export function pageClickOpen(pref: PageOpenPref, click: Click | null | undefined, room: { beside: boolean }): PageOpenPref | null {
  if (click && (openModeOf(click) !== "here" || click.shiftKey || click.altKey)) return null;
  return pref === "side" && !room.beside ? "full" : pref;
}

// How a record opens on a plain click: the person's "center" or "side"
// over the view's choice; "full" (the default) leaves the view's (or the
// database's) choice – that is how records opened before #859.
export function recordOpenFor(pref: PageOpenPref, viewMode: RecordOpenMode): RecordOpenMode {
  return pref === "full" ? viewMode : pref;
}

// Whether a record opened from the start page or a Flowlet shows over the
// screen one is on (#2075): only where it opens in the middle. Beside or as
// a page it opens with its database, as before.
export function recordsOpenOver(pref: PageOpenPref, database: { views: Pick<View, "recordOpen">[]; recordLayout?: Pick<RecordLayout, "open"> }): boolean {
  return recordOpenFor(pref, viewRecordOpenMode(database.views[0] ?? {}, database.recordLayout ?? { open: "center" })) === "center";
}

// The choices of the right-click menu, in this order; "beside" only where
// it is possible.
export function openChoices(room: { beside: boolean }): PageOpenPref[] {
  return room.beside ? ["center", "side", "full"] : ["center", "full"];
}

// The address keeps a page open in the middle (?center=<id>, like
// ?split=<id>; the hash stays the page underneath): a reload shows it
// again. Like the split view it is no step of the history (lib/history-nav.ts).
export const CENTER_PARAM = "center";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function centerPageOf(search: string): string | null {
  const id = new URLSearchParams(search).get(CENTER_PARAM);
  return id && UUID.test(id) ? id.toLowerCase() : null;
}
// The address with the page in the middle (null: none): path, query and hash.
export function withCenterPage(url: string, id: string | null): string {
  const u = new URL(url, "http://x");
  if (id) u.searchParams.set(CENTER_PARAM, id);
  else u.searchParams.delete(CENTER_PARAM);
  return u.pathname + u.search + u.hash;
}
