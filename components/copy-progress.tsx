"use client";
// How far the copy of a space is, in its dialog (components/space-manager.tsx).
import "@/app/import-running.css";
import { copyStepText, type CopyStage } from "./copy-run";
import { useT } from "./i18n";

export function CopyProgress({ stage }: { stage: CopyStage }) {
  const t = useT();
  const phase = stage.cancelling ? t("Wird abgebrochen …", "Cancelling …") : t("Wird dupliziert …", "Duplicating …");
  const step = stage.cancelling ? undefined : copyStepText(stage);
  return (
    <div className="import-wizard-progress">
      <progress max={1} value={stage.share ?? undefined} aria-label={t("Fortschritt", "Progress")} />
      <span aria-hidden="true">{step && stage.share ? `${step} · ${Math.round(stage.share * 100)} %` : (step ?? phase)}</span>
      {/* Only the phase is read out, not every page. */}
      <span className="sr-only" role="status">
        {phase}
      </span>
    </div>
  );
}
