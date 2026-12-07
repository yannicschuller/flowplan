"use client";
// Where the call of this tab lives (#952), mounted once by the workspace
// (components/workspace-app.tsx): the call screen – docked beside the page
// or, when the column is needed for something else or the person goes on to
// other pages, a small bar – loaded with the first call; and an incoming
// ring (the live signal's "ring", lib/workspace-live.ts) with "Beitreten".
import dynamic from "next/dynamic";
import { useEffect, useState, useSyncExternalStore } from "react";
import { PhoneCall } from "@phosphor-icons/react";
import { moduleShownIn } from "@/lib/feature-modules";
import { useHiddenModules } from "@/lib/feature-modules-client";
import type { CallContextKind } from "@/lib/calls/rights";
import { useT } from "../i18n";
import { loadView } from "../view-fallback";
import { activeCall, joinCall, serverActiveCall, subscribeActiveCall } from "./call-store";
import "@/app/call-button.css";

const CallScreen = dynamic(() => loadView(() => import("./call-panel").then((m) => ({ default: m.CallScreen }))), { ssr: false });

type Ring = { call: string; context: string; by: string; at: number };
const RING_MS = 30_000;

export function CallHost({ self }: { self: { id: string; name: string; admin?: boolean } }) {
  const t = useT();
  const active = useSyncExternalStore(subscribeActiveCall, activeCall, serverActiveCall);
  const shown = moduleShownIn(useHiddenModules(), "calls");
  const [ring, setRing] = useState<Ring | null>(null);
  useEffect(() => {
    const heard = (e: Event) => {
      const r = (e as CustomEvent<Ring>).detail;
      if (r && typeof r.context === "string") setRing(r);
    };
    window.addEventListener("flowplan:call-ring", heard);
    return () => window.removeEventListener("flowplan:call-ring", heard);
  }, []);
  useEffect(() => {
    if (!ring) return;
    const timer = window.setTimeout(() => setRing(null), RING_MS);
    return () => window.clearTimeout(timer);
  }, [ring]);
  const [kind, id] = ring?.context.split(":") ?? [];
  const ringing = shown && ring && kind && id && active?.key !== ring.context;
  return (
    <>
      {active && <CallScreen key={active.key} self={self} />}
      {ringing && (
        <div className="call-ring" role="alert">
          <PhoneCall size={20} aria-hidden />
          <span className="call-ring-text">{t(`${ring.by} ruft dich an.`, `${ring.by} is calling you.`)}</span>
          <button type="button" className="button compact" onClick={() => setRing(null)}>
            {t("Ablehnen", "Decline")}
          </button>
          <button
            type="button"
            className="button compact primary"
            onClick={() => {
              setRing(null);
              // A page's call: the page opens beside it.
              if (kind === "page") window.location.hash = `page=${id}`;
              void joinCall({ kind: kind as CallContextKind, id }, self);
            }}
          >
            {t("Beitreten", "Join")}
          </button>
        </div>
      )}
    </>
  );
}
