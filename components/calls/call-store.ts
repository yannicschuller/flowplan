// The call this tab is in (#952) – at most one – for the page header's
// button and the call screen. Tiny on purpose: it is part of the workspace
// bundle; the session, the transport and the call screen load with the
// first call (components/calls/call-session.ts, call-panel.tsx).
import type { CallContext } from "@/lib/calls/rights";
import { nativeApp } from "@/lib/native-app";
import type { CallEndpoint, CallSession, JoinStart } from "./call-session";

// `prepare`: the device check before joining shows (components/calls/
// pre-join.tsx); the session starts once the person joins from it.
type Active = { context: CallContext; key: string; session: CallSession | null; docked: boolean; endpoint?: CallEndpoint; prepare?: { self: { id: string; name: string } } };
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
// Calls handed to the iPhone/Android app's native call layer from this page
// (#955): by context, when. The page does not see that call itself; the bar
// for a call on another device (#1126, other-device-call.tsx) leaves out a
// call that started before it was handed over here.
const handedToApp = new Map<string, number>();
export const handedToAppAt = (key: string) => handedToApp.get(key) ?? null;

// A call token for the app (#955): POST /api/calls/app-token with this
// page's session. null when the instance refuses (the app then falls back
// to making the requests through the page).
async function appCallToken(context: CallContext): Promise<{ token: string; expiresAt: number } | null> {
  try {
    const answer = await fetch("/api/calls/app-token", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ kind: context.kind, id: context.id }),
    });
    if (!answer.ok) return null;
    const body = (await answer.json()) as { token?: unknown; expiresAt?: unknown };
    return typeof body.token === "string" && typeof body.expiresAt === "number" ? { token: body.token, expiresAt: body.expiresAt } : null;
  } catch {
    return null;
  }
}

// Joins the call of `context` (starting it when there is none); a call
// this tab is in elsewhere is left first.
// `endpoint`: a meeting's guest link (#953) instead of the members' API.
// `device` "transfer": take the call over from the person's other device.
// `options.check`: the device check first (camera, microphone, speaker and
// how to join); `options.start`: what a check elsewhere (the guest page)
// chose.
export async function joinCall(context: CallContext, self: { id: string; name: string }, endpoint?: CallEndpoint, device?: "transfer", options: { check?: boolean; start?: JoinStart } = {}) {
  const key = callKey(context);
  // The iPhone/Android app runs members' calls natively (#955): CallKit,
  // the microphone in the background, picture in picture. A guest link's
  // call (endpoint) stays in the page.
  if (!endpoint) {
    try {
      const app = nativeApp()?.calls;
      // The app's own requests use a call token for this call only, never
      // the page's session (lib/calls/app-tokens.ts); an older app ignores it.
      const token = app ? await appCallToken(context) : null;
      if (app?.join({ kind: context.kind, id: context.id, ...(token ? token : {}) })) {
        handedToApp.set(key, Date.now());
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
  if (options.check && !device) {
    active = { context, key, session: null, docked: true, endpoint, prepare: { self } };
    emit();
    return;
  }
  await startSession(context, key, self, endpoint, device, options.start);
}
async function startSession(context: CallContext, key: string, self: { id: string; name: string }, endpoint?: CallEndpoint, device?: "transfer", start?: JoinStart) {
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
    start,
  );
  active = { ...placeholder, session };
  emit();
}
// The device check answered: join with its choice (null: "Direkt
// beitreten" – muted, camera off), or not at all (cancelJoin).
export async function confirmJoin(start: JoinStart | null) {
  const current = active;
  if (!current?.prepare) return;
  await startSession(current.context, current.key, current.prepare.self, current.endpoint, undefined, start ?? undefined);
}
export function cancelJoin() {
  if (!active?.prepare) return;
  active = null;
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
  // While it still joins as well: the join under way must not go on without a screen.
  const status = current?.session?.snapshot().status;
  if (status === "joining" || status === "consent" || status === "choose" || status === "joined") await current!.session!.leave();
}
