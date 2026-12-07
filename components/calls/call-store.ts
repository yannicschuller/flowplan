// The call this tab is in (#952) – at most one – for the page header's
// button and the call screen. Tiny on purpose: it is part of the workspace
// bundle; the session, the transport and the call screen load with the
// first call (components/calls/call-session.ts, call-panel.tsx).
import type { CallContext } from "@/lib/calls/rights";
import { nativeApp } from "@/lib/native-app";
import type { CallEndpoint, CallSession } from "./call-session";

type Active = { context: CallContext; key: string; session: CallSession | null; docked: boolean; endpoint?: CallEndpoint };
let active: Active | null = null;
const listeners = new Set<() => void>();
const emit = () => {
  for (const listener of [...listeners]) listener();
};

export const subscribeActiveCall = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export const activeCall = () => active;
export const serverActiveCall = () => null;
export const callKey = (context: CallContext) => `${context.kind}:${context.id}`;

// Joins the call of `context` (starting it when there is none); a call
// this tab is in elsewhere is left first.
// `endpoint`: a meeting's guest link (#953) instead of the members' API.
// `device` "transfer": take the call over from the person's other device.
export async function joinCall(context: CallContext, self: { id: string; name: string }, endpoint?: CallEndpoint, device?: "transfer") {
  const key = callKey(context);
  // The iPhone/Android app runs members' calls natively (#955): CallKit,
  // the microphone in the background, picture in picture. A guest link's
  // call (endpoint) stays in the page.
  if (!endpoint) {
    try {
      if (nativeApp()?.calls?.join({ kind: context.kind, id: context.id })) {
        if (active?.session) await active.session.leave();
        active = null;
        emit();
        return;
      }
    } catch {}
  }
  if (active?.key === key) {
    showCall(true);
    return;
  }
  if (active?.session) await active.session.leave();
  const placeholder: Active = { context, key, session: null, docked: true, endpoint };
  active = placeholder;
  emit();
  const { startCallSession } = await import("./call-session");
  if (active !== placeholder) return;
  const session = startCallSession(
    context,
    self,
    () => {
      // Ended (left, replaced, removed): the screen shows why until closed.
      emit();
    },
    endpoint,
    device,
  );
  active = { ...placeholder, session };
  emit();
}
// "Hierher zurückholen": the call moved to another device takes it back here.
export async function reclaimCall(self: { id: string; name: string }) {
  const current = active;
  if (!current) return;
  active = null;
  emit();
  await joinCall(current.context, self, current.endpoint, "transfer");
}
// The call screen docked beside the page, or as a small bar.
export function showCall(docked: boolean) {
  if (!active || active.docked === docked) return;
  active = { ...active, docked };
  emit();
}
// Closes the call screen after the call ended (or leaves it first).
export async function closeCall() {
  const current = active;
  active = null;
  emit();
  if (current?.session && current.session.snapshot().status === "joined") await current.session.leave();
}
