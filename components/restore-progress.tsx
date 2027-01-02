"use client";
// Restoring a backup from a file, in "Import & Export" (a workspace's
// archive) and in the administration (the whole instance): the upload's
// share with Cancel, then the server's work as a background job. Its state
// is kept outside the settings page (components/import-state.ts): an upload
// takes an hour at times and goes on while another page is open; what came
// of it is then a message.
import { useEffect, useRef } from "react";
import { startRestore } from "@/lib/restore-upload";
import { isCancelled, type Progress } from "@/lib/upload-progress";
import { useT } from "./i18n";
import { cancelImport, ImportCancelled, waitForJob, type JobState, type JobStep } from "./import-client";
import { ProgressLine } from "./import-running";
import { uploading, useImportState } from "./import-state";
import { bytes } from "./settings/admin/monitoring-format";
import { showToast } from "./toast";

type Stage = { upload: Progress } | ({ job: string | null; share: number | null; step?: JobStep } & JobState);
// What the upload of each place can be stopped with.
const uploads = new Map<string, AbortController>();

export function useRestore(key: string) {
  const t = useT();
  const [stage, setStage] = useImportState<Stage | null>(`restore:${key}`, null);
  const open = useRef(false);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  // Resolves with the job's result, or null when it was cancelled.
  const start = async <R,>(file: File, target: { url: string; fields: Record<string, string> }): Promise<R | null> => {
    const controller = new AbortController();
    uploads.set(key, controller);
    const sent = uploading();
    try {
      const job = await startRestore(t, file, {
        ...target,
        signal: controller.signal,
        // All of it is there: the server has it, cancelling the upload
        // would come too late.
        onProgress: (progress) => setStage(progress.total && progress.loaded >= progress.total ? { job: null, share: null } : { upload: progress }),
      });
      sent();
      return (await waitForJob(job, (share, step, state) => setStage({ job, share, step, ...state }))) as R;
    } catch (error) {
      if (isCancelled(error) || error instanceof ImportCancelled) return null;
      throw (error as Error).message === "network" ? new Error(t("Keine Verbindung zum Server.", "No connection to the server.")) : error;
    } finally {
      sent();
      uploads.delete(key);
      setStage(null);
    }
  };
  const cancel = () => {
    if (!stage) return;
    if ("upload" in stage) return uploads.get(key)?.abort();
    if (!stage.job) return;
    setStage({ ...stage, cancelling: true });
    void cancelImport(stage.job).catch((error: Error) => showToast({ text: error.message, tone: "error" }));
  };
  // Says it in a message when the page that would show it is closed.
  const say = (text: string, tone: "info" | "error", here: () => void) => (open.current ? here() : showToast({ text, tone, duration: 15_000 }));
  return { stage, start, cancel, say };
}

// `checking`: what the server does once the file is there.
export function RestoreProgress({ stage, checking, onCancel }: { stage: Stage; checking: string; onCancel: () => void }) {
  const t = useT();
  const upload = "upload" in stage ? stage.upload : null;
  const work = "upload" in stage ? null : stage;
  const share = upload?.total ? upload.loaded / upload.total : 0;
  return (
    <div className="import-wizard-running">
      {work?.share ? (
        <ProgressLine progress={{ phase: "work", share: work.share, step: work.step }} />
      ) : (
        <div className="import-wizard-progress">
          <progress max={1} value={upload ? share : undefined} aria-label={upload ? t("Wird hochgeladen …", "Uploading …") : checking} />
          <span aria-hidden="true">
            {upload
              ? `${t(`Hochladen … ${Math.round(share * 100)} %`, `Uploading … ${Math.round(share * 100)} %`)} · ${t(`${bytes(upload.loaded)} von ${bytes(upload.total)}`, `${bytes(upload.loaded)} of ${bytes(upload.total)}`)}`
              : checking}
          </span>
          {/* Only the phase is read out, not every percent. */}
          <span className="sr-only" role="status">
            {upload ? t("Wird hochgeladen …", "Uploading …") : checking}
          </span>
        </div>
      )}
      {(upload || work?.cancellable || work?.cancelling) && (
        <button type="button" className="button compact" disabled={!!work?.cancelling} onClick={onCancel}>
          {work?.cancelling ? t("Wird abgebrochen …", "Cancelling …") : t("Abbrechen", "Cancel")}
        </button>
      )}
    </div>
  );
}
