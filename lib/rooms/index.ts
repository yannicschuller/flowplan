// STUB: replaced by feat/displays-rooms. The interface lib/displays calls.
import { HttpError } from "../auth";
import type { Locale } from "../i18n";
import type { Room, RoomPlanEntry } from "../displays/types";

export type RoomAction = "book" | "checkin" | "extend" | "end";
/* eslint-disable @typescript-eslint/no-unused-vars */
type Stub = {
  state?: (roomId: string, now: number, lang: Locale) => Promise<Room | null>;
  action?: (roomId: string, action: RoomAction, body: unknown, by: { displayId: string; displayName: string }, now: number) => Promise<void>;
};
// Tests put their own answers here until the real module is merged.
export const roomsStub: Stub = {};
const listeners = new Set<(roomId: string) => void>();

export async function roomState(roomId: string, now: number, lang: Locale): Promise<Room | null> {
  return (await roomsStub.state?.(roomId, now, lang)) ?? null;
}
export async function roomPlan(_roomIds: string[], _now: number): Promise<RoomPlanEntry[]> {
  return [];
}
export async function roomAction(roomId: string, action: RoomAction, body: unknown, by: { displayId: string; displayName: string }, now: number): Promise<void> {
  if (!roomsStub.action) throw new HttpError(404, "Raum nicht gefunden.");
  await roomsStub.action(roomId, action, body, by, now);
  for (const listener of listeners) listener(roomId);
}
export function onRoomChange(listener: (roomId: string) => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
