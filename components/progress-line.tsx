"use client";
// The thin line at the top edge while something a press asked for still
// loads and nothing else shows it (lib/pending-work.ts): one for the whole
// app, in the shell. It comes only when the wait is longer than a moment and
// goes at once when it ends (app/progress-line.css).
import { useEffect, useSyncExternalStore } from "react";
import { subscribeWork, watchPresses, workShown } from "@/lib/pending-work";
import { useT } from "./i18n";

const nowhere = () => false;

export function ProgressLine() {
  const t = useT();
  const shown = useSyncExternalStore(subscribeWork, workShown, nowhere);
  useEffect(watchPresses, []);
  return shown ? (
    <div className="progress-line" role="progressbar" aria-label={t("Wird geladen …", "Loading …")}>
      <span />
    </div>
  ) : null;
}
