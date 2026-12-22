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
// (#1477) is a device of the room, as people have several.
import type { CallMedia, DeviceView } from "./store";

export type ExtraParticipant = { id: string; name: string; media: CallMedia; joinedAt: number; kind?: "room"; speaker?: boolean; devices?: DeviceView[] };
export type ExtraSource = {
  // Who of this source is in the call right now.
  list: (callId: string) => Promise<ExtraParticipant[]>;
  // A moderator removes or mutes one of them; false: not one of this source.
  remove?: (callId: string, id: string) => Promise<boolean>;
  mute?: (callId: string, id: string) => Promise<boolean>;
};
const runtime = globalThis as { flowplanCallExtras?: Set<ExtraSource> };
const sources = (runtime.flowplanCallExtras ??= new Set());

export function registerCallExtras(source: ExtraSource) {
  sources.add(source);
  return () => void sources.delete(source);
}
let loaded: Promise<unknown> | null = null;
// Also before a call's ticks (lib/calls/store.ts): a source looks after its
// participants there.
export const loadExtras = () => (loaded ??= Promise.all([import("../scheduling/guest-call").catch(() => null), import("../displays/call-rooms").catch(() => null)]));
export async function extraParticipants(callId: string): Promise<ExtraParticipant[]> {
  // The meetings' guests register on first use (any instance may serve a
  // member's request while the guest is connected to another).
  await loadExtras();
  const out: ExtraParticipant[] = [];
  for (const source of sources) out.push(...(await source.list(callId)));
  return out;
}
// Every device of them: what counts towards the call's size.
export const extraDevices = (list: readonly ExtraParticipant[]) => list.reduce((n, p) => n + 1 + (p.devices?.length ?? 0), 0);
export const extraScreens = (list: readonly ExtraParticipant[]) => list.reduce((n, p) => n + (p.media.screen ? 1 : 0) + (p.devices ?? []).filter((d) => d.media.screen).length, 0);
export async function removeExtra(callId: string, id: string) {
  await loadExtras();
  for (const source of sources) if (await source.remove?.(callId, id)) return true;
  return false;
}
export async function muteExtra(callId: string, id: string) {
  await loadExtras();
  for (const source of sources) if (await source.mute?.(callId, id)) return true;
  return false;
}
