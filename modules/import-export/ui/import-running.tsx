"use client";

// Another import of the person that still runs (#1819), shown by the import
// assistant instead of "An import is already running": how far it is, and
// cancelling while it only reads. Its window may be long closed, or have
// lost the connection. The new import starts only when the person says so.
import { useEffectEvent, useState } from "react";
import { useT } from "@/modules/i18n/ui/i18n";
import { useSubscription } from "@/modules/ui/ui/effects";
import { importClientFailure, importMessage } from "./action-error";
import { cancelImport, ImportCancelled, waitForJob, type JobState, type JobStep, type RunningJob } from "@/modules/files/ui/import-client";

export type Progress = { phase: "upload" | "work"; share: number | null; step?: JobStep; done?: number; total?: number };

export function ProgressLine({ progress }: { progress: Progress }) {
  const t = useT();
  const percent = Math.round((progress.share || 0) * 100);
  const step = progress.step;
  const text =
    progress.total !== undefined
      ? t(`Datei ${(progress.done || 0) + 1} von ${progress.total} …`, `File ${(progress.done || 0) + 1} of ${progress.total} …`)
      : progress.phase === "upload"
        ? progress.share === null
          ? t("Wird hochgeladen …", "Uploading …")
          : t(`Hochladen … ${percent} %`, `Uploading … ${percent} %`)
        : progress.share && step
          ? !step.done
            ? t(`Wird gespeichert … ${percent} %`, `Saving … ${percent} %`)
            : step.phase === "prepare"
              ? t(`Seite ${step.done} von ${step.total} wird vorbereitet … ${percent} %`, `Preparing page ${step.done} of ${step.total} … ${percent} %`)
              : step.phase === "create"
                ? t(`Seite ${step.done} von ${step.total} wird erstellt … ${percent} %`, `Creating page ${step.done} of ${step.total} … ${percent} %`)
                : t(`Seite ${step.done} von ${step.total} wird gespeichert … ${percent} %`, `Saving page ${step.done} of ${step.total} … ${percent} %`)
          : progress.share
            ? t(`Wird verarbeitet … ${percent} %`, `Processing … ${percent} %`)
            : t("Wird verarbeitet …", "Processing …");
  return (
    <div className="import-wizard-progress flex-[1_1_auto] display-grid gap-fixed-6 [font-size:var(--text-sm-plus)] text-secondary-text" role="status">
      <progress max={1} value={progress.share ?? undefined} />
      <span>{text}</span>
    </div>
  );
}

export function ImportRunning({ running, onEnded }: { running: RunningJob; onEnded: () => void }) {
  const t = useT();
  const [progress, setProgress] = useState<{ share: number | null; step?: JobStep }>({ share: null });
  const [state, setState] = useState<JobState>({});
  const [asked, setAsked] = useState(false);
  const [end, setEnd] = useState<"done" | "failed" | "cancelled" | null>(null);
  const [problem, setProblem] = useState("");
  const finish = (how: "done" | "failed" | "cancelled", cause?: unknown) => {
    setEnd(how);
    setProblem(how === "failed" ? importMessage(cause, null) : "");
    onEnded();
  };
  const watch = useEffectEvent((gone: () => boolean) => {
    waitForJob(
      running.job,
      (share, step, next) => {
        if (gone()) return;
        setProgress({ share, step });
        setState(next || {});
      },
      gone,
    ).catch(importClientFailure).then(
      () => !gone() && finish("done"),
      (error) => !gone() && finish(error instanceof ImportCancelled ? "cancelled" : "failed", error),
    );
  });
  useSubscription(() => {
    let gone = false;
    watch(() => gone);
    return () => {
      gone = true;
    };
  }, []);
  const cancel = async () => {
    setAsked(true);
    setProblem("");
    try {
      if (!(await cancelImport(running.job).catch(importClientFailure))) setAsked(false);
    } catch (error) {
      setAsked(false);
      setProblem(importMessage(error, null));
    }
  };
  if (end)
    return (
      <div className="import-wizard-busy display-grid gap-fixed-8" role="status">
        <p className="m-[0]">
          {end === "done"
            ? t(`Der andere Import („${running.label}“) ist fertig. Du kannst jetzt weitermachen.`, `The other import (“${running.label}”) has finished. You can go on now.`)
            : end === "cancelled"
              ? t(`Der andere Import („${running.label}“) wurde abgebrochen, es wurde nichts angelegt. Du kannst jetzt weitermachen.`, `The other import (“${running.label}”) was cancelled, nothing was created. You can go on now.`)
              : t(`Der andere Import („${running.label}“) ist fehlgeschlagen. Du kannst jetzt weitermachen.`, `The other import (“${running.label}”) failed. You can go on now.`)}
        </p>
        {problem && <p className="muted m-[0]">{problem}</p>}
      </div>
    );
  const stopping = asked || !!state.cancelling;
  return (
    <div className="import-wizard-busy display-grid gap-fixed-8">
      <p className="m-[0]">{t(`Es läuft noch ein Import: „${running.label}“. Dein neuer kann starten, sobald er fertig ist.`, `Another import is still running: “${running.label}”. Yours can start as soon as it has finished.`)}</p>
      <div className="import-wizard-running flex items-center gap-fixed-12">
        <ProgressLine progress={{ phase: "work", ...progress }} />
        {(state.cancellable || stopping) && (
          <button type="button" className="button compact" disabled={stopping} onClick={cancel}>
            {stopping ? t("Wird abgebrochen …", "Cancelling …") : t("Import abbrechen", "Cancel import")}
          </button>
        )}
      </div>
      {problem && (
        <p className="step-dialog-failed m-[0] p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] [background:var(--danger-soft)] text-danger [font-size:var(--text-sm-plus)]" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}
