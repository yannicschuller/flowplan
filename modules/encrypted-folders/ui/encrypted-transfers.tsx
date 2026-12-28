"use client";
// Uploads, moves and ZIPs of encrypted folders on their way
// (modules/encrypted-folders/ui/encrypted-files.ts): one panel each at the bottom of the
// window, beside the other uploads.
import type { ReactNode } from "react";
import { X } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Button, IconButton } from "@/modules/ui/ui/ui-kit";
import { useEventListener, useTimeout } from "@/modules/ui/ui/browser-effects";
import { cn } from "@/modules/ui/cn";
import { UploadBar } from "@/modules/ui/ui/upload-bar";
import { HEAD, NAME_LIST, PANEL, STATUS } from "@/modules/folders/ui/transfer-styles";
import { cancelJob, closeJob, retryJob, useSecretJobs, type SecretJob } from "./encrypted-files";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";

const percent = (share: number) => new Intl.NumberFormat(LOCALE_TAG, { style: "percent", maximumFractionDigits: 0 }).format(share);

export function EncryptedTransfers() {
  const jobs = useSecretJobs();
  const busy = jobs.some((job) => job.state === "running");
  // Leaving the app meanwhile: the browser asks first.
  useEventListener(busy ? globalThis.window : null, "beforeunload", (e) => e.preventDefault());
  return jobs.map((job) => <Job key={job.id} job={job} />);
}

function Job({ job }: { job: SecretJob }) {
  const t = useT();
  const over = job.state !== "running" && !job.failed.length;
  useTimeout(() => closeJob(job.id), over ? 6000 : null);
  const lost = job.failed.filter((f) => !f.arrived),
    left = job.failed.filter((f) => f.arrived);
  const text = job.total ? `${t(`${job.done} von ${job.total}`, `${job.done} of ${job.total}`)} · ${percent(job.share)}` : "";
  return (
    <section className={PANEL} aria-label={job.label} data-state={job.state} data-testid="encrypted-transfer">
      <header className={HEAD}>
        <strong role="status">{job.state === "running" ? `${job.label} …` : job.state === "cancelled" ? t("Abgebrochen", "Cancelled") : job.failed.length && !job.done ? t("Das hat nicht geklappt", "That didn't work") : job.finished}</strong>
        {job.state === "running" ? (
          <Button variant="ghost" size="sm" onClick={() => cancelJob(job.id)}>
            {t("Abbrechen", "Cancel")}
          </Button>
        ) : (
          <IconButton size="sm" icon={<X aria-hidden />} label={t("Schließen", "Close")} onClick={() => closeJob(job.id)} />
        )}
      </header>
      {job.state === "running" && (
        <>
          <UploadBar className="row-auto block w-full" share={job.share} label={job.label} text={text} />
          {text && <p className={STATUS}>{text}</p>}
          {job.current && <p className={cn(STATUS, "truncate")}>{job.current}</p>}
        </>
      )}
      {job.failed.length > 0 && (
        <>
          <Names files={lost}>{lost.length === 1 ? t("Eine Datei ist nicht angekommen", "One file did not arrive") : t(`${lost.length} Dateien sind nicht angekommen`, `${lost.length} files did not arrive`)}</Names>
          <Names files={left}>
            {left.length === 1 ? t("Eine Datei ist angekommen, das Original ist aber noch da", "One file arrived, but the original is still there") : t(`${left.length} Dateien sind angekommen, die Originale sind aber noch da`, `${left.length} files arrived, but the originals are still there`)}
          </Names>
          {job.state !== "running" && (
            <Button size="sm" className="justify-self-start" onClick={() => retryJob(job.id)}>
              {t("Erneut versuchen", "Retry")}
            </Button>
          )}
        </>
      )}
    </section>
  );
}

function Names({ files, children }: { files: SecretJob["failed"]; children: ReactNode }) {
  if (!files.length) return null;
  return (
    <details className="folder-tree-names text-md" open>
      <summary className="cursor-pointer">{children}</summary>
      <ul className={NAME_LIST}>
        {files.slice(0, 100).map((f, i) => (
          <li key={i} className="wrap-anywhere">
            {f.name}: {f.error}
          </li>
        ))}
      </ul>
    </details>
  );
}
