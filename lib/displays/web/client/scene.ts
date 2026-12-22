// What is on the screen, highest first (docs/specs/displays.md §3).
import type { Message, Present, State } from "./model";

export type Scene =
  | { kind: "message"; message: Message }
  | { kind: "present"; present: Present }
  // §8 comes later: a call and a shared screen get their scenes here and
  // their views in main.ts.
  | { kind: "off" }
  | { kind: "room" }
  | { kind: "playlist" }
  | { kind: "welcome" };

const BEFORE_MS = 10 * 60_000;

// `playable`: an item of the playlist can be shown. `asked`: somebody at the
// screen asked for the room (a key, a touch) and the time for it runs.
export function sceneOf(state: State, now: number, playable: boolean, asked = false): Scene {
  const { message, power, room, display } = state;
  if (message && message.level === "urgent" && (!message.until || message.until > now)) return { kind: "message", message };
  if (state.present) return { kind: "present", present: state.present };
  if (!power.on) return { kind: "off" };
  const next = room && room.next[0];
  if (room && (asked || (room.current && room.current.end > now) || (next && next.start - now <= BEFORE_MS && next.end > now))) return { kind: "room" };
  if (playable) return { kind: "playlist" };
  return room && display.kind !== "wall" ? { kind: "room" } : { kind: "welcome" };
}
// The next moment the state itself says that something changes.
export function nextChange(state: State): number {
  const { power, playlist, message, room } = state;
  const times = [power.until, playlist.until, message && message.until, room && room.statusUntil, room && room.current && room.current.end, room && room.current && room.current.checkin && !room.current.checkin.done ? room.current.checkin.by : null, room && room.next[0] ? room.next[0].start : null];
  return Math.min(...times.filter((at): at is number => typeof at === "number" && at > state.at));
}
