// Participants of a call who are not accounts (#953): guests who came in
// through a meeting's guest link (lib/scheduling/guests.ts). They are kept
// by the feature that let them in, not in call_members (which belongs to
// accounts); the call store asks the registered sources when it shows who
// is in a call, counts its size and relays a signal to someone. A guest's
// id is a random uuid, never an account's; the call ends with its last
// member, and its guests with it.
//
// Meeting rooms (#1475, lib/displays/call-rooms.ts) are the second kind: a
// room joins through its display and is known by the room's id – no person,
// and nothing it does is anybody's. The laptop screen shared to the room
// (#1477) is a device of the room, as people have several. A person's own
// display that a call was sent to (#1518) is the third: it only watches and
// listens, and nobody is asked for it.
import type { CallMedia, CallRow, DeviceView } from "./store";

export type ExtraParticipant = { id: string; name: string; media: CallMedia; joinedAt: number; kind?: "room" | "display"; speaker?: boolean; devices?: DeviceView[]; sent?: SentBy };
// Sent to a display (#1518): the entry's id and who sent it.
export type SentBy = { id: string; by: string | null };
export type ExtraSource = {
  // Who of this source is in the call right now.
  list: (callId: string) => Promise<ExtraParticipant[]>;
  // A moderator removes or mutes one of them; false: not one of this source.
  remove?: (callId: string, id: string) => Promise<boolean>;
  mute?: (callId: string, id: string) => Promise<boolean>;
  // Somebody came or went, or the call ended.
  changed?: (call: CallRow, ended: boolean) => Promise<void>;
  // Every 20 seconds, also without anybody's keepalive (lib/page-reminders.ts).
  round?: (now: number) => Promise<void>;
  // Somebody connected to a room of the media server that is no call's;
  // null: not a room of this source.
  connected?: (room: string, identity: string) => Promise<{ handled: boolean } | null>;
};
// One list per process, by name: the build may load a module twice (the
// server's start and the API route each have a copy), and a source that
// registered twice would show everybody of it twice.
const runtime = globalThis as { flowplanCallExtras?: Map<string, ExtraSource> };
const sources: Map<string, ExtraSource> = (runtime.flowplanCallExtras ??= new Map());

export function registerCallExtras(name: string, source: ExtraSource) {
  sources.set(name, source);
}
let loaded: Promise<unknown> | null = null;
// Also before a call's ticks (lib/calls/store.ts): a source looks after its
// participants there. The displays have this one way in from the calls
// (lib/displays/share.ts brings lib/displays/call-rooms.ts along): import()s
// of them in several modules that load each other multiply the server's
// chunks, and the build took three times as long.
export const loadExtras = () => (loaded ??= Promise.all([import("../scheduling/guest-call").catch(() => null), import("../displays/share").catch(() => null)]));
export async function extraParticipants(callId: string): Promise<ExtraParticipant[]> {
  // The meetings' guests register on first use (any instance may serve a
  // member's request while the guest is connected to another).
  await loadExtras();
  const out: ExtraParticipant[] = [];
  for (const source of sources.values()) out.push(...(await source.list(callId)));
  return out;
}
// Every device of them: what counts towards the call's size.
export const extraDevices = (list: readonly ExtraParticipant[]) => list.reduce((n, p) => n + 1 + (p.devices?.length ?? 0), 0);
export const extraScreens = (list: readonly ExtraParticipant[]) => list.reduce((n, p) => n + (p.media.screen ? 1 : 0) + (p.devices ?? []).filter((d) => d.media.screen).length, 0);
export async function removeExtra(callId: string, id: string) {
  await loadExtras();
  for (const source of sources.values()) if (await source.remove?.(callId, id)) return true;
  return false;
}
export async function muteExtra(callId: string, id: string) {
  await loadExtras();
  for (const source of sources.values()) if (await source.mute?.(callId, id)) return true;
  return false;
}
export async function extrasChanged(call: CallRow, ended: boolean) {
  await loadExtras();
  for (const source of sources.values()) await source.changed?.(call, ended).catch((error) => console.error("Call participants without an account", error));
}
export async function extrasRound(now: number) {
  await loadExtras();
  for (const source of sources.values()) await source.round?.(now);
}
export async function extraConnected(room: string, identity: string) {
  await loadExtras();
  for (const source of sources.values()) {
    const answer = await source.connected?.(room, identity);
    if (answer) return answer;
  }
  return { handled: false };
}
