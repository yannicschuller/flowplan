"use client";
// Where the call of this tab lives (#952), mounted once by the workspace
// (modules/app-shell/ui/workspace-app.tsx): the call screen – docked beside the page
// or, when the column is needed for something else or the person goes on to
// other pages, a small bar – loaded with the first call; and an incoming
// ring (the live signal's "ring", modules/workspaces/workspace-live.ts) with "Ablehnen" and
// "Annehmen" – gone on every tab and device once the person joined the call
// on one of them (the live signal's "ring-stop") – ringing with the
// person's notification sound (the bell when
// it is off) – silent when they do not want to be disturbed now (`quiet`,
// modules/chat/chat-presence.ts). A conversation's call (#951) opens the
// conversation beside it.
import dynamic from "@/modules/ui/ui/lazy-view";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { PhoneCall } from "@phosphor-icons/react";
import { moduleShownIn } from "@/modules/instance/feature-modules";
import { useHiddenModules } from "@/modules/feature-modules/feature-modules-client";
import type { CallContextKind } from "@/modules/calls/rights";
import { useT } from "@/modules/i18n/ui/i18n";
import { loadView } from "@/modules/ui/ui/view-fallback";
import { activeCall, joinCall, serverActiveCall, subscribeActiveCall } from "./call-store";
import { desktopApp } from "@/modules/ui/native-app";
import { notificationSound, playNotificationSound } from "@/modules/notifications/notification-sound-client";
import "@/modules/calls/ui/call-button.css";

const CallScreen = dynamic(() => loadView(() => import("./call-panel").then((m) => ({ default: m.CallScreen }))), { ssr: false });

type Ring = { call: string; context: string; by: string; at: number; quiet?: boolean };
const RING_MS = 30_000;
const RING_EVERY_MS = 3_000;

export function CallHost({ self }: { self: { id: string; name: string; admin?: boolean } }) {
  const t = useT();
  const active = useSyncExternalStore(subscribeActiveCall, activeCall, serverActiveCall);
  const shown = moduleShownIn(useHiddenModules(), "calls");
  const [ring, setRing] = useState<Ring | null>(null);
  useEffect(() => {
    const heard = (e: Event) => {
      const r = (e as CustomEvent<Ring>).detail;
      if (r && typeof r.context === "string") {
        setRing(r);
        // The desktop app (#955): a system notification with Accept / Decline
        // while its window is not in front.
        try {
          desktopApp()?.callRing?.(JSON.stringify({ call: r.call, context: r.context, by: r.by, at: r.at, quiet: !!r.quiet }));
        } catch {}
      }
    };
    // Answered on another device (or tab): the ring stops here.
    const stopped = (e: Event) => {
      const call = (e as CustomEvent<{ call?: unknown }>).detail?.call;
      if (typeof call === "string") setRing((current) => (current?.call === call ? null : current));
    };
    window.addEventListener("flowplan:call-ring", heard);
    window.addEventListener("flowplan:call-ring-stop", stopped);
    return () => {
      window.removeEventListener("flowplan:call-ring", heard);
      window.removeEventListener("flowplan:call-ring-stop", stopped);
    };
  }, []);
  // Accept / Decline from the desktop app's notification: JSON text { call, accept }.
  const ringRef = useRef(ring);
  ringRef.current = ring;
  useEffect(() => {
    const answered = (e: Event) => {
      let answer: { call?: unknown; accept?: unknown } | null = null;
      try {
        answer = JSON.parse(String((e as CustomEvent<string>).detail));
      } catch {}
      const current = ringRef.current;
      if (!answer || !current || answer.call !== current.call) return;
      setRing(null);
      if (answer.accept !== true) return;
      const [k, i] = current.context.split(":");
      if (k === "page") window.location.hash = `page=${i}`;
      else if (k === "channel" || k === "direct") window.location.hash = `chat/${i}`;
      if (k && i) void joinCall({ kind: k as CallContextKind, id: i }, self);
    };
    window.addEventListener("flowplan:call-answer", answered);
    return () => window.removeEventListener("flowplan:call-answer", answered);
  }, [self]);
  useEffect(() => {
    if (!ring) return;
    const timer = window.setTimeout(() => setRing(null), RING_MS);
    return () => window.clearTimeout(timer);
  }, [ring]);
  const [kind, id] = ring?.context.split(":") ?? [];
  const ringing = shown && ring && kind && id && active?.key !== ring.context;
  // The ring's sound, again every few seconds – never when quiet.
  const audible = !!ringing && !ring?.quiet;
  useEffect(() => {
    if (!audible) return;
    const chosen = notificationSound();
    const sound = chosen === "off" ? "bell" : chosen;
    playNotificationSound(sound);
    const timer = window.setInterval(() => playNotificationSound(sound), RING_EVERY_MS);
    return () => window.clearInterval(timer);
  }, [audible, ring?.call]);
  return (
    <>
      {active && <CallScreen key={active.key} self={self} />}
      {ringing && (
        <div className="position-fixed right-4 bottom-4 z-(--z-toast) flex max-w-[min(26.25rem,calc(100vw-2rem))] items-center gap-2.5 rounded-md border border-border bg-popover px-3.5 py-3 text-foreground shadow-raised" role="alert">
          <PhoneCall size={20} aria-hidden />
          <span className="min-w-0 flex-1">
            {t(`${ring.by} ruft dich an.`, `${ring.by} is calling you.`)}
            {ring.quiet && <small className="muted"> {t("(lautlos – bitte nicht stören)", "(silent – do not disturb)")}</small>}
          </span>
          <button type="button" className="button compact" onClick={() => setRing(null)}>
            {t("Ablehnen", "Decline")}
          </button>
          <button
            type="button"
            className="button compact primary"
            onClick={() => {
              setRing(null);
              // A page's call: the page opens beside it; a conversation's
              // call: the conversation.
              if (kind === "page") window.location.hash = `page=${id}`;
              else if (kind === "channel" || kind === "direct") window.location.hash = `chat/${id}`;
              void joinCall({ kind: kind as CallContextKind, id }, self);
            }}
          >
            {t("Annehmen", "Accept")}
          </button>
        </div>
      )}
    </>
  );
}
