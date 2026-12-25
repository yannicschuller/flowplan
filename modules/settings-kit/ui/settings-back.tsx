"use client";
// Where the settings' one back arrow leads (modules/settings-kit/settings-back.ts) and how
// that place reads: in the phone's top bar (modules/app-shell/ui/breadcrumb-bar.tsx),
// and in a section's own bar where the settings are narrow without being a
// phone (a tablet with the sidebar open).
import { useCallback, useSyncExternalStore } from "react";
import { goToStep } from "@/modules/settings-kit/history-nav";
import { settingsBackTarget } from "@/modules/settings-kit/settings-back";
import { useHistorySteps, type HistoryBack } from "./history-buttons";

const subscribeAddress = (listener: () => void) => {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
};
const currentAddress = () => location.hash.slice(1) || "home";

export function useSettingsBack(describe: (hash: string) => { title: string }): HistoryBack {
  const { current, back } = useHistorySteps();
  // Until the history is followed (the first paint), the address itself.
  const address = useSyncExternalStore(subscribeAddress, currentAddress, () => "settings");
  const { hash, step } = settingsBackTarget(current ?? address, back);
  const go = useCallback(() => {
    if (step) goToStep(step);
    else location.hash = hash;
  }, [hash, step]);
  return { title: describe(hash).title, go };
}
