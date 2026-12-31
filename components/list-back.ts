"use client";
// The top bar's arrow on phones while a mail or a meeting is open
// (lib/list-back.ts): to its list.
import { useMemo } from "react";
import { goToStep, replaceHash } from "@/lib/history-nav";
import { listBackTarget } from "@/lib/list-back";
import { noteViewDirection } from "@/lib/view-direction";
import { useHistorySteps, type HistoryBack } from "./history-buttons";
import { useT } from "./i18n";

export function useListBack(): HistoryBack | undefined {
  const t = useT();
  const { current, back } = useHistorySteps();
  return useMemo(() => {
    const target = listBackTarget(current, back);
    if (!target) return undefined;
    const go = () => {
      noteViewDirection("back");
      if (target.step) goToStep(target.step);
      else replaceHash(`#${target.hash}`);
    };
    return { label: t("Zurück zur Liste", "Back to the list"), go };
  }, [current, back, t]);
}
