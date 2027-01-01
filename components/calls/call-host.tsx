"use client";
// Where the call of this tab lives (#952), mounted once by the workspace
// (components/workspace-app.tsx): the call screen – docked beside the page
// or, when the column is needed for something else or the person goes on to
// other pages, a small bar – loaded with the first call; and an incoming
// ring (the live signal's "ring", lib/workspace-live.ts) with "Ablehnen" and
// "Annehmen" – gone on every tab and device once the person joined the call
// on one of them (the live signal's "ring-stop") – ringing with the
// person's notification sound (the bell when
// it is off) – silent when they do not want to be disturbed now (`quiet`,
// lib/chat-presence.ts). A conversation's call (#951) opens the
// conversation beside it. Two shortcuts answer a ring from anywhere, also
// while writing (#2099, lib/calls/ring-keys.ts); the buttons name them where
// a keyboard is.
import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { PhoneCall } from "@phosphor-icons/react";
import { moduleShownIn } from "@/lib/feature-modules";
import { useHiddenModules } from "@/lib/feature-modules-client";
import { answerRing, holdRing } from "@/lib/calls/ring-keys";
import type { CallContextKind } from "@/lib/calls/rights";
import { markFocus, returnFocus } from "../dialog-focus";
import { useT } from "../i18n";
import { loadView } from "../load-view";
import { activeCall, joinCall, serverActiveCall, subscribeActiveCall } from "./call-store";
import { announce } from "@/lib/announce";
import { useKeyboardHints } from "@/lib/keyboard-hints";
import { matchAction } from "@/lib/keymap";
import { desktopApp } from "@/lib/native-app";
import { notificationSound, playNotificationSound } from "@/lib/notification-sound-client";
import "@/app/call-button.css";

const CallScreen = dynamic(() => loadView(() => import("./call-panel").then((m) => ({ default: m.CallScreen }))), { ssr: false });

type Ring = { call: string; context: string; by: string; at: number; quiet?: boolean };
const RING_MS = 30_000;
const RING_EVERY_MS = 3_000;

// `onAccept`: what covers the workspace goes before the call opens (the own
// full-screen presentation, where the card is only heard).
export function CallHost({ self, onAccept }: { self: { id: string; name: string; admin?: boolean }; onAccept?: () => void }) {
  const t = useT();
  const active = useSyncExternalStore(subscribeActiveCall, activeCall, serverActiveCall);
  const shown = moduleShownIn(useHiddenModules(), "calls");
  const [ring, setRing] = useState<Ring | null>(null);
  // Declined, answered elsewhere or over: whoever moved into the card is back
  // at their place afterwards.
  const card = useRef<HTMLDivElement>(null);
  const endRing = useCallback(() => {
    const el = card.current;
    const mark = el?.contains(document.activeElement) ? markFocus(el) : null;
    setRing(null);
    if (mark) requestAnimationFrame(() => returnFocus(mark, el));
  }, []);
  const ringRef = useRef(ring);
  ringRef.current = ring;
  // A page's call: the page opens beside it; a conversation's call: the
  // conversation.
  const accept = useCallback(() => {
    const [k, i] = ringRef.current?.context.split(":") ?? [];
    setRing(null);
    onAccept?.();
    if (k === "page") window.location.hash = `page=${i}`;
    else if (k === "channel" || k === "direct") window.location.hash = `chat/${i}`;
    if (k && i) void joinCall({ kind: k as CallContextKind, id: i }, self);
  }, [self, onAccept]);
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
      if (typeof call !== "string") return;
      if (ringRef.current?.call === call) endRing();
      // Not drawn yet.
      else setRing((current) => (current?.call === call ? null : current));
    };
    window.addEventListener("flowplan:call-ring", heard);
    window.addEventListener("flowplan:call-ring-stop", stopped);
    return () => {
      window.removeEventListener("flowplan:call-ring", heard);
      window.removeEventListener("flowplan:call-ring-stop", stopped);
    };
  }, [endRing]);
  // Accept / Decline from the desktop app's notification: JSON text { call, accept }.
  useEffect(() => {
    const answered = (e: Event) => {
      let answer: { call?: unknown; accept?: unknown } | null = null;
      try {
        answer = JSON.parse(String((e as CustomEvent<string>).detail));
      } catch {}
      const current = ringRef.current;
      if (!answer || !current || answer.call !== current.call) return;
      if (answer.accept === true) accept();
      else setRing(null);
    };
    window.addEventListener("flowplan:call-answer", answered);
    return () => window.removeEventListener("flowplan:call-answer", answered);
  }, [accept]);
  useEffect(() => {
    if (!ring) return;
    const timer = window.setTimeout(endRing, RING_MS);
    return () => window.clearTimeout(timer);
  }, [ring, endRing]);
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
  // The keys for it, only while it rings. Heard before anything else, so they
  // work from the editor, a whiteboard, a dialog or a presentation alike.
  // Keys without a modifier and sequences, which somebody may have chosen,
  // come through the workspace's handler, which knows about typing.
  const rings = !!ringing;
  useEffect(() => {
    if (!rings) return;
    const release = holdRing((accepted) => {
      if (accepted) return accept();
      endRing();
      // Away from the card, which just vanishes; near what has the focus,
      // since an open dialog hides everything else.
      announce(t("Anruf abgelehnt.", "Call declined."), document.activeElement);
    });
    const key = (e: KeyboardEvent) => {
      // A new combination being recorded takes every key
      // (components/keyboard-shortcuts.tsx): heard here first it still
      // records, heard there first it has taken this one and is done.
      if (e.defaultPrevented || e.repeat || e.isComposing || document.querySelector(".shortcut-recording")) return;
      const action = matchAction(e, true);
      if (!action || !answerRing(action)) return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", key, true);
    return () => {
      release();
      window.removeEventListener("keydown", key, true);
    };
  }, [rings, accept, endRing, t]);
  const keyHints = useKeyboardHints();
  const declineKeys = keyHints.action("callDecline"),
    acceptKeys = keyHints.action("callAccept");
  return (
    <>
      {active && <CallScreen key={active.key} self={self} />}
      {ringing && (
        <div
          ref={card}
          className={`call-ring${declineKeys || acceptKeys ? " with-keys" : ""}`}
          role="alert"
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.preventDefault();
            e.stopPropagation();
            endRing();
          }}
        >
          <PhoneCall size={20} aria-hidden />
          <span className="call-ring-text">
            {t(`${ring.by} ruft dich an.`, `${ring.by} is calling you.`)}
            {ring.quiet && <small className="muted"> {t("(lautlos – bitte nicht stören)", "(silent – do not disturb)")}</small>}
          </span>
          <button type="button" className="button compact" aria-keyshortcuts={keyHints.ariaAction("callDecline")} onClick={endRing}>
            {t("Ablehnen", "Decline")}
            {declineKeys && (
              <kbd className="button-kbd" aria-hidden>
                {declineKeys}
              </kbd>
            )}
          </button>
          <button type="button" className="button compact primary" aria-keyshortcuts={keyHints.ariaAction("callAccept")} onClick={accept}>
            {t("Annehmen", "Accept")}
            {acceptKeys && (
              <kbd className="button-kbd" aria-hidden>
                {acceptKeys}
              </kbd>
            )}
          </button>
        </div>
      )}
    </>
  );
}
