"use client";
// "Du bist in einem Anruf auf einem anderen Gerät" (#1126): while the
// signed-in person is in a call on another device – a phone, the desktop
// app, another browser – a small bar at the top of the app names the call
// and offers "Hier beitreten": the same join as everywhere (components/
// calls/call-store.ts joinCall with the device check; the call screen then
// asks whether to add this device or move the call here). Hidden while this
// tab is in that call itself (or handed it to the iPhone/Android app's
// native call layer, or was reloaded while it joined: ./call-place.ts), and
// for a call the person dismissed it for.
//
// The list comes from GET /api/calls/mine – only the person's own calls
// whose context still lets them in (lib/calls/store.ts myCalls) – asked for
// once, again when the live signal's "calls" part names a context
// (components/use-workspace-signals.ts; the person's own join or leave on
// the other device is one), when the tab is shown again, and every minute
// while the bar shows (a device that vanished drops out without a signal).
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { PhoneCall, X } from "@phosphor-icons/react";
import type { MyCall } from "@/lib/calls/store";
import { otherDeviceCall } from "@/lib/calls/other-device";
import { moduleShownIn } from "@/lib/feature-modules";
import { useHiddenModules } from "@/lib/feature-modules-client";
import { api } from "../ui";
import { useT } from "../i18n";
import { leftByReload, placeOf } from "./call-place";
import { activeCall, handedToAppAt, joinCall, serverActiveCall, subscribeActiveCall } from "./call-store";
import "@/app/call-button.css";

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
  // The call whose place on the server may be this tab's own, from before it
  // was reloaded; the list is asked for again once that is over.
  const [reloaded, setReloaded] = useState<string | null>(null);
  const load = useCallback(() => {
    if (document.visibilityState === "hidden") return;
    api<{ calls: MyCall[] }>(`/api/calls/mine?workspace=${encodeURIComponent(workspaceId)}`).then(
      (answer) => {
        const list = Array.isArray(answer.calls) ? answer.calls : [];
        setCalls(list);
        setReloaded(list.find((c) => leftByReload(placeOf(c.context, self.id)))?.key ?? null);
        setSkip(null);
      },
      () => {},
    );
  }, [workspaceId, self.id]);
  useEffect(() => {
    const before = lastOwn.current;
    lastOwn.current = ownKey;
    if (before && before !== ownKey) {
      setSkip(before);
      const later = window.setTimeout(load, 1500);
      return () => window.clearTimeout(later);
    }
  }, [ownKey, load]);
  useEffect(() => {
    if (!shown) return;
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
  const call = shown ? otherDeviceCall(calls.filter((c) => c.key !== reloaded), ownKey, dismissed, handedToAppAt, skip) : null;
  const showing = !!call || !!reloaded;
  useEffect(() => {
    if (!showing) return;
    const timer = window.setInterval(load, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [showing, load]);
  if (!call) return null;
  const title = call.title || (call.context.kind === "meeting" ? t("Meeting", "Meeting") : call.context.kind === "page" ? t("Seite ohne Titel", "Untitled page") : t("Unterhaltung", "Conversation"));
  return (
    <div className="other-device-call" role="status">
      <span className="call-running-dot" aria-hidden />
      <span className="other-device-call-text">
        <strong>{t("Du bist in einem Anruf auf einem anderen Gerät", "You are in a call on another device")}</strong>
        <span className="other-device-call-title">{title}</span>
      </span>
      <button type="button" className="button compact primary" onClick={() => void joinCall(call.context, self, undefined, undefined, { check: true })}>
        <PhoneCall size={14} aria-hidden /> {t("Hier beitreten", "Join here")}
      </button>
      <button
        type="button"
        className="other-device-call-close"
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
