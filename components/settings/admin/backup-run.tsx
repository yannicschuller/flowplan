"use client";
// A run of the scheduled backup that is going on, in "Einstellungen der
// Sicherung": the step it is at and since when – started with "Jetzt
// sichern" here, or found running (by the schedule, on another device,
// before a reload). Asked every 2 s while the tab is visible; `onEnd` loads
// the outcome of one that was only found.
import { useEffect, useRef } from "react";
import type { BackupStep } from "@/lib/scheduled-backup";
import { useT } from "../../i18n";
import { useLive } from "./use-live";

export type RunningBackup = { id: string; startedAt: number; step: BackupStep };
// A small database is copied at once: no row that comes and goes.
const SHOWN_AFTER = 1000;

export function BackupRunning({ found, bucket, onEnd }: { found: RunningBackup | null; bucket: boolean; onEnd?: () => void }) {
  const t = useT();
  const { data } = useLive<{ backup: RunningBackup | null }>("/api/admin/backups?job=1", 2000);
  const ended = useRef(onEnd);
  useEffect(() => {
    ended.current = onEnd;
  });
  useEffect(() => {
    if (data && !data.backup) ended.current?.();
  }, [data]);
  const run = data ? data.backup : found;
  const since = run ? Date.now() - run.startedAt : 0;
  if (!run || since < SHOWN_AFTER) return null;
  const step = {
    prepare: t("Erstellt die Kopie der Datenbank …", "Preparing the database copy …"),
    upload: bucket ? t("Lädt die Datenbank hoch …", "Uploading the database …") : t("Kopiert die Sicherung …", "Copying the backup …"),
    cleanup: t("Räumt alte Sicherungen und gelöschte Dateien auf …", "Cleaning up old backups and deleted files …"),
    sftp: t("Überträgt zum SFTP-Ziel …", "Sending to the SFTP target …"),
  }[run.step];
  const seconds = Math.round(since / 1000);
  const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  return (
    <div className="setting-row wide sftp-progress">
      <div className="sftp-progress-head">
        <strong>{t("Sicherung läuft", "Backup running")}</strong>
        <span role="status">{step}</span>
      </div>
      <span className="admin-usage-bar sftp-bar indeterminate" role="progressbar" aria-label={t("Sicherung läuft", "Backup running")} aria-valuetext={step}>
        <span />
      </span>
      <small>{t(`läuft seit ${clock} min`, `running for ${clock} min`)}</small>
    </div>
  );
}
