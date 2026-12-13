"use client";
// The call of a page in its header (#952): "Anruf starten" for those who
// may start one, "Anruf läuft · 3 – Beitreten" for everyone who opens the
// page while one runs, "Im Anruf" while this tab is in it. Only when the
// feature "calls" is on (moduleShownIn, modules/instance/feature-modules.ts) – a workspace
// has it once its owners switched it on. The live signal's "calls" part
// (modules/ui/ui/use-workspace-signals.ts) tells when to ask again.
import { useState, useSyncExternalStore } from "react";
import { PhoneCall } from "@phosphor-icons/react";
import { moduleShownIn } from "@/modules/instance/feature-modules";
import { useHiddenModules } from "@/modules/feature-modules/feature-modules-client";
import type { CallState } from "@/modules/calls/store";
import { api, showError } from "@/modules/ui/ui/ui";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useT } from "@/modules/i18n/ui/i18n";
import { activeCall, callKey, joinCall, serverActiveCall, showCall, subscribeActiveCall } from "./call-store";
import "@/modules/calls/ui/call-button.css";

const REFRESH_MS = 60_000;

export function CallButton({ pageId, self }: { pageId: string; self: { id: string; name: string } }) {
  const t = useT();
  const shown = moduleShownIn(useHiddenModules(), "calls");
  const [state, setState] = useState<CallState | null>(null);
  const active = useSyncExternalStore(subscribeActiveCall, activeCall, serverActiveCall);
  const key = callKey({ kind: "page", id: pageId });
  const mine = active?.key === key;
  useSubscription(() => {
    if (!shown) return () => {};
    let live = true;
    let latest = 0;
    const load = () => {
      const request = ++latest;
      const current = () => live && request === latest && (activeCall()?.key === key) === mine;
      api<CallState>(`/api/calls/state?kind=page&id=${encodeURIComponent(pageId)}`)
        .then((s) => current() && setState(s))
        .catch(() => current() && setState(null));
    };
    load();
    const changed = (e: Event) => {
      const keys = "detail" in e ? e.detail : null;
      if (!keys || (Array.isArray(keys) && keys.includes(key))) load();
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
      <button type="button" className="call-running inline-flex items-center gap-fixed-6 h-fixed-30 py-0 pr-fixed-10 pl-fixed-8 whitespace-nowrap mine" onClick={() => showCall(true)} title={t("Zum Anruf", "Go to the call")}>
        <span className="call-running-dot w-fixed-8 h-fixed-8 rounded-[50%]" aria-hidden />
        <span>{t("Im Anruf", "In the call")}</span>
      </button>
    );
  if (state.call)
    return (
      <button
        type="button"
        className="call-running inline-flex items-center gap-fixed-6 h-fixed-30 py-0 pr-fixed-10 pl-fixed-8 whitespace-nowrap"
        onClick={() => joinCall({ kind: "page", id: pageId }, self, undefined, undefined, { check: true }).catch(() => showError("unknown"))}
        title={state.call.people.map((p) => p.name).join(", ")}
        aria-label={t("Anruf läuft – beitreten", "Call running – join")}
      >
        <span className="call-running-dot w-fixed-8 h-fixed-8 rounded-[50%]" aria-hidden />
        <span className="max-phone:hidden">{t(`Anruf läuft · ${people}`, `Call running · ${people}`)}</span>
        <span className="font-semibold">{t("Beitreten", "Join")}</span>
      </button>
    );
  if (state.right !== "speak") return null;
  return (
    <button
      type="button"
      className="icon-button topbar-phone-hidden call-start"
      title={t("Anruf starten", "Start a call")}
      aria-label={t("Anruf starten", "Start a call")}
      onClick={() => joinCall({ kind: "page", id: pageId }, self, undefined, undefined, { check: true }).catch(() => showError("unknown"))}
    >
      <PhoneCall size={20} />
    </button>
  );
}
