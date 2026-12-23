// Participants of a call who are not accounts (#953): guests who came in
// through a meeting's guest link (modules/calls/guests.ts). They are kept
// by the feature that let them in, not in call_members (which belongs to
// accounts); the call store asks the registered sources when it shows who
// is in a call, counts its size and relays a signal to someone. A guest's
// id is a random uuid, never an account's; the call ends with its last
// member, and its guests with it.
//
// Meeting rooms (#1475, modules/displays/call-rooms.ts) are the second kind: a
// room joins through its display and is known by the room's id – no person,
// and nothing it does is anybody's. The laptop screen shared to the room
// (#1477) is a device of the room, as people have several. A person's own
// display that a call was sent to (#1518) is the third: it only watches and
// listens, and nobody is asked for it.
import type { CallRow } from "./call-row-types";
import { displaysCallSource, sources, type ExtraParticipant } from "./call-extras-registry";
export { registerCallExtras } from "./call-extras-registry";
export type { ExtraParticipant, ExtraSource } from "./call-extras-registry";

let loaded: Promise<typeof import("./guest-extras") | null> | null = null;
// Also before a call's ticks (modules/calls/store.ts): a source looks after its
// participants there. The guests register on first use; the displays are above
// the calls and register when the api layer loads (call-extras-registry.ts).
export async function loadExtras() {
  displaysCallSource();
  await (loaded ??= import("./guest-extras").catch((error) => {
    console.error("Call guest registration failed", error);
    return null;
  }));
}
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
  for (const source of sources.values()) await source.changed?.(call, ended).catch((error: unknown) => console.error("Call participants without an account", error));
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
