// The hooks of a ring and who was rung last: the registry the call log
// (modules/calls/history.ts) and the chat's ring push
// (modules/chat/chat-calls.ts) register into. Moved out of
// modules/calls/store.ts so they can register without importing the whole
// call store. The sets live on globalThis, shared by every copy of this
// module (as before).
import type { CallContext } from "./rights";

export type RingHook = (ring: {
  callId: string;
  context: CallContext;
  workspaceId: string;
  by: { id: string; name: string };
  to: string[];
  quiet: string[];
}) => void | Promise<void>;
const runtime: typeof globalThis & { flowplanCallRingHooks?: Set<RingHook>; flowplanCallRings?: Map<string, number> } = globalThis;
export const ringHooks = (runtime.flowplanCallRingHooks ??= new Set());
export const rung = (runtime.flowplanCallRings ??= new Map());
export function registerCallRingHook(hook: RingHook) {
  ringHooks.add(hook);
  return () => {
    ringHooks.delete(hook);
  };
}
