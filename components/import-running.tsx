"use client";

// Another import of the person that still runs (#1819), shown by the import
// assistant instead of "An import is already running": how far it is, and
// cancelling while it only reads. Its window may be long closed, or have
// lost the connection. The new import starts only when the person says so.
import "@/app/import-running.css";
import { useEffect, useRef, useState } from "react";
import { useT } from "./i18n";
import { cancelImport, ImportCancelled, waitForJob, type JobState, type JobStep, type RunningJob } from "./import-client";

// `waiting`: no answer from the server, the next try follows. `stopping`:
// cancelled, what is under way comes to its end.
export type Progress = { phase: "upload" | "work"; share: number | null; step?: JobStep; done?: number; total?: number; waiting?: boolean; stopping?: boolean };

export function ProgressLine({ progress }: { progress: Progress }) {
  const t = useT();
  const percent = Math.round((progress.share || 0) * 100);
  const step = progress.step;
  const noConnection = progress.waiting && t("Keine Verbindung zum Server. Der Import versucht es weiter.", "No connection to the server. The import keeps trying.");
  const text =
    noConnection ||
    (progress.total !== undefined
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
                : step.phase === "files"
                  ? t(`Datei ${step.done} von ${step.total} wird gespeichert … ${percent} %`, `Saving file ${step.done} of ${step.total} … ${percent} %`)
                  : t(`Seite ${step.done} von ${step.total} wird gespeichert … ${percent} %`, `Saving page ${step.done} of ${step.total} … ${percent} %`)
          : progress.share
            ? t(`Wird verarbeitet … ${percent} %`, `Processing … ${percent} %`)
            : t("Wird verarbeitet …", "Processing …"));
  return (
    <div className="import-wizard-progress">
      <progress max={1} value={progress.share ?? undefined} aria-label={t("Fortschritt", "Progress")} />
      <span>{text}</span>
      {/* Only the phase is read out, not every page and percent. */}
      <span className="sr-only" role="status">
        {noConnection || (progress.phase === "upload" ? t("Wird hochgeladen …", "Uploading …") : t("Wird verarbeitet …", "Processing …"))}
      </span>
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
  const ended = useRef(onEnded);
  useEffect(() => {
    ended.current = onEnded;
  });
  useEffect(() => {
    let gone = false;
    const finish = (how: "done" | "failed" | "cancelled", text = "") => {
      if (gone) return;
      setEnd(how);
      setProblem(text);
      ended.current();
    };
    waitForJob(
      running.job,
      (share, step, next) => {
        if (gone) return;
        setProgress({ share, step });
        setState(next || {});
      },
      () => gone,
    ).then(
      () => finish("done"),
      (error) => (error instanceof ImportCancelled ? finish("cancelled") : finish("failed", (error as Error).message === "network" ? t("Keine Verbindung zum Server.", "No connection to the server.") : (error as Error).message)),
    );
    return () => {
      gone = true;
    };
  }, [running.job]); // eslint-disable-line react-hooks/exhaustive-deps
  const cancel = async () => {
    setAsked(true);
    setProblem("");
    try {
      if (!(await cancelImport(running.job))) setAsked(false);
    } catch (error) {
      setAsked(false);
      setProblem((error as Error).message);
    }
  };
  if (end)
    return (
      <div className="import-wizard-busy" role="status">
        <p>
          {end === "done"
            ? t(`Der andere Import („${running.label}“) ist fertig. Du kannst jetzt weitermachen.`, `The other import (“${running.label}”) has finished. You can go on now.`)
            : end === "cancelled"
              ? t(`Der andere Import („${running.label}“) wurde abgebrochen, es wurde nichts erstellt. Du kannst jetzt weitermachen.`, `The other import (“${running.label}”) was cancelled, nothing was created. You can go on now.`)
              : t(`Der andere Import („${running.label}“) ist fehlgeschlagen. Du kannst jetzt weitermachen.`, `The other import (“${running.label}”) failed. You can go on now.`)}
        </p>
        {problem && <p className="muted">{problem}</p>}
      </div>
    );
  const stopping = asked || !!state.cancelling;
  return (
    <div className="import-wizard-busy">
      <p>{t(`Es läuft noch ein Import: „${running.label}“. Dein neuer kann starten, sobald er fertig ist.`, `Another import is still running: “${running.label}”. Yours can start as soon as it has finished.`)}</p>
      <div className="import-wizard-running">
        <ProgressLine progress={{ phase: "work", ...progress }} />
        {(state.cancellable || stopping) && (
          <button type="button" className="button compact" disabled={stopping} onClick={() => void cancel()}>
            {stopping ? t("Wird abgebrochen …", "Cancelling …") : t("Import abbrechen", "Cancel import")}
          </button>
        )}
      </div>
      {problem && (
        <p className="step-dialog-failed" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}
