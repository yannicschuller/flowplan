// Participants of a call who are not accounts (#953): guests who came in
// through a meeting's guest link (lib/scheduling/guests.ts). They are kept
// by the feature that let them in, not in call_members (which belongs to
// accounts); the call store asks the registered sources when it shows who
// is in a call, counts its size and relays a signal to someone. A guest's
// id is a random uuid, never an account's; the call ends with its last
// member, and its guests with it.
import type { CallMedia } from "./store";

export type ExtraParticipant = { id: string; name: string; media: CallMedia; joinedAt: number };
export type ExtraSource = {
  // Who of this source is in the call right now.
  list: (callId: string) => Promise<ExtraParticipant[]>;
};
const runtime = globalThis as { flowplanCallExtras?: Set<ExtraSource> };
const sources = (runtime.flowplanCallExtras ??= new Set());

export function registerCallExtras(source: ExtraSource) {
  sources.add(source);
  return () => void sources.delete(source);
}
let loaded: Promise<unknown> | null = null;
export async function extraParticipants(callId: string): Promise<ExtraParticipant[]> {
  // The meetings' guests register on first use (any instance may serve a
  // member's request while the guest is connected to another).
  await (loaded ??= import("../scheduling/guest-call").catch(() => null));
  const out: ExtraParticipant[] = [];
  for (const source of sources) out.push(...(await source.list(callId)));
  return out;
}
