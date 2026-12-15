"use client";
// Administration → Speicher & Sicherung → SFTP: the pieces the settings
// form (modules/settings/ui/admin/sftp-backup.tsx) and the setup wizard
// (modules/settings/ui/backup-target-wizard.tsx) share – the state shapes
// of /api/admin/sftp-backup, the running backup's progress and the space
// text. A leaf of its own so the wizard, loaded lazily by the form, does
// not import the form back.
import { useState } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useT } from "@/modules/i18n/ui/i18n";
import { bytes } from "@/modules/admin/ui/admin-storage";
import { ago } from "./format";

export type SftpSettings = {
  enabled: boolean;
  host: string;
  port: number;
  username: string;
  auth: "password" | "key";
  hasPassword: boolean;
  hasPrivateKey: boolean;
  hasPassphrase: boolean;
  directory: string;
  keep: number;
  uploads: boolean;
  hostKey: string | null;
};
export type SftpCommand =
  | { action: "save"; settings: Omit<SftpSettings, "hasPassword" | "hasPrivateKey" | "hasPassphrase" | "hostKey"> & { password?: string; privateKey?: string; passphrase?: string } }
  | { action: "trust"; fingerprint: string }
  | { action: "test" | "run" | "space" | "remove" };
export type SftpRunResult = { at: number; name: string; bytes: number; files: number; removed: number; purged?: number; error: string | null };
export type SftpTest = { state: "ok" | "unknown" | "changed"; fingerprint: string; expected: string | null; backups: number };
type Phase = "prepare" | "upload" | "cleanup" | "files";
export type SftpProgressState = {
  id: string;
  running: boolean;
  startedAt: number;
  finishedAt: number | null;
  error: string | null;
  trigger: "manual" | "scheduled";
  phase: Phase;
  name: string;
  bytesDone: number;
  bytesTotal: number;
  filesDone: number;
  filesTotal: number;
  fileBytesDone: number;
  fileBytesTotal: number | null;
};
export type SftpSpaceState = { at: number; total: number | null; free: number | null; used: number | null; folder: number; error: string | null };
export type SftpState = {
  settings: SftpSettings;
  status: { enabled: boolean; hostKey: string | null; last: SftpRunResult | null; run: SftpProgressState | null; space: SftpSpaceState | null };
  test?: SftpTest;
};

// The run going on: the phase in words, a bar (determinate where the totals
// are known), the numbers and the time so far. The live region speaks the
// phase only when it changes, not every tick.
export function RunProgress({ run, uploads }: { run: SftpProgressState; uploads: boolean }) {
  const t = useT();
  const phase = {
    prepare: t("Erstellt die Kopie der Datenbank …", "Preparing the database copy …"),
    upload: t("Lädt die Datenbank hoch …", "Uploading the database …"),
    files: t("Spiegelt die Dateien …", "Mirroring the files …"),
    cleanup: t("Räumt alte Sicherungen und gelöschte Dateien auf …", "Cleaning up old backups and deleted files …"),
  }[run.phase];
  const share =
    run.phase === "upload" && run.bytesTotal > 0
      ? Math.min(1, run.bytesDone / run.bytesTotal)
      : run.phase === "files" && run.filesTotal > 0
        ? Math.min(1, run.filesDone / run.filesTotal)
        : null;
  // The clock is state the render reads: the compiler would cache a bare
  // Date.now() on run.startedAt and the time so far would stand still.
  const [now, setNow] = useState(Date.now);
  useSubscription(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const elapsed = Math.max(0, Math.round((now - run.startedAt) / 1000));
  const clock = `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, "0")}`;
  const detail =
    run.phase === "upload" && run.bytesTotal > 0
      ? t(`${bytes(run.bytesDone)} von ${bytes(run.bytesTotal)}`, `${bytes(run.bytesDone)} of ${bytes(run.bytesTotal)}`)
      : run.phase === "files"
        ? [
            t(`${run.filesDone} von ${run.filesTotal} Dateien`, `${run.filesDone} of ${run.filesTotal} files`),
            run.fileBytesTotal !== null
              ? t(`${bytes(run.fileBytesDone)} von ${bytes(run.fileBytesTotal)}`, `${bytes(run.fileBytesDone)} of ${bytes(run.fileBytesTotal)}`)
              : t(`${bytes(run.fileBytesDone)} übertragen`, `${bytes(run.fileBytesDone)} transferred`),
          ].join(" · ")
        : "";
  return (
    <div className="setting-row wide sftp-progress">
      <div className="sftp-progress-head flex flex-wrap justify-between gap-[theme(--spacing-fixed-4)_theme(--spacing-fixed-8)]">
        <strong>{run.trigger === "scheduled" ? t("Geplante Sicherung läuft", "Scheduled backup running") : t("Sicherung läuft", "Backup running")}</strong>
        <span aria-hidden="true">{phase}</span>
        <span className="sr-only" aria-live="polite">
          {phase}
        </span>
      </div>
      <span
        ref={(bar) => bar?.style.setProperty("--sftp-progress", `${Math.max(2, (share ?? 0) * 100)}%`)}
        className={`admin-usage-bar block rounded-[theme(--spacing-fixed-999)] [background:var(--hover)] overflow-hidden sftp-bar${share === null ? " indeterminate" : ""}`}
        role="progressbar"
        aria-label={t("Fortschritt der SFTP-Sicherung", "Progress of the SFTP backup")}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={share === null ? undefined : Math.round(share * 100)}
        aria-valuetext={share === null ? phase : undefined}
      >
        <span />
      </span>
      <small>
        {[detail, run.phase === "upload" && uploads ? t("danach die Dateien", "then the files") : "", t(`läuft seit ${clock} min`, `running for ${clock} min`)]
          .filter(Boolean)
          .join(" · ")}
      </small>
    </div>
  );
}

// Free and total where the server says (statvfs), and what Flowplan's
// backups take in the folder.
export function SpaceText({ space }: { space: SftpSpaceState | null }) {
  const t = useT();
  if (!space) return <>{t("Noch nicht gelesen – „Verbindung testen“ oder „Aktualisieren“.", "Not read yet – “Test connection” or “Refresh”.")}</>;
  const parts = [
    space.total !== null && space.free !== null
      ? t(`${bytes(space.free)} frei von ${bytes(space.total)}`, `${bytes(space.free)} free of ${bytes(space.total)}`)
      : t("Der Server nennt keinen freien Platz", "The server does not report free space"),
    t(`K-Note-Sicherungen: ${bytes(space.folder)}`, `K-Note backups: ${bytes(space.folder)}`),
    t(`gelesen ${ago(space.at, t)}`, `read ${ago(space.at, t)}`),
    space.error ? t(`zuletzt nicht lesbar: ${space.error}`, `last read failed: ${space.error}`) : "",
  ];
  return <>{parts.filter(Boolean).join(" · ")}</>;
}
