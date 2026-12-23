// Who of a call's participants is not an account: the sources the
// feature that let them in registers (modules/calls/extras.ts asks them
// when it shows who is in a call). The registry lives here, apart from
// the asking, so a source (modules/calls/guest-extras.ts) can register
// without importing the asking modules/calls/extras.ts.
import type { CallMedia, DeviceView, SentBy } from "@/modules/document-model/call-view";
import type { CallRow } from "./call-row-types";

export type ExtraParticipant = { id: string; name: string; media: CallMedia; joinedAt: number; kind?: "room" | "display"; speaker?: boolean; devices?: DeviceView[]; sent?: SentBy };
export type ExtraSource = {
  // Who of this source is in the call right now.
  list: (callId: string) => Promise<ExtraParticipant[]>;
  // A moderator removes or mutes one of them; false: not one of this source.
  remove?: (callId: string, id: string) => Promise<boolean>;
  mute?: (callId: string, id: string) => Promise<boolean>;
  // Somebody came or went, or the call ended.
  changed?: (call: CallRow, ended: boolean) => Promise<void>;
  // Every 20 seconds, also without anybody's keepalive (modules/notifications/page-reminders.ts).
  round?: (now: number) => Promise<void>;
  // Somebody connected to a room of the media server that is no call's;
  // null: not a room of this source.
  connected?: (room: string, identity: string) => Promise<{ handled: boolean } | null>;
};
// One list per process, by name: the build may load a module twice (the
// server's start and the API route each have a copy), and a source that
// registered twice would show everybody of it twice.
const runtime: typeof globalThis & { flowplanCallExtras?: Map<string, ExtraSource>; flowplanDisplaysForCalls?: () => Promise<boolean> } = globalThis;
export const sources = (runtime.flowplanCallExtras ??= new Map());

export function registerCallExtras(name: string, source: ExtraSource) {
  sources.set(name, source);
}

// The displays (modules/displays) are built on the calls: they register here
// what the calls ask of them, whether a call can be sent to one and that
// their sources are there (modules/displays/call-registration.ts, loaded by
// modules/api/data-steps.ts and modules/api/api.ts). Without it a room would
// be in a call unseen, so asking throws instead of leaving it out.
export class CallDisplaysNotRegisteredError extends Error {
  constructor() {
    super('The displays of calls are not registered: import "@/modules/displays/call-registration" (or "@/modules/api/api" or "@/modules/api/data-steps") before a call is shown (modules/calls/call-extras-registry.ts).');
    this.name = "CallDisplaysNotRegisteredError";
  }
}
export function registerDisplaysForCalls(available: () => Promise<boolean>) {
  runtime.flowplanDisplaysForCalls = available;
}
export function displaysCallSource() {
  if (!runtime.flowplanDisplaysForCalls) throw new CallDisplaysNotRegisteredError();
  return runtime.flowplanDisplaysForCalls;
}
export const displaysForCalls = () => displaysCallSource()();
