// Participants of a call who are not accounts (#953): guests who came in
// through a meeting's guest link (modules/calls/guests.ts). They are kept
// by the feature that let them in, not in call_members (which belongs to
// accounts); the call store asks the registered sources when it shows who
// is in a call, counts its size and relays a signal to someone. A guest's
// id is a random uuid, never an account's; the call ends with its last
// member, and its guests with it.
import { sources, type ExtraParticipant } from "./call-extras-registry";
export { registerCallExtras } from "./call-extras-registry";
export type { ExtraParticipant, ExtraSource } from "./call-extras-registry";

let loaded: Promise<typeof import("./guest-extras") | null> | null = null;
export async function extraParticipants(callId: string): Promise<ExtraParticipant[]> {
  // The meetings' guests register on first use (any instance may serve a
  // member's request while the guest is connected to another).
  await (loaded ??= import("./guest-extras").catch((error) => {
    console.error("Call guest registration failed", error);
    return null;
  }));
  const out: ExtraParticipant[] = [];
  for (const source of sources) out.push(...(await source.list(callId)));
  return out;
}
