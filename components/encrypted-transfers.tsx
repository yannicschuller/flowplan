"use client";
// Uploads, moves and ZIPs of encrypted folders on their way
// (components/encrypted-files.ts): one panel each at the bottom of the
// window, beside the other uploads.
import "@/app/folder-tree.css";
import { useEffect, type ReactNode } from "react";
import { X } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { UploadBar } from "./upload-bar";
import { cancelJob, closeJob, retryJob, useSecretJobs, type SecretJob } from "./encrypted-files";
import { LOCALE_TAG } from "@/lib/locale-tag";

const percent = (share: number) => new Intl.NumberFormat(LOCALE_TAG, { style: "percent", maximumFractionDigits: 0 }).format(share);

export function EncryptedTransfers() {
  const jobs = useSecretJobs();
  const busy = jobs.some((job) => job.state === "running");
  // Leaving the app meanwhile: the browser asks first.
  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);
  return jobs.map((job) => <Job key={job.id} job={job} />);
}

function Job({ job }: { job: SecretJob }) {
  const t = useT();
  const over = job.state !== "running" && !job.failed.length;
  useEffect(() => {
    if (!over) return;
    const timer = setTimeout(() => closeJob(job.id), 6000);
    return () => clearTimeout(timer);
  }, [over, job.id]);
  const lost = job.failed.filter((f) => !f.arrived),
    left = job.failed.filter((f) => f.arrived);
  const text = job.total ? `${t(`${job.done} von ${job.total}`, `${job.done} of ${job.total}`)} · ${percent(job.share)}` : "";
  return (
    <section className="file-page-uploads folder-tree-upload" aria-label={job.label} data-state={job.state} data-testid="encrypted-transfer">
      <header className="file-page-uploads-head">
        <strong role="status">{job.state === "running" ? `${job.label} …` : job.state === "cancelled" ? t("Abgebrochen", "Cancelled") : job.failed.length && !job.done ? t("Das hat nicht geklappt", "That didn't work") : job.finished}</strong>
        {job.state === "running" ? (
          <button type="button" className="text-button" onClick={() => cancelJob(job.id)}>
            {t("Abbrechen", "Cancel")}
          </button>
        ) : (
          <button type="button" className="icon-button" aria-label={t("Schließen", "Close")} title={t("Schließen", "Close")} onClick={() => closeJob(job.id)}>
            <X size={14} />
          </button>
        )}
      </header>
      {job.state === "running" && (
        <>
          <UploadBar share={job.share} label={job.label} text={text} />
          {text && <p className="upload-placeholder-status">{text}</p>}
          {job.current && <p className="upload-placeholder-status folder-tree-current">{job.current}</p>}
        </>
      )}
      {job.failed.length > 0 && (
        <>
          <Names files={lost}>{lost.length === 1 ? t("Eine Datei ist nicht angekommen", "One file did not arrive") : t(`${lost.length} Dateien sind nicht angekommen`, `${lost.length} files did not arrive`)}</Names>
          <Names files={left}>
            {left.length === 1 ? t("Eine Datei ist angekommen, das Original ist aber noch da", "One file arrived, but the original is still there") : t(`${left.length} Dateien sind angekommen, die Originale sind aber noch da`, `${left.length} files arrived, but the originals are still there`)}
          </Names>
          {job.state !== "running" && (
            <button type="button" className="button compact" onClick={() => retryJob(job.id)}>
              {t("Erneut versuchen", "Try again")}
            </button>
          )}
        </>
      )}
    </section>
  );
}

function Names({ files, children }: { files: SecretJob["failed"]; children: ReactNode }) {
  if (!files.length) return null;
  return (
    <details className="folder-tree-names" open>
      <summary className="fold-summary">{children}</summary>
      <ul>
        {files.slice(0, 100).map((f, i) => (
          <li key={i}>
            {f.name}: {f.error}
          </li>
        ))}
      </ul>
    </details>
  );
}
