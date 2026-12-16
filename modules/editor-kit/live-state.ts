// Which documents have their live channel open in this tab
// (modules/screens/ui/editor.tsx reports it): parts of the page that would
// otherwise poll – the cursors (modules/editor-kit/collaboration-cursors.ts), the comment
// threads (modules/comments/ui/inline-comments.tsx) – rely on its signals then and
// only ask now and then.
import type { CursorPeer } from "@/modules/document-model/cursor-protocol";
import { documentPrefix } from "@/modules/shared/live-key";

export type LiveState = { key: string; open: boolean };
export const LIVE_EVENT = "flowplan:live-state";
// documentKey() of modules/shared/live-key.ts.
const open = new Set<string>();

export function setLiveState(key: string, isOpen: boolean) {
  if (isOpen) open.add(key);
  else {
    open.delete(key);
    // Closed: who else is there is no longer known.
    alone.delete(key);
  }
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent<LiveState>(LIVE_EVENT, { detail: { key, open: isOpen } }));
}
export const liveOpen = (key: string) => open.has(key);
// Any generation of this page or record.
export function liveOpenFor(pageId: string, rowId?: string | null) {
  const prefix = documentPrefix(pageId, rowId);
  for (const key of open) if (key.startsWith(prefix)) return true;
  return false;
}
// The live channel's signal that the comment threads of a page or record
// changed (modules/document-model/document-live.ts threadsChanged()).
export const THREADS_EVENT = "flowplan:threads";
export const threadsKey = (pageId: string, rowId?: string | null) => `${pageId}:${rowId || ""}`;

// Whether anyone else has the document open live (the live channel's
// "audience" signal, modules/platform/live-audience.ts): alone, the cursors
// (modules/editor-kit/collaboration-cursors.ts) are not sent. Unknown counts as "yes".
export const AUDIENCE_EVENT = "flowplan:audience";
const alone = new Set<string>();
export function setAudience(key: string, others: boolean) {
  if (others) alone.delete(key);
  else alone.add(key);
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent<LiveState>(AUDIENCE_EVENT, { detail: { key, open: others } }));
}
export const audienceOthers = (key: string) => !alone.has(key);
// A cursor of someone else, as the live channel brought it (null: it went).
export const CURSOR_EVENT = "flowplan:cursor";
export type LiveCursor = { key: string; peer: { id: string; cursor: null } | CursorPeer };
// The live channel's signal that someone arrived or went (its "presence"
// event): the cursors ask at once. Members' editors send the document's key,
// a guest's shared page its guest key.
export const PRESENCE_EVENT = "flowplan:presence";
export const guestPresenceKey = (pageId: string, rowId?: string | null) => `guest:${pageId}:${rowId || ""}`;

declare global {
  interface WindowEventMap {
    [AUDIENCE_EVENT]: CustomEvent<LiveState>;
    [LIVE_EVENT]: CustomEvent<LiveState>;
    [CURSOR_EVENT]: CustomEvent<LiveCursor>;
    [PRESENCE_EVENT]: CustomEvent<string>;
  }
}
