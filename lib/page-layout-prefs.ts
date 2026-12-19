import { z } from "zod";

// Two per-person choices of how a page is laid out (Settings → Appearance &
// language → Editor), kept in the account and delivered with the bootstrap,
// so they are the same on every device:
//
// - "Unterseiten-Liste" (#1283, users.subpage_list): the automatic list of
//   sub-pages below a page and a record's content – "all" (as before),
//   "unlinked" (the default: only the sub-pages the text does not already
//   link, mention or embed, lib/linked-pages.ts) or "hide". The sub-pages
//   stay in the page tree either way.
// - "Seitenkommentare" (#1282, users.page_comments): the page's comments in
//   the panel on the right ("side", the default) or below the properties,
//   above the text ("above", components/page-comments-inline.tsx).
//
// NULL in the column: never chosen, the default applies. Plain data and pure
// functions: the browser (lib/page-layout-prefs-client.ts) and the server
// (lib/user-page-layout.ts) read it alike.
export const SUBPAGE_LIST_PREFS = ["all", "unlinked", "hide"] as const;
export type SubpageListPref = (typeof SUBPAGE_LIST_PREFS)[number];
export const DEFAULT_SUBPAGE_LIST: SubpageListPref = "unlinked";
export const subpageListSchema = z.enum(SUBPAGE_LIST_PREFS);
export function subpageListOf(value: unknown): SubpageListPref {
  return SUBPAGE_LIST_PREFS.includes(value as SubpageListPref) ? (value as SubpageListPref) : DEFAULT_SUBPAGE_LIST;
}

export const PAGE_COMMENTS_PLACES = ["side", "above"] as const;
export type PageCommentsPlace = (typeof PAGE_COMMENTS_PLACES)[number];
export const DEFAULT_PAGE_COMMENTS: PageCommentsPlace = "side";
export const pageCommentsSchema = z.enum(PAGE_COMMENTS_PLACES);
export function pageCommentsOf(value: unknown): PageCommentsPlace {
  return PAGE_COMMENTS_PLACES.includes(value as PageCommentsPlace) ? (value as PageCommentsPlace) : DEFAULT_PAGE_COMMENTS;
}

// Above the text the comments start open while there are at most this many
// open ones; with more (or none) they start as one compact line ("5
// comments" / "Add a comment") that opens them. Opened from a comment's
// notification or the speech bubble, they are always open.
export const PAGE_COMMENTS_OPEN_MAX = 3;
export function pageCommentsStartOpen(openComments: number, revealed = false): boolean {
  return revealed || (openComments > 0 && openComments <= PAGE_COMMENTS_OPEN_MAX);
}

// Above the text (#1332) only the page's own open comments show: a text
// comment stays beside its passage in the margin (it was listed twice),
// and all threads, the filters and resolved discussions come on request
// (the section's "Alle Kommentare" toggle, components/comment-hub.tsx).
// Oldest first, as in the panel; a record's comments never.
export function commentsAboveText<T extends { row_id: string | null; resolved: number | boolean; created_at: string }>(comments: readonly T[]): T[] {
  return comments.filter((c) => !c.row_id && !c.resolved).sort((a, b) => a.created_at.localeCompare(b.created_at));
}

// "Kommentar hinzufügen" beside "Cover hinzufügen" in the page's header
// (#1332): while the page has no open page comment, the section above the
// text shows nothing until it is used – the header's action opens the
// composer at once. Where the header is not shown (the compact header,
// #1078) the section keeps its one line "Add a comment".
export function addCommentInHeader(openComments: number, headerShown: boolean): boolean {
  return headerShown && openComments === 0;
}
