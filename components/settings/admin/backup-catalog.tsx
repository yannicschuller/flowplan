"use client";
// Administration → Speicher & Sicherung → Sicherung (#1390): at the top an
// overview of the scheduled backup – where the copies go, when, the last
// run, what is in them and what is not, how many are kept – and below it
// the kept copies of every target (data folder, S3, SFTP) with "Prüfen"
// and "Wiederherstellen" (lib/backup-catalog.ts, app/api/admin/backups).
// A check or restore runs in the background; its progress is polled every
// 2 s while the tab is visible.
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowCounterClockwise, CheckCircle, ShieldCheck, WarningCircle } from "@phosphor-icons/react";
import { formatDateTime } from "@/lib/clock";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { serverMessage } from "@/lib/server-message";
import type { BackupJob, BackupTarget, TargetListing, TargetWhere } from "@/lib/backup-catalog";
import { confirmDanger } from "../../confirm-dialog";
import { useLocale, useT } from "../../i18n";
import { Modal, api } from "../../ui";
import { SettingGroup, SettingRow, StatusBadge } from "../../settings-ui";
import { bytes } from "../../admin-storage";
import type { AdminData } from "../admin-context";
import { ago } from "./format";

type Catalog = { targets?: TargetListing[]; job: BackupJob | null; pending: AdminData["restorePending"]; restart: boolean };
const POLL_MS = 2000;
const running = (job: BackupJob | null | undefined) => !!job && job.phase !== "done" && job.phase !== "error";

function useCatalog(onError: (message: string) => void, reloadKey: unknown) {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      setCatalog(await api<Catalog>("/api/admin/backups"));
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [onError]);
  useEffect(() => void load(), [load, reloadKey]);
  // While a job runs: its progress, only while the tab is visible.
  const jobId = running(catalog?.job) ? catalog?.job?.id : null;
  useEffect(() => {
    if (!jobId) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;
    const poll = async () => {
      timer = null;
      if (stopped || document.hidden) return;
      try {
        const next = await api<Catalog>("/api/admin/backups?job=1");
        if (stopped) return;
        setCatalog((before) => ({ ...before, ...next }));
        if (!running(next.job)) return;
      } catch {
        // The next round tries again.
      }
      if (!stopped && !document.hidden) timer = setTimeout(() => void poll(), POLL_MS);
    };
    const visible = () => {
      if (document.hidden) {
        if (timer) clearTimeout(timer);
        timer = null;
      } else if (!timer) void poll();
    };
    timer = setTimeout(() => void poll(), POLL_MS);
    document.addEventListener("visibilitychange", visible);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [jobId]);
  return { catalog, setCatalog, load, loading };
}

function useTargetName() {
  const t = useT();
  return (target: BackupTarget) => (target === "local" ? t("Datenordner", "Data folder") : target === "s3" ? "S3" : "SFTP");
}
function whereText(where: TargetWhere, t: ReturnType<typeof useT>) {
  if (where.kind === "local")
    return where.share
      ? t(`${where.path} (${where.share}-Freigabe)`, `${where.path} (${where.share} share)`)
      : where.path;
  if (where.kind === "s3") return t(`Bucket ${where.bucket} auf ${where.endpoint}, Ordner ${where.folder}`, `Bucket ${where.bucket} on ${where.endpoint}, folder ${where.folder}`);
  return t(`${where.host}, Ordner ${where.folder}`, `${where.host}, folder ${where.folder}`);
}
const seconds = (ms: number) => (ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : `${Math.floor(ms / 60_000)}:${String(Math.round((ms % 60_000) / 1000)).padStart(2, "0")} min`);

export function BackupCatalog({ data, onChange, onError }: { data: AdminData; onChange: () => Promise<void>; onError: (message: string) => void }) {
  // Listed again after every run, the SFTP target's own as well.
  const { catalog, setCatalog, load, loading } = useCatalog(onError, `${data.backup.last?.at} ${data.backup.sftp?.last?.at}`);
  const changed = useRef(onChange);
  useEffect(() => {
    changed.current = onChange;
  }, [onChange]);
  // A restore that was staged: the page's status line follows.
  const job = catalog?.job;
  const staged = job?.kind === "restore" && job.phase === "done" ? job.id : null;
  useEffect(() => {
    if (staged) void changed.current();
  }, [staged]);
  return (
    <>
      <BackupOverview data={data} targets={catalog?.targets ?? null} />
      <BackupList data={data} catalog={catalog} loading={loading} reload={load} setCatalog={setCatalog} onChange={onChange} onError={onError} />
    </>
  );
}

// Where, when, the last run, what is in a backup and how many are kept.
function BackupOverview({ data, targets }: { data: AdminData; targets: TargetListing[] | null }) {
  const t = useT();
  const name = useTargetName();
  const backup = data.backup;
  const last = backup.last;
  const sftp = targets?.find((x) => x.target === "sftp")?.where;
  const sftpWhere = sftp?.kind === "sftp" ? sftp : null;
  const primary = targets?.find((x) => x.target === backup.target)?.where;
  return (
    <SettingGroup
      id="backup-overview"
      title={t("Überblick", "Overview")}
      description={t("Wohin die geplante Sicherung geht, wann, was sie enthält und wie es zuletzt lief.", "Where the scheduled backup goes, when, what it holds and how it went last.")}
    >
      <SettingRow
        label={t("Ziel", "Target||backup")}
        description={
          <span className="backup-overview-lines">
            <span>
              <strong>{name(backup.target)}</strong>
              {primary ? ` · ${whereText(primary, t)}` : backup.target === "s3" ? t(" · Ordner backups/ im Bucket", " · folder backups/ in the bucket") : t(" · Ordner backups/ im Datenordner", " · folder backups/ in the data folder")}
            </span>
            {backup.sftp?.enabled && (
              <span>
                <strong>SFTP</strong>
                {sftpWhere ? ` · ${whereText(sftpWhere, t)}` : t(" · zusätzlich", " · in addition")}
              </span>
            )}
          </span>
        }
      >
        {!backup.enabled && <StatusBadge tone="warn">{t("Aus", "Off")}</StatusBadge>}
      </SettingRow>
      <SettingRow
        label={t("Zeitplan", "Schedule||backup")}
        description={
          !backup.enabled
            ? t("Ausgeschaltet – es entstehen keine neuen Sicherungen.", "Switched off – no new backups are made.")
            : backup.hourly
              ? t("Stündlich", "Hourly")
              : t("Täglich", "Daily")
        }
      >
        {null}
      </SettingRow>
      <SettingRow
        label={t("Letzte Sicherung", "Last backup")}
        description={
          !last
            ? t("Noch keine.", "None yet.")
            : last.error
              ? `${formatDateTime(new Date(last.at), LOCALE_TAG)} · ${last.error}`
              : [
                  `${formatDateTime(new Date(last.at), LOCALE_TAG)} (${ago(last.at, t)})`,
                  bytes(last.bytes),
                  last.ms !== undefined ? t(`Dauer ${seconds(last.ms)}`, `took ${seconds(last.ms)}`) : "",
                  backup.sftp?.enabled && backup.sftp.last
                    ? backup.sftp.last.error
                      ? t(`SFTP fehlgeschlagen: ${backup.sftp.last.error}`, `SFTP failed: ${backup.sftp.last.error}`)
                      : t("SFTP in Ordnung", "SFTP fine")
                    : "",
                ]
                  .filter(Boolean)
                  .join(" · ")
        }
      >
        {last && <StatusBadge tone={last.error ? "error" : "ok"}>{last.error ? t("Fehlgeschlagen", "Failed") : t("In Ordnung", "Fine")}</StatusBadge>}
      </SettingRow>
      <SettingRow
        label={t("Enthalten", "Included||backup")}
        description={
          <span className="backup-overview-lines">
            <span>
              {[
                t("Datenbank (alle Arbeitsbereiche, Konten, Einstellungen)", "Database (all workspaces, accounts, settings)"),
                backup.target === "s3"
                  ? t("Dateien: im Bucket unter uploads/ gespiegelt", "Files: mirrored in the bucket under uploads/")
                  : t("Dateien: nicht in der Sicherung, sie liegen im Datenordner unter uploads/", "Files: not in the backup, they stay in the data folder under uploads/"),
                sftpWhere ? (sftpWhere.files ? t("SFTP: Dateien gespiegelt", "SFTP: files mirrored") : t("SFTP: ohne Dateien", "SFTP: without files")) : "",
                backup.encrypted ? t("verschlüsselt", "encrypted") : t("unverschlüsselt", "unencrypted"),
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
            <span>
              {t(
                "Nicht enthalten – getrennt aufbewahren: FLOWPLAN_ENCRYPTION_KEY (ohne ihn sind verschlüsselte Sicherungen nicht lesbar), secrets.key und web-push-keys.json aus dem Datenordner.",
                "Not included – keep them separately: FLOWPLAN_ENCRYPTION_KEY (without it encrypted backups cannot be read), secrets.key and web-push-keys.json from the data folder.",
              )}
            </span>
          </span>
        }
      >
        <StatusBadge tone={backup.encrypted ? "ok" : "off"}>{backup.encrypted ? t("Verschlüsselt", "Encrypted") : t("Unverschlüsselt", "Unencrypted")}</StatusBadge>
      </SettingRow>
      <SettingRow
        label={t("Aufbewahrung", "Retention")}
        description={[
          t(`Die neuesten ${backup.keep} Sicherungen (${name(backup.target)})`, `The latest ${backup.keep} backups (${name(backup.target)})`),
          sftpWhere ? t(`die neuesten ${sftpWhere.keep} auf dem SFTP-Server`, `the latest ${sftpWhere.keep} on the SFTP server`) : "",
        ]
          .filter(Boolean)
          .join(" · ")}
      >
        {null}
      </SettingRow>
    </SettingGroup>
  );
}

function BackupList({
  data,
  catalog,
  loading,
  reload,
  setCatalog,
  onChange,
  onError,
}: {
  data: AdminData;
  catalog: Catalog | null;
  loading: boolean;
  reload: () => Promise<void>;
  setCatalog: (fn: (before: Catalog | null) => Catalog | null) => void;
  onChange: () => Promise<void>;
  onError: (message: string) => void;
}) {
  const t = useT();
  const name = useTargetName();
  const [confirm, setConfirm] = useState<{ target: BackupTarget; name: string; at: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const job = catalog?.job ?? null;
  const pending = catalog ? catalog.pending : data.restorePending;
  const start = async (body: Record<string, unknown>) => {
    setBusy(true);
    try {
      const next = await api<Catalog>("/api/admin/backups", body);
      setCatalog((before) => ({ ...before, ...next }));
      return true;
    } catch (e) {
      onError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const working = running(job) || busy;
  return (
    <SettingGroup
      id="backup-list"
      title={t("Vorhandene Sicherungen", "Existing backups")}
      description={t(
        "Die geplanten Sicherungen an jedem Ziel, die neuesten 30. „Prüfen“ testet eine Sicherung, ohne etwas zu ändern. „Wiederherstellen“ übernimmt sie beim nächsten Neustart.",
        "The scheduled backups on every target, the latest 30. “Verify” tests a backup without changing anything. “Restore” applies it on the next restart.",
      )}
      actions={
        <button type="button" className="button compact" disabled={loading} onClick={() => void reload()}>
          <ArrowCounterClockwise size={14} aria-hidden /> {t("Aktualisieren", "Refresh")}
        </button>
      }
    >
      {pending && <PendingRow pending={pending} restart={!!catalog?.restart} onChange={onChange} reload={reload} onError={onError} />}
      {job && <JobRow job={job} />}
      {!catalog?.targets ? (
        <p className="setting-row admin-note">{loading ? t("Wird geladen …", "Loading …") : t("Nicht geladen.", "Not loaded.")}</p>
      ) : (
        catalog.targets.map((listing) => (
          <div key={listing.target} className="setting-row wide backup-target">
            <div className="backup-target-head">
              <strong>{name(listing.target)}</strong>
              <span>{whereText(listing.where, t)}</span>
            </div>
            {listing.error ? (
              <p className="backup-target-error" role="alert">
                <WarningCircle size={16} aria-hidden /> {listing.error}
              </p>
            ) : !listing.entries.length ? (
              <p className="backup-target-empty">{t("Hier liegt noch keine Sicherung.", "No backup here yet.")}</p>
            ) : (
              <>
                <table className="backup-table">
                  <thead>
                    <tr>
                      <th scope="col">{t("Datum", "Date")}</th>
                      <th scope="col">{t("Größe", "Size")}</th>
                      <th scope="col">{t("Art", "Kind")}</th>
                      <th scope="col">
                        <span className="sr-only">{t("Aktionen", "Actions")}</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {listing.entries.map((entry) => (
                      <tr key={entry.name}>
                        <td>
                          <span className="backup-date">{formatDateTime(new Date(entry.at), LOCALE_TAG)}</span>
                          <code className="backup-name">{entry.name}</code>
                        </td>
                        <td>{bytes(entry.bytes)}</td>
                        <td>
                          {entry.format === "pg_dump" ? "pg_dump" : "SQLite"}
                          {entry.encrypted && (
                            <span className="backup-encrypted">
                              {" · "}
                              {t("verschlüsselt", "encrypted")}
                            </span>
                          )}
                        </td>
                        <td className="backup-actions">
                          <button
                            type="button"
                            className="button compact"
                            disabled={working}
                            aria-label={t(`${entry.name} prüfen`, `Verify ${entry.name}`)}
                            onClick={() => void start({ action: "verify", target: listing.target, name: entry.name })}
                          >
                            {t("Prüfen", "Verify")}
                          </button>
                          <button
                            type="button"
                            className="button compact danger"
                            disabled={working || !!pending}
                            aria-label={t(`${entry.name} wiederherstellen`, `Restore ${entry.name}`)}
                            onClick={() => setConfirm({ target: listing.target, name: entry.name, at: entry.at })}
                          >
                            {t("Wiederherstellen …", "Restore …")}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {listing.total > listing.entries.length && (
                  <small className="backup-target-more">
                    {t(`${listing.entries.length} von ${listing.total} gezeigt (die neuesten).`, `${listing.entries.length} of ${listing.total} shown (the latest).`)}
                  </small>
                )}
              </>
            )}
          </div>
        ))
      )}
      {confirm && (
        <RestoreConfirm
          choice={confirm}
          instanceName={data.settings.name || ""}
          busy={busy}
          onClose={() => setConfirm(null)}
          onConfirm={async (typed) => {
            if (await start({ action: "restore", target: confirm.target, name: confirm.name, confirm: typed })) setConfirm(null);
          }}
        />
      )}
    </SettingGroup>
  );
}

function JobRow({ job }: { job: BackupJob }) {
  const t = useT();
  const name = useTargetName();
  const bar = useRef<HTMLSpanElement>(null);
  const phase = {
    download: job.target === "local" ? t("Kopiert die Sicherung …", "Copying the backup …") : t("Lädt die Sicherung herunter …", "Downloading the backup …"),
    decrypt: t("Entschlüsselt …", "Decrypting …"),
    check: t("Prüft die Datenbank …", "Checking the database …"),
    stage: t("Bereitet die Wiederherstellung vor …", "Preparing the restore …"),
    done: "",
    error: "",
  }[job.phase];
  const share = job.phase === "download" && job.bytesTotal > 0 ? Math.min(1, job.bytesDone / job.bytesTotal) : null;
  useEffect(() => {
    bar.current?.style.setProperty("--sftp-progress", `${Math.max(2, (share ?? 0) * 100)}%`);
  }, [share]);
  const what = job.kind === "restore" ? t("Wiederherstellung", "Restore||noun") : t("Prüfung", "Verification");
  const subject = `${job.name} (${name(job.target)})`;
  if (job.phase === "error")
    return (
      <div className="setting-row wide backup-job error" role="alert">
        <WarningCircle size={18} aria-hidden />
        <div>
          <strong>{job.kind === "restore" ? t("Wiederherstellung fehlgeschlagen", "Restore failed") : t("Prüfung fehlgeschlagen", "Verification failed")}</strong>
          <span>{subject}</span>
          <span>{job.error}</span>
        </div>
      </div>
    );
  if (job.phase === "done" && job.result) {
    const r = job.result;
    return (
      <div className="setting-row wide backup-job ok" role="status">
        {job.kind === "restore" ? <CheckCircle size={18} aria-hidden /> : <ShieldCheck size={18} aria-hidden />}
        <div>
          <strong>
            {job.kind === "restore"
              ? t("Wiederherstellung vorgemerkt – wird beim nächsten Neustart übernommen", "Restore staged – applied on the next restart")
              : t("Sicherung in Ordnung", "Backup is fine")}
          </strong>
          <span>{subject}</span>
          <span>
            {[
              r.format === "pg_dump" ? t("PostgreSQL-Dump", "PostgreSQL dump") : t("SQLite-Datenbank, Integrität geprüft", "SQLite database, integrity checked"),
              r.encrypted ? t("entschlüsselt", "decrypted") : "",
              [
                r.workspaces === 1 ? t("1 Arbeitsbereich", "1 workspace") : t(`${r.workspaces} Arbeitsbereiche`, `${r.workspaces} workspaces`),
                r.pages === 1 ? t("1 Seite", "1 page") : t(`${r.pages} Seiten`, `${r.pages} pages`),
                r.users === 1 ? t("1 Konto", "1 account") : t(`${r.users} Konten`, `${r.users} accounts`),
              ].join(", "),
              r.schema !== undefined ? t(`Schema ${r.schema}`, `schema ${r.schema}`) : "",
              job.finishedAt ? t(`Dauer ${seconds(job.finishedAt - job.startedAt)}`, `took ${seconds(job.finishedAt - job.startedAt)}`) : "",
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </div>
      </div>
    );
  }
  return (
    <div className="setting-row wide sftp-progress">
      <div className="sftp-progress-head">
        <strong>
          {what}: {subject}
        </strong>
        <span aria-hidden="true">{phase}</span>
        <span className="sr-only" aria-live="polite">
          {phase}
        </span>
      </div>
      <span
        ref={bar}
        className={`admin-usage-bar sftp-bar${share === null ? " indeterminate" : ""}`}
        role="progressbar"
        aria-label={t("Fortschritt", "Progress")}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={share === null ? undefined : Math.round(share * 100)}
        aria-valuetext={share === null ? phase : undefined}
      >
        <span />
      </span>
      {share !== null && <small>{t(`${bytes(job.bytesDone)} von ${bytes(job.bytesTotal)}`, `${bytes(job.bytesDone)} of ${bytes(job.bytesTotal)}`)}</small>}
    </div>
  );
}

function PendingRow({
  pending,
  restart,
  onChange,
  reload,
  onError,
}: {
  pending: NonNullable<AdminData["restorePending"]>;
  restart: boolean;
  onChange: () => Promise<void>;
  reload: () => Promise<void>;
  onError: (message: string) => void;
}) {
  const t = useT();
  const [busy, setBusy] = useState<"" | "restart" | "cancel">("");
  const [restarting, setRestarting] = useState(false);
  const date = pending.createdAt ? formatDateTime(new Date(pending.createdAt), LOCALE_TAG) : t("unbekannt", "unknown");
  return (
    <SettingRow
      label={t("Wiederherstellung wartet auf den Neustart", "Restore waits for the restart")}
      description={
        <span role="status">
          {restarting
            ? t("Der Server startet neu. Lade die Seite danach neu; alle müssen sich wieder anmelden.", "The server is restarting. Reload the page afterwards; everyone has to sign in again.")
            : t(
                `Sicherung vom ${date}. Beim nächsten Neustart ersetzt sie den jetzigen Stand, der als „pre-restore-…“ im Datenordner bleibt.`,
                `Backup from ${date}. On the next restart it replaces the current state, which stays in the data folder as “pre-restore-…”.`,
              )}
          {!restart && !restarting && t(" Starte den Server oder Container dazu neu.", " Restart the server or container for it.")}
        </span>
      }
    >
      {restart && (
        <button
          type="button"
          className="button danger compact"
          disabled={!!busy || restarting}
          onClick={async () => {
            const ask = t(
              `Server jetzt neu starten? Die Sicherung vom ${date} ersetzt dann den jetzigen Stand. Flowplan ist kurz nicht erreichbar, und alle müssen sich neu anmelden.`,
              `Restart the server now? The backup from ${date} then replaces the current state. Flowplan is briefly unavailable, and everyone has to sign in again.`,
            );
            if (!(await confirmDanger(ask, t("Jetzt neu starten", "Restart now")))) return;
            setBusy("restart");
            try {
              await api("/api/admin/backups", { action: "restart" });
              setRestarting(true);
            } catch (e) {
              onError((e as Error).message);
            } finally {
              setBusy("");
            }
          }}
        >
          {t("Jetzt neu starten", "Restart now")}
        </button>
      )}
      <button
        type="button"
        className="button compact"
        disabled={!!busy || restarting}
        onClick={async () => {
          setBusy("cancel");
          try {
            const r = await fetch("/api/admin/instance-backup", { method: "DELETE" });
            if (!r.ok) throw new Error(serverMessage(((await r.json().catch(() => ({}))) as { error?: string }).error));
            await onChange();
            await reload();
          } catch (e) {
            onError((e as Error).message);
          } finally {
            setBusy("");
          }
        }}
      >
        {t("Wiederherstellung abbrechen", "Cancel restore")}
      </button>
    </SettingRow>
  );
}

// The admin types the instance's name (or WIEDERHERSTELLEN / RESTORE).
// Without `target`: a file about to be uploaded (storage.tsx).
export function RestoreConfirm({
  choice,
  instanceName,
  busy,
  onClose,
  onConfirm,
}: {
  choice: { target?: BackupTarget; name: string; at?: number };
  instanceName: string;
  busy: boolean;
  onClose: () => void;
  onConfirm: (typed: string) => Promise<void>;
}) {
  const t = useT();
  const locale = useLocale();
  const name = useTargetName();
  const [typed, setTyped] = useState("");
  // Not translated: the server accepts exactly these.
  const word = instanceName.trim() || (locale === "de" ? "WIEDERHERSTELLEN" : "RESTORE");
  const ok = typed.trim() === word;
  return (
    <Modal open onClose={onClose} title={t("Sicherung wiederherstellen?", "Restore backup?")}>
      <form
        className="backup-confirm"
        onSubmit={(event) => {
          event.preventDefault();
          if (ok && !busy) void onConfirm(typed.trim());
        }}
      >
        <p>
          {choice.at !== undefined && choice.target && (
            <>
              <strong>{formatDateTime(new Date(choice.at), LOCALE_TAG)}</strong> · {name(choice.target)} ·{" "}
            </>
          )}
          <code>{choice.name}</code>
        </p>
        <p>
          {choice.target
            ? t(
                "Alles, was seit dieser Sicherung in der Datenbank geändert wurde – Seiten, Einträge, Kommentare, Konten, Einstellungen –, geht verloren. Die Dateien im Datenordner bleiben. Übernommen wird die Sicherung erst beim nächsten Neustart des Servers; bis dahin lässt sie sich abbrechen. Der jetzige Stand bleibt als „pre-restore-…“ im Datenordner, und alle Sitzungen enden.",
                "Everything changed in the database since this backup – pages, records, comments, accounts, settings – is lost. The files in the data folder stay. The backup is applied only on the next server restart; until then it can be cancelled. The current state stays in the data folder as “pre-restore-…”, and all sessions end.",
              )
            : t(
                "Alles, was seit dieser Sicherung geändert wurde – Seiten, Einträge, Kommentare, Konten, Einstellungen –, geht verloren. Eine ZIP-Datei ersetzt auch die Dateien. Die Sicherung wird jetzt hochgeladen und geprüft; übernommen wird sie erst beim nächsten Neustart des Servers, bis dahin lässt sie sich abbrechen. Der jetzige Stand bleibt als „pre-restore-…“ im Datenordner, und alle Sitzungen enden.",
                "Everything changed since this backup – pages, records, comments, accounts, settings – is lost. A ZIP file replaces the files as well. The backup is uploaded and checked now; it is applied only on the next server restart, and until then it can be cancelled. The current state stays in the data folder as “pre-restore-…”, and all sessions end.",
              )}
        </p>
        <label className="backup-confirm-label">
          {instanceName.trim()
            ? t(`Zur Bestätigung den Namen der Instanz eingeben: ${word}`, `Type the instance's name to confirm: ${word}`)
            : t(`Zur Bestätigung ${word} eingeben`, `Type ${word} to confirm`)}
          <input autoFocus value={typed} onChange={(event) => setTyped(event.target.value)} autoComplete="off" spellCheck={false} disabled={busy} />
        </label>
        <div className="backup-confirm-buttons">
          <button type="button" className="button" onClick={onClose} disabled={busy}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button type="submit" className="button danger-solid" disabled={!ok || busy}>
            {busy ? t("Wird gestartet …", "Starting …") : t("Wiederherstellen", "Restore")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
