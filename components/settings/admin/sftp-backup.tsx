"use client";
// Administration → Speicher & Sicherung → SFTP (lib/sftp-backup.ts, #128):
// a further target of the scheduled backup – server, sign-in with password
// or private key, folder, how many copies stay, files along or not; the
// host key is confirmed on "Test connection" (trust on first use) and a
// changed key needs a confirmation again. Secrets are sent once and never
// shown again. "Back up now" runs on the server in the background; while a
// run is going on – also after a reload or on another device – the card
// shows its phase and progress, polling every 2 s while the tab is visible.
// The space on the target is shown here and in the "Usage" tab.
import { formatDateTime } from "@/lib/clock";
import { useEffect, useRef, useState } from "react";
import { useLoad } from "../../use-load";
import { loadView } from "../../load-view";
import { CloudArrowUp, MagicWand, PlugsConnected, ShieldCheck, Warning } from "@phosphor-icons/react";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { ConfirmButton, useConfirm } from "../../confirm-button";
import { useT } from "../../i18n";
import { NumberInput } from "../../number-field";
import { confirmDanger } from "../../confirm-dialog";
import { api } from "../../ui";
import { GroupLoading, SettingGroup, SettingRow, StatusBadge, SwitchRow } from "../../settings-ui";
import { bytes } from "../../admin-storage";
import { Select } from "../../select";
import { useDocs } from "./parts";
import { ago } from "./format";
import dynamic from "next/dynamic";
// The setup wizard loads when it opens (the settings bundle stays small).
const BackupTargetWizard = dynamic(() => loadView(() => import("../../backup-target-wizard").then((m) => ({ default: m.BackupTargetWizard }))), { ssr: false });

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
const POLL_MS = 2000;

export function SftpBackup({ onError, onChange }: { onError: (message: string) => void; onChange?: () => void | Promise<void> }) {
  const t = useT();
  const docs = useDocs();
  const [form, setForm] = useState<SftpSettings | null>(null);
  // Secrets: empty means "keep the stored one".
  const [password, setPassword] = useState("");
  const [privateKey, setPrivateKey] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [busy, setBusy] = useState("");
  const [test, setTest] = useState<SftpTest | null>(null);
  const [note, setNote] = useState("");
  const saving = useConfirm();
  // "Sicherungsziel einrichten …" (components/backup-target-wizard.tsx).
  const [wizard, setWizard] = useState(false);
  const {
    data: state,
    error,
    reload: load,
    set: setState,
  } = useLoad(
    async () => {
      const next = await api<SftpState>("/api/admin/sftp-backup");
      setForm(next.settings);
      return next;
    },
    { onError },
  );
  const running = !!state?.status.run?.running;
  // While a run is going on: its progress every 2 s, only while the tab is
  // visible; at its end the outcome (and the status line of the page).
  const runId = running ? state?.status.run?.id : null;
  const changed = useRef(onChange);
  useEffect(() => {
    changed.current = onChange;
  }, [onChange]);
  useEffect(() => {
    if (!runId) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;
    const poll = async () => {
      timer = null;
      if (stopped || document.hidden) return;
      try {
        const next = await api<SftpState>("/api/admin/sftp-backup");
        if (stopped) return;
        // Only the status: the form may hold what is being typed.
        setState((before) => ({ ...before, status: next.status }));
        if (!next.status.run?.running) {
          void changed.current?.();
          return;
        }
      } catch {
        // A hiccup of the network: the next round tries again.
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
  }, [runId, setState]);
  const act = async (key: string, body: Record<string, unknown>) => {
    setBusy(key);
    setNote("");
    try {
      const next = await api<SftpState>("/api/admin/sftp-backup", body);
      setState(next);
      return next;
    } catch (e) {
      onError((e as Error).message);
      // One runs already (the schedule, another device): followed like one's own.
      if (key === "run")
        await api<SftpState>("/api/admin/sftp-backup").then(
          (now) => setState((before) => ({ ...before, status: now.status })),
          () => {},
        );
      return null;
    } finally {
      setBusy("");
    }
  };
  if (!state || !form)
    return (
      <SettingGroup id="sftp-backup" title={t("SFTP-Ziel", "SFTP target")}>
        <GroupLoading error={error} onRetry={load} />
      </SettingGroup>
    );
  const set = (patch: Partial<SftpSettings>) => setForm({ ...form, ...patch });
  const saved = !!state.settings.host;
  const last = state.status.last;
  const save = async () => {
    const next = await act("save", {
      action: "save",
      settings: {
        enabled: form.enabled,
        host: form.host,
        port: form.port,
        username: form.username,
        auth: form.auth,
        directory: form.directory,
        keep: form.keep,
        uploads: form.uploads,
        ...(password ? { password } : {}),
        ...(privateKey ? { privateKey } : {}),
        ...(passphrase ? { passphrase } : {}),
      },
    });
    if (!next) return false;
    setForm(next.settings);
    setPassword("");
    setPrivateKey("");
    setPassphrase("");
    // A new server: its host key is looked at right away.
    if (!next.settings.hostKey) await check();
    return true;
  };
  const check = async () => {
    const next = await act("test", { action: "test" });
    if (next?.test) {
      setTest(next.test);
      if (next.test.state === "ok")
        setNote(next.test.backups === 1 ? t("Verbindung in Ordnung · 1 Sicherung im Ordner", "Connection fine · 1 backup in the folder") : t(`Verbindung in Ordnung · ${next.test.backups} Sicherungen im Ordner`, `Connection fine · ${next.test.backups} backups in the folder`));
    }
    return next?.test?.state === "ok";
  };
  const trust = async (fingerprint: string) => {
    const next = await act("trust", { action: "trust", fingerprint });
    if (next) {
      setTest(null);
      setForm(next.settings);
      await check();
    }
  };
  const tone = !state.status.enabled ? "off" : !state.settings.hostKey || last?.error ? "error" : last ? "ok" : "warn";
  return (
    <SettingGroup
      id="sftp-backup"
      title={t("SFTP-Ziel", "SFTP target")}
      description={
        <>
          {t(
            "Jede geplante Sicherung geht zusätzlich auf einen eigenen Server per SFTP – auf Wunsch mit allen Dateien. Für SMB- oder NFS-Freigaben: die Freigabe als Docker-Volume einhängen und den Ordner backups/ des Datenordners darauf legen.",
            "Every scheduled backup also goes to a server of your own via SFTP – with all files if you like. For SMB or NFS shares: mount the share as a Docker volume and put the data folder's backups/ folder on it.",
          )}{" "}
          <a href={docs("storage-and-backups", "sicherung-per-sftp", "backup-via-sftp")} target="_blank" rel="noreferrer">
            {t("Anleitung", "Guide")}
          </a>
        </>
      }
      actions={
        !saved ? (
          <button type="button" className="button primary" onClick={() => setWizard(true)}>
            <MagicWand size={16} aria-hidden /> {t("Sicherungsziel einrichten …", "Set up a backup target …")}
          </button>
        ) : saved ? (
          // The transfer runs on in the background; the row below follows it.
          <ConfirmButton
            className="button primary"
            disabled={!!busy || running || !state.settings.hostKey}
            icon={<CloudArrowUp size={16} aria-hidden />}
            done={t("Gestartet", "Started")}
            onClick={async () => !!(await act("run", { action: "run" }))}
          >
            {running ? t("Sichert …", "Backing up …") : t("Jetzt sichern", "Back up now")}
          </ConfirmButton>
        ) : undefined
      }
    >
      {wizard && (
        <BackupTargetWizard
          onClose={() => {
            setWizard(false);
            void load();
            void changed.current?.();
          }}
        />
      )}
      {note && (
        <p className="setting-row admin-note" role="status">
          {note}
        </p>
      )}
      {saved && state.status.run?.running && <RunProgress run={state.status.run} uploads={state.settings.uploads} />}
      {saved && (
        <SettingRow
          label={t("Letzte SFTP-Sicherung", "Last SFTP backup")}
          description={
            last
              ? last.error
                ? `${formatDateTime(new Date(last.at), LOCALE_TAG)}: ${last.error}`
                : `${formatDateTime(new Date(last.at), LOCALE_TAG)} (${ago(last.at, t)}) · ${last.name} (${bytes(last.bytes)})${state.settings.uploads ? ` · ${last.files === 1 ? t(`1 Datei neu, ${last.removed} nach .deleted/ verschoben`, `1 file new, ${last.removed} moved to .deleted/`) : t(`${last.files} Dateien neu, ${last.removed} nach .deleted/ verschoben`, `${last.files} files new, ${last.removed} moved to .deleted/`)}` : ""}`
              : t("Noch keine.", "None yet.")
          }
        >
          <StatusBadge tone={tone}>
            {!state.status.enabled
              ? t("Aus", "Off")
              : !state.settings.hostKey
                ? t("Hostschlüssel fehlt", "Host key missing")
                : last?.error
                  ? t("Fehlgeschlagen", "Failed")
                  : last
                    ? t("In Ordnung", "Fine")
                    : t("Wartet", "Waiting")}
          </StatusBadge>
        </SettingRow>
      )}
      {saved && (
        <SettingRow label={t("Platz auf dem SFTP-Ziel", "Space on the SFTP target")} description={<SpaceText space={state.status.space} />}>
          <ConfirmButton className="button compact" disabled={!!busy || running || !state.settings.hostKey} done={t("Aktualisiert", "Refreshed")} onClick={async () => {
              const next = await act("space", { action: "space" });
              return !!next && !next.status.space?.error;
            }}>
            {t("Aktualisieren", "Refresh")}
          </ConfirmButton>
        </SettingRow>
      )}
      {test && test.state !== "ok" && (
        <div className={`setting-row wide sftp-hostkey ${test.state}`} role="alert">
          {test.state === "changed" ? <Warning size={20} aria-hidden /> : <ShieldCheck size={20} aria-hidden />}
          <div>
            <strong>{test.state === "changed" ? t("Der Hostschlüssel hat sich geändert", "The host key has changed") : t("Hostschlüssel prüfen", "Check the host key")}</strong>
            <p>
              {test.state === "changed"
                ? t(
                    "Der Server meldet sich mit einem anderen Schlüssel als bisher. Das passiert nach einer Neuinstallation – oder wenn sich jemand dazwischen schaltet. Bis zur Bestätigung wird nichts gesendet.",
                    "The server presents another key than before. That happens after a reinstall – or when someone intercepts the connection. Nothing is sent until you confirm.",
                  )
                : t(
                    "Vergleiche den Fingerabdruck mit dem des Servers (ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub). Erst nach der Bestätigung meldet sich Flowplan dort an.",
                    "Compare the fingerprint with the server's (ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub). Flowplan signs in only after you confirm.",
                  )}
            </p>
            <dl className="move-facts">
              {test.expected && (
                <>
                  <dt>{t("Bisher", "Before")}</dt>
                  <dd>
                    <code>{test.expected}</code>
                  </dd>
                </>
              )}
              <dt>{t("Jetzt", "Now")}</dt>
              <dd>
                <code>{test.fingerprint}</code>
              </dd>
            </dl>
            <div className="move-inline">
              <button type="button" className={`button ${test.state === "changed" ? "danger" : "primary"}`} disabled={!!busy} onClick={() => void trust(test.fingerprint)}>
                {test.state === "changed" ? t("Neuen Schlüssel annehmen", "Accept the new key") : t("Schlüssel vertrauen", "Trust this key")}
              </button>
              <button type="button" className="button" onClick={() => setTest(null)}>
                {t("Abbrechen", "Cancel")}
              </button>
            </div>
          </div>
        </div>
      )}
      <form
        method="post"
        action="/api/auth/no-script"
        className="setting-row wide move-form sftp-form"
        onSubmit={(e) => {
          e.preventDefault();
          void saving.run(save);
        }}
      >
        <div className="sftp-grid">
          <label>
            {t("Server", "Server")}
            <input value={form.host} onChange={(e) => set({ host: e.currentTarget.value })} placeholder="backup.example.org" required autoComplete="off" spellCheck={false} />
          </label>
          <label className="sftp-port">
            {t("Port", "Port")}
            <NumberInput min={1} max={65535} value={form.port} required live onValue={(port) => set({ port })} />
          </label>
          <label>
            {t("Benutzer", "User")}
            <input value={form.username} onChange={(e) => set({ username: e.currentTarget.value })} required autoComplete="off" spellCheck={false} />
          </label>
          <label>
            {t("Anmeldung", "Sign-in")}
            <Select value={form.auth} onChange={(e) => set({ auth: e.currentTarget.value as SftpSettings["auth"] })}>
              <option value="password">{t("Passwort", "Password")}</option>
              <option value="key">{t("Privater Schlüssel", "Private key")}</option>
            </Select>
          </label>
        </div>
        {form.auth === "password" ? (
          <label>
            {t("Passwort", "Password")}
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.currentTarget.value)}
              autoComplete="new-password"
              placeholder={state.settings.hasPassword ? t("Gespeichert – leer lassen zum Behalten", "Saved – leave empty to keep") : ""}
              required={!state.settings.hasPassword}
            />
          </label>
        ) : (
          <>
            <label>
              {t("Privater Schlüssel (OpenSSH oder PEM)", "Private key (OpenSSH or PEM)")}
              <textarea
                className="sftp-key"
                value={privateKey}
                onChange={(e) => setPrivateKey(e.currentTarget.value)}
                spellCheck={false}
                autoComplete="off"
                rows={4}
                placeholder={state.settings.hasPrivateKey ? t("Gespeichert – leer lassen zum Behalten", "Saved – leave empty to keep") : "-----BEGIN OPENSSH PRIVATE KEY-----"}
                required={!state.settings.hasPrivateKey}
              />
            </label>
            <label>
              {t("Passphrase (optional)", "Passphrase (optional)")}
              <input
                type="password"
                value={passphrase}
                onChange={(e) => setPassphrase(e.currentTarget.value)}
                autoComplete="new-password"
                placeholder={state.settings.hasPassphrase ? t("Gespeichert – leer lassen zum Behalten", "Saved – leave empty to keep") : ""}
              />
            </label>
          </>
        )}
        <div className="sftp-grid">
          <label>
            {t("Ordner auf dem Server", "Folder on the server")}
            <input value={form.directory} onChange={(e) => set({ directory: e.currentTarget.value })} placeholder="flowplan-backups" spellCheck={false} />
          </label>
          <label className="sftp-port">
            {t("Aufbewahren", "Keep")}
            <NumberInput min={1} max={365} value={form.keep} live onValue={(keep) => set({ keep })} />
          </label>
        </div>
        <small>
          {t(
            "Relativ zum Anmeldeordner oder absolut (/srv/backups). Die neuesten Sicherungen bleiben, ältere werden entfernt.",
            "Relative to the login folder or absolute (/srv/backups). The newest backups stay, older ones are removed.",
          )}
        </small>
        <SwitchRow
          label={t("Dateien mitsichern", "Include files")}
          description={t("Spiegelt die hochgeladenen Dateien nach uploads/ im Ordner.", "Mirrors the uploaded files to uploads/ in the folder.")}
          checked={form.uploads}
          onChange={(on) => set({ uploads: on })}
        />
        {form.uploads && (
          <small>
            {t(
              "Hier gelöschte Dateien wandern dort nach .deleted/ und werden erst entfernt, wenn keine aufbewahrte Sicherung sie mehr braucht – so bleibt jede Sicherung vollständig wiederherstellbar.",
              "Files deleted here move to .deleted/ there and are removed only once no kept backup needs them – so every backup stays fully restorable.",
            )}
          </small>
        )}
        <SwitchRow
          label={t("SFTP-Ziel aktiv", "SFTP target active")}
          description={t("Mit jeder geplanten Sicherung übertragen.", "Transfer with every scheduled backup.")}
          checked={form.enabled}
          onChange={(on) => set({ enabled: on })}
        />
        {state.settings.hostKey && (
          <small>
            {t("Bestätigter Hostschlüssel:", "Confirmed host key:")} <code>{state.settings.hostKey}</code>
          </small>
        )}
        <div className="move-inline">
          <ConfirmButton type="submit" className="button primary" disabled={!!busy} state={saving.state} done={t("Gespeichert", "Saved")}>
            {t("Speichern", "Save")}
          </ConfirmButton>
          {saved && (
            <ConfirmButton className="button" disabled={!!busy} icon={<PlugsConnected size={16} aria-hidden />} done={t("Verbunden", "Connected")} onClick={check}>
              {t("Verbindung testen", "Test connection")}
            </ConfirmButton>
          )}
          {saved && (
            <button
              type="button"
              className="button"
              disabled={!!busy}
              onClick={async () => {
                if (!(await confirmDanger(t("SFTP-Ziel entfernen? Die Sicherungen auf dem Server bleiben.", "Remove the SFTP target? The backups on the server stay."), t("Entfernen", "Remove")))) return;
                const next = await act("remove", { action: "remove" });
                if (next) {
                  setForm(next.settings);
                  setTest(null);
                }
              }}
            >
              {t("Entfernen", "Remove")}
            </button>
          )}
        </div>
      </form>
    </SettingGroup>
  );
}

// The run going on: the phase in words, a bar (determinate where the totals
// are known), the numbers and the time so far. The live region speaks the
// phase only when it changes, not every tick.
export function RunProgress({ run, uploads }: { run: SftpProgressState; uploads: boolean }) {
  const t = useT();
  const bar = useRef<HTMLSpanElement>(null);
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
  useEffect(() => {
    bar.current?.style.setProperty("--sftp-progress", `${Math.max(2, (share ?? 0) * 100)}%`);
  }, [share]);
  const elapsed = Math.max(0, Math.round((Date.now() - run.startedAt) / 1000));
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
      <div className="sftp-progress-head">
        <strong>{run.trigger === "scheduled" ? t("Geplante Sicherung läuft", "Scheduled backup running") : t("Sicherung läuft", "Backup running")}</strong>
        <span aria-hidden="true">{phase}</span>
        <span className="sr-only" aria-live="polite">
          {phase}
        </span>
      </div>
      <span
        ref={bar}
        className={`admin-usage-bar sftp-bar${share === null ? " indeterminate" : ""}`}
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
    t(`Flowplan-Sicherungen: ${bytes(space.folder)}`, `Flowplan backups: ${bytes(space.folder)}`),
    t(`gelesen ${ago(space.at, t)}`, `read ${ago(space.at, t)}`),
    space.error ? t(`zuletzt nicht lesbar: ${space.error}`, `last read failed: ${space.error}`) : "",
  ];
  return <>{parts.filter(Boolean).join(" · ")}</>;
}

// The row of the "Usage" tab: the space on the SFTP target as last read
// (never read here – that takes a connection).
export function SftpSpaceRow() {
  const t = useT();
  const [space, setSpace] = useState<SftpSpaceState | null | undefined>(undefined);
  const bar = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let gone = false;
    api<SftpState>("/api/admin/sftp-backup")
      .then((next) => {
        if (!gone) setSpace(next.settings.host ? next.status.space : undefined);
      })
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, []);
  const share = space && space.total ? Math.min(1, Math.max(0, (space.total - (space.free ?? 0)) / space.total)) : null;
  useEffect(() => {
    bar.current?.style.setProperty("--sftp-progress", `${Math.max(2, (share ?? 0) * 100)}%`);
  }, [share]);
  if (space === undefined) return null;
  return (
    <SettingGroup id="sftp-space" title={t("SFTP-Ziel", "SFTP target")}>
      <SettingRow label={t("Platz auf dem SFTP-Ziel", "Space on the SFTP target")} description={<SpaceText space={space} />}>
        {share !== null && (
          <span
            ref={bar}
            className="admin-usage-bar sftp-bar sftp-space-bar"
            role="meter"
            aria-label={t("Belegt auf dem SFTP-Ziel", "Used on the SFTP target")}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(share * 100)}
          >
            <span />
          </span>
        )}
      </SettingRow>
    </SettingGroup>
  );
}
