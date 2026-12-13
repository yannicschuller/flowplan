// Who of a call's participants is not an account: the sources the
// feature that let them in registers (modules/calls/extras.ts asks them
// when it shows who is in a call). The registry lives here, apart from
// the asking, so a source (modules/calls/guest-extras.ts) can register
// without importing the asking modules/calls/extras.ts.
import type { CallMedia } from "@/modules/document-model/call-view";

export type ExtraParticipant = { id: string; name: string; media: CallMedia; joinedAt: number };
export type ExtraSource = {
  // Who of this source is in the call right now.
  list: (callId: string) => Promise<ExtraParticipant[]>;
};
const runtime: typeof globalThis & { flowplanCallExtras?: Set<ExtraSource> } = globalThis;
export const sources = (runtime.flowplanCallExtras ??= new Set());

export function registerCallExtras(source: ExtraSource) {
  sources.add(source);
  return () => {
    sources.delete(source);
  };
}
