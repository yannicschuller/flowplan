// Breakout rooms on a whiteboard (modules/calls/breakout-board.ts): the board
// this tab shows follows its person to their room's frame while the rooms
// are open (like "Folge mir", modules/whiteboards/ui/whiteboard.tsx), and
// hides the cursors of people in other rooms. Read from the call this tab is
// in (modules/ui/active-call.ts, written by modules/calls/ui/call-store.ts) – nothing when it is in no call, the
// call's rooms are not on this board, or the call screen is a guest's.
import { useMemo, useSyncExternalStore } from "react";
import type { CallSession, SessionView } from "@/modules/document-model/call-session-types";
import { readActiveCall, serverActiveCall, subscribeActiveCall } from "@/modules/ui/active-call";

export type BreakoutFollow = { room: number; frame: string | null; away: ReadonlySet<string> };

type BreakoutSnapshot = [room: number, frame: string, away: string[]];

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
  return JSON.stringify([view.room, frame, away] satisfies BreakoutSnapshot);
}
export function parseBreakoutFollow(key: string): BreakoutFollow | null {
  if (!key) return null;
  const [room, frame, away]: BreakoutSnapshot = JSON.parse(key);
  return { room, frame: frame || null, away: new Set(away) };
}

const quiet = () => () => {};
export function useBreakoutFollow(pageId: string): BreakoutFollow | null {
  const active = useSyncExternalStore(subscribeActiveCall, () => readActiveCall<{ session: CallSession | null }>(), serverActiveCall);
  const session = active?.session ?? null;
  const key = useSyncExternalStore(
    session ? session.subscribe : quiet,
    () => (session ? breakoutFollowKey(session.snapshot(), pageId) : ""),
    () => "",
  );
  return useMemo(() => parseBreakoutFollow(key), [key]);
}
