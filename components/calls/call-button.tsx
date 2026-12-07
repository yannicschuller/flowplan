"use client";
// The call of a page in its header (#952): "Anruf starten" for those who
// may start one, "Anruf läuft · 3 – Beitreten" for everyone who opens the
// page while one runs, "Im Anruf" while this tab is in it. Only when the
// feature "calls" is on (moduleShownIn, lib/feature-modules.ts) – a workspace
// has it once its owners switched it on. The live signal's "calls" part
// (components/use-workspace-signals.ts) tells when to ask again.
import { useEffect, useState, useSyncExternalStore } from "react";
import { PhoneCall } from "@phosphor-icons/react";
import { moduleShownIn } from "@/lib/feature-modules";
import { useHiddenModules } from "@/lib/feature-modules-client";
import type { CallState } from "@/lib/calls/store";
import { api } from "../ui";
import { useT } from "../i18n";
import { activeCall, callKey, joinCall, serverActiveCall, showCall, subscribeActiveCall } from "./call-store";
import "@/app/call-button.css";

const REFRESH_MS = 60_000;

export function CallButton({ pageId, self }: { pageId: string; self: { id: string; name: string } }) {
  const t = useT();
  const shown = moduleShownIn(useHiddenModules(), "calls");
  const [state, setState] = useState<CallState | null>(null);
  const active = useSyncExternalStore(subscribeActiveCall, activeCall, serverActiveCall);
  const key = callKey({ kind: "page", id: pageId });
  const mine = active?.key === key;
  useEffect(() => {
    if (!shown) return;
    let live = true;
    const load = () =>
      api<CallState>(`/api/calls/state?kind=page&id=${encodeURIComponent(pageId)}`)
        .then((s) => live && setState(s))
        .catch(() => live && setState(null));
    void load();
    const changed = (e: Event) => {
      const keys = (e as CustomEvent<string[] | null>).detail;
      if (!keys || keys.includes(key)) void load();
    };
    window.addEventListener("flowplan:calls-changed", changed);
    const timer = window.setInterval(load, REFRESH_MS);
    return () => {
      live = false;
      window.removeEventListener("flowplan:calls-changed", changed);
      window.clearInterval(timer);
    };
  }, [shown, pageId, key, mine]);
  if (!shown || !state) return null;
  const people = state.call?.people.length ?? 0;
  if (mine)
    return (
      <button type="button" className="call-running mine" onClick={() => showCall(true)} title={t("Zum Anruf", "Go to the call")}>
        <span className="call-running-dot" aria-hidden />
        <span>{t("Im Anruf", "In the call")}</span>
      </button>
    );
  if (state.call)
    return (
      <button
        type="button"
        className="call-running"
        onClick={() => void joinCall({ kind: "page", id: pageId }, self, undefined, undefined, { check: true })}
        title={state.call.people.map((p) => p.name).join(", ")}
        aria-label={t("Anruf läuft – beitreten", "Call running – join")}
      >
        <span className="call-running-dot" aria-hidden />
        <span className="call-running-label">{t(`Anruf läuft · ${people}`, `Call running · ${people}`)}</span>
        <span className="call-running-join">{t("Beitreten", "Join")}</span>
      </button>
    );
  if (state.right !== "speak") return null;
  return (
    <button
      type="button"
      className="icon-button topbar-phone-hidden call-start"
      title={t("Anruf starten", "Start a call")}
      aria-label={t("Anruf starten", "Start a call")}
      onClick={() => void joinCall({ kind: "page", id: pageId }, self, undefined, undefined, { check: true })}
    >
      <PhoneCall size={20} />
    </button>
  );
}
