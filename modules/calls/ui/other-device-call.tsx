"use client";
// "Du bist in einem Anruf auf einem anderen Gerät" (#1126): while the
// signed-in person is in a call on another device – a phone, the desktop
// app, another browser – a small bar at the top of the app names the call
// and offers "Hier beitreten": the same join as everywhere (modules/calls/
// ui/call-store.ts joinCall with the device check; the call screen then
// asks whether to add this device or move the call here). Hidden while this
// tab is in that call itself (or handed it to the iPhone/Android app's
// native call layer), and for a call the person dismissed it for.
//
// The list comes from GET /api/calls/mine – only the person's own calls
// whose context still lets them in (modules/calls/store.ts myCalls) – asked for
// once, again when the live signal's "calls" part names a context
// (modules/ui/ui/use-workspace-signals.ts; the person's own join or leave on
// the other device is one), when the tab is shown again, and every minute
// while the bar shows (a device that vanished drops out without a signal).
import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import { PhoneCall, X } from "@phosphor-icons/react";
import type { MyCall } from "@/modules/calls/store";
import { otherDeviceCall } from "@/modules/calls/other-device";
import { moduleShownIn } from "@/modules/instance/feature-modules";
import { useHiddenModules } from "@/modules/feature-modules/feature-modules-client";
import { api, reportError } from "@/modules/ui/ui/ui";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useT } from "@/modules/i18n/ui/i18n";
import { activeCall, handedToAppAt, joinCall, serverActiveCall, subscribeActiveCall } from "./call-store";
import "@/modules/calls/ui/call-button.css";

const REFRESH_MS = 60_000;
// Dismissed bars, by call, for as long as this page lives.
const dismissed = new Set<string>();

export function OtherDeviceCall({ workspaceId, self }: { workspaceId: string; self: { id: string; name: string } }) {
  const t = useT();
  const shown = moduleShownIn(useHiddenModules(), "calls");
  const [calls, setCalls] = useState<MyCall[]>([]);
  const [, setDismissals] = useState(0);
  const active = useSyncExternalStore(subscribeActiveCall, activeCall, serverActiveCall);
  const ownKey = active?.key ?? null;
  // The call this tab just left or closed: not "another device's" until the
  // list was asked for again (the server may not have heard the leave yet).
  const [skip, setSkip] = useState<string | null>(null);
  const lastOwn = useRef<string | null>(null);
  const load = useCallback(() => {
    if (document.visibilityState === "hidden") return;
    api<{ calls: MyCall[] }>(`/api/calls/mine?workspace=${encodeURIComponent(workspaceId)}`).then(
      (answer) => {
        setCalls(Array.isArray(answer.calls) ? answer.calls : []);
        setSkip(null);
      },
      (cause: unknown) => console.warn("Calls on other devices failed", cause),
    );
  }, [workspaceId]);
  useSubscription(() => {
    const before = lastOwn.current;
    lastOwn.current = ownKey;
    if (!before || before === ownKey) return () => {};
    setSkip(before);
    const later = window.setTimeout(load, 1500);
    return () => window.clearTimeout(later);
  }, [ownKey, load]);
  useSubscription(() => {
    if (!shown) return () => {};
    let soon = 0;
    load();
    const changed = () => {
      window.clearTimeout(soon);
      soon = window.setTimeout(load, 800);
    };
    const visible = () => document.visibilityState === "visible" && load();
    window.addEventListener("flowplan:calls-changed", changed);
    document.addEventListener("visibilitychange", visible);
    return () => {
      window.clearTimeout(soon);
      window.removeEventListener("flowplan:calls-changed", changed);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [shown, load]);
  const call = shown ? otherDeviceCall(calls, ownKey, dismissed, handedToAppAt, skip) : null;
  const showing = !!call;
  useSubscription(() => {
    if (!showing) return () => {};
    const timer = window.setInterval(load, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [showing, load]);
  if (!call) return null;
  const title = call.title || (call.context.kind === "meeting" ? t("Meeting", "Meeting") : call.context.kind === "page" ? t("Seite ohne Titel", "Untitled page") : t("Unterhaltung", "Conversation"));
  return (
    <div className="other-device-call flex items-center gap-2.5 border-b border-border bg-blue-light py-1.5 pr-2.5 pl-4 text-sm text-foreground print:hidden" role="status">
      <span className="call-running-dot flex-none" aria-hidden />
      <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <strong>{t("Du bist in einem Anruf auf einem anderen Gerät", "You are in a call on another device")}</strong>
        <span className="max-w-full min-w-0 truncate text-muted-foreground">{title}</span>
      </span>
      <button type="button" className="button compact primary flex-none" onClick={() => joinCall(call.context, self, undefined, undefined, { check: true }).catch(reportError)}>
        <PhoneCall size={14} aria-hidden /> {t("Hier beitreten", "Join here")}
      </button>
      <button
        type="button"
        className="inline-grid size-6 flex-none cursor-pointer place-items-center rounded-[0.375rem] [border:0] bg-transparent p-0 text-muted-foreground hover-any:bg-hover"
        aria-label={t("Hinweis ausblenden", "Hide notice")}
        title={t("Hinweis ausblenden", "Hide notice")}
        onClick={() => {
          dismissed.add(call.call);
          setDismissals((n) => n + 1);
        }}
      >
        <X size={14} aria-hidden />
      </button>
    </div>
  );
}
