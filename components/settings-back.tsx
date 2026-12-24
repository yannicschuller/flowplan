"use client";
// Where the settings' one back arrow leads (lib/settings-back.ts) and how
// that place reads: in the phone's top bar (components/workspace-app.tsx),
// and in a section's own bar where the settings are narrow without being a
// phone (a tablet with the sidebar open).
import { useCallback, useEffect, useState } from "react";
import { goToStep } from "@/lib/history-nav";
import { settingsBackTarget } from "@/lib/settings-back";
import { useHistorySteps, type HistoryBack } from "./history-buttons";

export function useSettingsBack(describe: (hash: string) => { title: string }): HistoryBack {
  const { current, back } = useHistorySteps();
  // Until the history is followed (the first paint), the address itself.
  const [address, setAddress] = useState("settings");
  useEffect(() => setAddress(location.hash.slice(1) || "home"), [current]);
  const { hash, step } = settingsBackTarget(current ?? address, back);
  const go = useCallback(() => {
    if (step) goToStep(step);
    else location.hash = hash;
  }, [hash, step]);
  return { title: describe(hash).title, go };
}
