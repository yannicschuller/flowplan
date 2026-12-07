// Breakout rooms on a whiteboard (lib/calls/breakout-board.ts): the board
// this tab shows follows its person to their room's frame while the rooms
// are open (like "Folge mir", components/whiteboard/whiteboard.tsx), and
// hides the cursors of people in other rooms. Read from the call this tab is
// in (components/calls/call-store.ts) – nothing when it is in no call, the
// call's rooms are not on this board, or the call screen is a guest's.
import { useMemo, useSyncExternalStore } from "react";
import type { SessionView } from "../calls/call-session";
import { activeCall, serverActiveCall, subscribeActiveCall } from "../calls/call-store";

export type BreakoutFollow = { room: number; frame: string | null; away: ReadonlySet<string> };

// What the board needs of the call, as a string (a stable snapshot): this
// person's room, its frame on board `pageId` and who is in another room.
// "" when the rooms do not work on this board. Pure (tests).
export function breakoutFollowKey(view: Pick<SessionView, "status" | "call" | "room" | "self">, pageId: string): string {
  const b = view.call?.breakout;
  if (view.status !== "joined" || !b?.board || b.board.pageId !== pageId) return "";
  const frame = view.room > 0 ? (b.board.frames[view.room - 1] ?? "") : "";
  const away = (view.call?.people ?? [])
    .filter((p) => p.id !== view.self.id && (p.room ?? 0) !== view.room)
    .map((p) => p.id)
    .sort();
  return JSON.stringify([view.room, frame, away]);
}
export function parseBreakoutFollow(key: string): BreakoutFollow | null {
  if (!key) return null;
  const [room, frame, away] = JSON.parse(key) as [number, string, string[]];
  return { room, frame: frame || null, away: new Set(away) };
}

const quiet = () => () => {};
export function useBreakoutFollow(pageId: string): BreakoutFollow | null {
  const active = useSyncExternalStore(subscribeActiveCall, activeCall, serverActiveCall);
  const session = active?.session ?? null;
  const key = useSyncExternalStore(
    session ? session.subscribe : quiet,
    () => (session ? breakoutFollowKey(session.snapshot(), pageId) : ""),
    () => "",
  );
  return useMemo(() => parseBreakoutFollow(key), [key]);
}
