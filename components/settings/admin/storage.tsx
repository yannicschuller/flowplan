"use client";
// Administration → Speicher & Sicherung: the one home of everything about
// backups – what is stored where (local, S3), the S3 mirror and Litestream,
// the scheduled backup with its settings and a run right now, its SFTP
// target (#128), the download
// of the whole instance, and the restore at the end. Three tabs
// (lib/settings-tabs.ts): Sicherung (backups, SFTP, the download),
// Belegung (the picture, the breakdown, the counts) and Umzug &
// Wiederherstellen (moving the instance, restoring a backup).
import { formatDateTime } from "@/lib/clock";
import { useState } from "react";
import { DownloadSimple, UploadSimple } from "@phosphor-icons/react";
import { serverMessage } from "@/lib/server-message";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { ConfirmButton } from "../../confirm-button";
import { FileButton } from "../../file-button";
import { useT } from "../../i18n";
import { api, ApiError } from "../../ui";
import { DangerZone, SaveState, SettingGroup, SettingRow, StatusBadge, confirmOf, useSaveButton } from "../../settings-ui";
import { StorageCounts, StorageUsage, bytes, useStorageOverview } from "../../admin-storage";
import { useAdminData, type AdminData } from "../admin-context";
import { AdminPending } from "../shell";
import { AdminStatus, FixLink, InstanceNumber, InstanceSwitch, useDocs, type StatusItem } from "./parts";
import { ago } from "./format";
import { InstanceMove } from "./instance-move";
import { SftpBackup, SftpSpaceRow } from "./sftp-backup";
import { BackupCatalog, RestoreConfirm } from "./backup-catalog";
import { backupNow } from "./backup-now";
import { BackupRunning } from "./backup-run";
import { RestoreProgress, useRestore } from "../../restore-progress";
import { InstanceStorageChart } from "../previews";
import { SECTION_TABS } from "@/lib/settings-tabs";
import { SettingsTabs } from "../settings-tabs";

export default function StorageSection() {
  const t = useT();
  const docs = useDocs();
  const { data, load, onError } = useAdminData("base", "people");
  const storage = useStorageOverview(onError);
  if (!data) return <AdminPending />;
  const s3 = storage.data?.objectStorage;
  const backup = data.backup;
  const items: StatusItem[] = [];
  if (s3)
    items.push(
      !s3.enabled
        ? { tone: "off", label: t("S3 aus", "S3 off") }
        : s3.reachable
          ? { tone: "ok", label: t("S3 verbunden", "S3 connected") }
          : {
              tone: "error",
              label: t("S3 nicht erreichbar", "S3 not reachable"),
            },
    );
  items.push(data.encryption.litestream ? { tone: "ok", label: t("Litestream aktiv", "Litestream active") } : { tone: "off", label: t("Litestream aus", "Litestream off") });
  items.push(
    !backup.enabled
      ? {
          tone: "warn",
          label: t("Geplante Sicherung aus", "Scheduled backup off"),
        }
      : backup.last?.error
        ? {
            tone: "error",
            label: t("Letzte Sicherung fehlgeschlagen", "Last backup failed"),
          }
        : backup.last
          ? {
              tone: "ok",
              label: t(`Letzte Sicherung ${ago(backup.last.at, t)}`, `Last backup ${ago(backup.last.at, t)}`),
            }
          : { tone: "warn", label: t("Noch keine Sicherung", "No backup yet") },
  );
  if (backup.sftp?.enabled)
    items.push(
      backup.sftp.last?.error || !backup.sftp.hostKey
        ? { tone: "error", label: t("SFTP-Sicherung fehlgeschlagen", "SFTP backup failed") }
        : { tone: backup.sftp.last ? "ok" : "warn", label: backup.sftp.last ? t("SFTP verbunden", "SFTP connected") : t("SFTP wartet auf erste Sicherung", "SFTP waits for the first backup") },
    );
  if (data.restorePending)
    items.push({
      tone: "warn",
      label: t("Wiederherstellung wartet auf Neustart", "Restore waits for a restart"),
    });
  return (
    <>
      <AdminStatus
        items={items}
        action={
          backup.sftp?.enabled && (backup.sftp.last?.error || !backup.sftp.hostKey) ? (
            <FixLink href="#settings/instance/storage/sftp-backup">{t("Zum SFTP-Ziel", "To the SFTP target")}</FixLink>
          ) : !backup.enabled || backup.last?.error ? (
            <FixLink href="#settings/instance/storage/backup">{t("Zur Sicherung", "To the backup")}</FixLink>
          ) : s3 && !s3.enabled ? (
            <FixLink
              href={docs("configuration-storage", "s3-und-datenbanksicherung", "s3-and-database-backup")}
            >
              {t("S3 einrichten", "Set up S3")}
            </FixLink>
          ) : undefined
        }
      />
      <SettingsTabs
        def={SECTION_TABS.storage}
        label={t("Bereiche von Speicher & Sicherung", "Parts of storage & backup")}
        names={{
          backups: t("Sicherung", "Backup"),
          space: t("Belegung", "Usage"),
          "move-restore": t("Umzug & Wiederherstellen", "Move & restore"),
        }}
      >
        {(tab) =>
          tab === "space" ? (
            <>
              {/* The instance's storage as a picture (#532), live. */}
              <InstanceStorageChart
                databaseBytes={data.metrics.databaseBytes}
                uploadBytes={data.metrics.uploadBytes}
                accounts={(data.userUsage || []).map((u) => ({ name: data.users.find((x) => x.id === u.id)?.name || "–", bytes: u.bytes }))}
              />
              <StorageUsage storage={storage} />
              {storage.data && <StorageCounts data={storage.data} />}
              <SftpSpaceRow />
            </>
          ) : tab === "move-restore" ? (
            <>
              <InstanceMove onChange={load} onError={onError} />
              <Restore pending={data.restorePending} instanceName={data.settings.name || ""} onChange={load} onError={onError} />
            </>
          ) : (
            <>
              <BackupCatalog data={data} onChange={load} onError={onError} />
              <Backups data={data} storage={storage} onChange={load} />
              <SftpBackup onError={onError} onChange={load} />
              <InstanceBackup />
            </>
          )
        }
      </SettingsTabs>
    </>
  );
}

// Where copies go and when: the S3 mirror, Litestream, the scheduled backup
// (with its settings) and a run right now.
function Backups({ data, storage, onChange }: { data: AdminData; storage: Awaited<ReturnType<typeof useStorageOverview>>; onChange: () => Promise<void> }) {
  const t = useT();
  const [status, run] = useSaveButton();
  const [note, setNote] = useState("");
  // Refused because one runs already: said as long as that one does.
  const [taken, setTaken] = useState(false);
  const backup = data.backup;
  const s3 = storage.data?.objectStorage;
  const enc = data.encryption;
  return (
    <SettingGroup
      id="backup"
      title={t("Einstellungen der Sicherung", "Backup settings")}
      description={t("S3-Spiegel, Litestream, Zeitplan und wie viele Sicherungen bleiben.", "S3 mirror, Litestream, schedule and how many backups are kept.")}
      actions={
        <ConfirmButton
          className="button primary compact"
          disabled={status.state === "saving" || !!backup.run}
          state={confirmOf(status)}
          done={t("Gesichert", "Backed up")}
          onClick={() =>
            void run(async () => {
              setNote("");
              setTaken(false);
              try {
                await backupNow(t);
                setNote(t("Sicherung erstellt.", "Backup created."));
              } catch (e) {
                setTaken(e instanceof ApiError && e.status === 409);
                throw e;
              } finally {
                // A failed run changes the state above as well.
                await onChange();
              }
            })
          }
        >
          {t("Jetzt sichern", "Back up now")}
        </ConfirmButton>
      }
    >
      {(status.state === "saving" || backup.run) && (
        <BackupRunning found={backup.run ?? null} bucket={backup.target === "s3"} onEnd={status.state === "saving" ? undefined : () => void onChange()} />
      )}
      {(note || (status.state === "error" && (!taken || backup.run))) && (
        <p className="setting-row admin-note" role="status">
          {note} <SaveState status={status} errorOnly />
        </p>
      )}
      <SettingRow
        label={t("S3-Spiegel", "S3 mirror")}
        description={
          !s3
            ? t("Wird geprüft …", "Checking …")
            : !s3.enabled
              ? t(
                  "Nicht eingerichtet – alles liegt lokal. Mit den Variablen S3_* werden Dateien und Datenbank zusätzlich in einen Bucket gesichert.",
                  "Not set up – everything is local. With the S3_* variables, files and database are also backed up to a bucket.",
                )
              : [
                  `${s3.bucket} ${t("auf", "on||server")} ${s3.endpoint}${s3.prefix ? ` · ${t("Ordner", "folder")} ${s3.prefix}` : ""}`,
                  s3.reachable && s3.latencyMs !== undefined ? `${s3.latencyMs} ms` : "",
                  !s3.reachable && s3.error ? s3.error : "",
                  s3.pending ? t(`${s3.pending} ausstehend`, `${s3.pending} pending`) : t("Warteschlange leer", "queue empty"),
                  s3.retrying ? t("wird wiederholt", "retrying") : "",
                  s3.reachable && s3.missing !== undefined
                    ? s3.missing
                      ? (s3.missing === 1 ? t("1 Datei fehlt im Bucket", "1 file missing in the bucket") : t(`${s3.missing} Dateien fehlen im Bucket`, `${s3.missing} files missing in the bucket`))
                      : t("alle Dateien im Bucket", "all files in the bucket")
                    : "",
                ]
                  .filter(Boolean)
                  .join(" · ")
        }
      >
        {s3 &&
          (!s3.enabled ? (
            <StatusBadge tone="off">{t("Aus", "Off")}</StatusBadge>
          ) : s3.reachable ? (
            <StatusBadge tone={s3.retrying ? "warn" : "ok"}>{t("Verbunden", "Connected")}</StatusBadge>
          ) : (
            <StatusBadge tone="error">{t("Nicht erreichbar", "Not reachable")}</StatusBadge>
          ))}
      </SettingRow>
      <SettingRow
        label="Litestream"
        description={
          enc.litestream
            ? [
                t("Fortlaufende Kopie der Datenbank im Bucket (Ordner db/)", "Continuous copy of the database in the bucket (folder db/)"),
                s3 && s3.enabled && s3.reachable && s3.backup?.lastModified
                  ? t(`zuletzt ${ago(Date.parse(s3.backup.lastModified), t)} · ${bytes(s3.backup.bytes)}`, `last ${ago(Date.parse(s3.backup.lastModified), t)} · ${bytes(s3.backup.bytes)}`)
                  : "",
                enc.litestreamSseC ? t("SSE-C verschlüsselt", "SSE-C encrypted") : t("unverschlüsselt", "unencrypted"),
              ]
                .filter(Boolean)
                .join(" · ")
            : t("Aus. Läuft mit S3 automatisch, außer bei FLOWPLAN_LITESTREAM=off.", "Off. Runs automatically with S3 unless FLOWPLAN_LITESTREAM=off.")
        }
      >
        <StatusBadge tone={enc.litestream ? (enc.litestreamSseC || !enc.enabled ? "ok" : "warn") : "off"}>{enc.litestream ? t("Aktiv", "Active") : t("Aus", "Off")}</StatusBadge>
      </SettingRow>
      <InstanceSwitch
        field="backupSchedule"
        label={backup.hourly ? t("Geplante Datenbanksicherung", "Scheduled database backup") : t("Tägliche Datenbanksicherung", "Daily database backup")}
        description={
          <>
            {backup.target === "s3" ? t("In den S3-Bucket (Ordner backups/)", "Into the S3 bucket (folder backups/)") : t("In den Datenordner (backups/)", "Into the data folder (backups/)")} ·{" "}
            {backup.encrypted ? t("verschlüsselt", "encrypted") : t("unverschlüsselt", "unencrypted")}
            {!backup.encrypted && (
              <>
                {" "}
                · <a href="#settings/instance/security">{t("Verschlüsselung", "Encryption")}</a>
              </>
            )}
          </>
        }
      />
      <InstanceSwitch
        field="backupInterval"
        checked={backup.hourly}
        patch={(on) => ({ backupInterval: on ? "hourly" : "daily" })}
        label={t("Stündlich statt täglich", "Hourly instead of daily")}
        description={t(
          "Für verschlüsselte Sicherungen anstelle von Litestream (FLOWPLAN_LITESTREAM=off). Dann mehr Sicherungen aufbewahren, z. B. 72 für drei Tage.",
          "For encrypted backups in place of Litestream (FLOWPLAN_LITESTREAM=off). Keep more backups then, e.g. 72 for three days.",
        )}
        disabled={!backup.enabled}
      />
      <InstanceNumber
        field="backupKeep"
        label={t("Aufbewahrte Sicherungen", "Backups kept")}
        description={t("Die ältesten werden danach entfernt.", "The oldest are removed afterwards.")}
        unit={t("Stück", "copies")}
        min={1}
        max={365}
        fallback={7}
      />
    </SettingGroup>
  );
}

// The download of the whole instance (database and uploads).
function InstanceBackup() {
  const t = useT();
  return (
    <SettingGroup
      id="instance-backup"
      title={t("Gesamte Instanz", "Whole instance")}
      description={t("Alle Arbeitsbereiche, Konten, Einstellungen und Dateien in einer Datei.", "All workspaces, accounts, settings and files in one file.")}
    >
      <SettingRow label={t("Sicherung herunterladen", "Download backup")} description={t("Enthält vertrauliche Daten – sicher verwahren.", "Contains confidential data – keep it safe.")}>
        <a className="button" href="/api/admin/instance-backup" download>
          <DownloadSimple size={16} aria-hidden /> {t("Herunterladen", "Download")}
        </a>
      </SettingRow>
    </SettingGroup>
  );
}

// Restoring replaces everything on the next restart: at the end, in red.
function Restore({ pending, instanceName, onChange, onError }: { pending: AdminData["restorePending"]; instanceName: string; onChange: () => Promise<void>; onError: (message: string) => void }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const restore = useRestore("instance");
  // Asked before the upload: the server stages the file as soon as it is there.
  const [file, setFile] = useState<File | null>(null);
  const upload = async (chosen: File) => {
    setFile(null);
    try {
      const staged = await restore.start(chosen, { url: `/api/admin/instance-backup?name=${encodeURIComponent(chosen.name)}&background=1`, fields: { target: "instance" } });
      if (!staged) return;
      await onChange();
      restore.say(t("Wiederherstellung vorgemerkt – wird beim nächsten Neustart übernommen", "Restore staged – applied on the next restart"), "info", () => {});
    } catch (e) {
      const text = (e as Error).message;
      restore.say(text, "error", () => onError(text));
    }
  };
  return (
    <DangerZone
      id="restore"
      title={t("Aus Sicherung wiederherstellen", "Restore from backup")}
      description={t(
        "Die hochgeladene Sicherung wird geprüft und beim nächsten Neustart des Servers übernommen. Der bisherige Stand bleibt im Datenordner als „pre-restore-…“ erhalten. Alle Sitzungen enden mit der Übernahme.",
        "The uploaded backup is checked and applied on the next server restart. The previous state stays in the data folder as “pre-restore-…”. All sessions end when it is applied.",
      )}
    >
      <SettingRow
        label={t("Geplante Sicherung", "Scheduled backup")}
        description={t(
          "Eine Sicherung aus dem Datenordner, dem Bucket oder vom SFTP-Server stellst du direkt aus der Liste unter „Sicherung“ wieder her – ohne Herunter- und Hochladen.",
          "Restore a backup from the data folder, the bucket or the SFTP server straight from the list under “Backup” – no download and upload needed.",
        )}
      >
        <a className="button" href="#settings/instance/storage/backup-list">
          {t("Zur Liste", "To the list")}
        </a>
      </SettingRow>
      {pending ? (
        <SettingRow
          label={t("Bereit zur Übernahme beim Neustart", "Ready to apply on restart")}
          description={
            <span role="status">
              {t("Sicherung vom", "Backup from")} {pending.createdAt ? formatDateTime(new Date(pending.createdAt), LOCALE_TAG) : t("unbekannten Datum", "an unknown date")} {t("mit", "with")}{" "}
              {pending.workspaces} {t("Arbeitsbereichen,", "workspaces,")} {pending.pages} {t("Seiten,", "pages,")} {pending.users} {t("Konten und", "accounts and")} {pending.files}{" "}
              {t("Dateien.", "files.")}
            </span>
          }
        >
          <button
            type="button"
            className="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const r = await fetch("/api/admin/instance-backup", {
                  method: "DELETE",
                });
                if (!r.ok) throw new Error(serverMessage((await r.json()).error));
                await onChange();
              } catch (e) {
                onError((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            {t("Wiederherstellung abbrechen", "Cancel restore")}
          </button>
        </SettingRow>
      ) : (
        <SettingRow
          label={t("Sicherung hochladen", "Upload backup")}
          description={t(
            "Eine ZIP-Datei aus „Herunterladen“ (oder .enc, verschlüsselt). Mit PostgreSQL auch eine geplante Sicherung (flowplan-….dump): nur die Datenbank, die Dateien bleiben.",
            "A ZIP file from “Download” (or .enc, encrypted). With PostgreSQL also a scheduled backup (flowplan-….dump): only the database, the files stay.",
          )}
        >
          <FileButton
            className="button danger"
            accept=".zip,.dump,.enc"
            inputLabel={t("Instanzsicherung hochladen", "Upload instance backup")}
            disabled={!!restore.stage}
            onFiles={([chosen]) => setFile(chosen)}
          >
            <UploadSimple size={16} aria-hidden />
            {t("Sicherung auswählen", "Choose backup")}
          </FileButton>
        </SettingRow>
      )}
      {restore.stage && (
        <div className="setting-row wide">
          <RestoreProgress stage={restore.stage} checking={t("Sicherung wird geprüft …", "Checking backup …")} onCancel={restore.cancel} />
        </div>
      )}
      {file && <RestoreConfirm choice={{ name: file.name }} instanceName={instanceName} busy={false} onClose={() => setFile(null)} onConfirm={() => upload(file)} />}
    </DangerZone>
  );
}
