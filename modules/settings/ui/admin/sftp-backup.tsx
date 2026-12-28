"use client";
// Administration → Speicher & Sicherung → SFTP (modules/admin/sftp-backup.ts, #128):
// a further target of the scheduled backup – server, sign-in with password
// or private key, folder, how many copies stay, files along or not; the
// host key is confirmed on "Test connection" (trust on first use) and a
// changed key needs a confirmation again. Secrets are sent once and never
// shown again. "Back up now" runs on the server in the background; while a
// run is going on – also after a reload or on another device – the card
// shows its phase and progress, polling every 2 s while the tab is visible.
// The space on the target is shown here and in the "Usage" tab.
import { formatDateTime } from "@/modules/ui/clock";
import { useCallback, useState } from "react";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { CloudArrowUp, MagicWand, PlugsConnected, ShieldCheck, Warning } from "@phosphor-icons/react";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { useSubscription } from "@/modules/ui/ui/effects";
import { ConfirmButton, useConfirm } from "@/modules/ui/ui/confirm-button";
import { adminRequestError } from "../admin-directory";
import { useT } from "@/modules/i18n/ui/i18n";
import { confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { api, ApiError } from "@/modules/ui/ui/ui";
import { SettingGroup, SettingRow, SwitchRow } from "@/modules/settings-kit/ui/settings-ui";
import { StatusBadge } from "@/modules/ui/ui/form-primitives";
import { bytes } from "@/modules/admin/ui/admin-storage";
import { Select } from "@/modules/ui/ui/select";
import { useDocs } from "./parts";
import { ago } from "./format";
import { RunProgress, SpaceText, type SftpCommand, type SftpSettings, type SftpSpaceState, type SftpState, type SftpTest } from "./sftp-backup-parts";
import dynamic from "@/modules/ui/ui/lazy-view";
// The setup wizard loads when it opens (the settings bundle stays small).
const BackupTargetWizard = dynamic(() => import("../backup-target-wizard").then((m) => ({ default: m.BackupTargetWizard })), { ssr: false });

const POLL_MS = 2000;

export function SftpBackup({ onError, onChange }: { onError: (message: string) => void; onChange?: () => void | Promise<void> }) {
  const t = useT();
  const docs = useDocs();
  const [state, setState] = useState<SftpState | null>(null);
  const [form, setForm] = useState<SftpSettings | null>(null);
  // Secrets: empty means "keep the stored one".
  const [password, setPassword] = useState("");
  const [privateKey, setPrivateKey] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [busy, setBusy] = useState("");
  const [test, setTest] = useState<SftpTest | null>(null);
  const [note, setNote] = useState("");
  const saving = useConfirm();
  // "Backup-Ziel einrichten …" (modules/settings/ui/backup-target-wizard.tsx).
  const [wizard, setWizard] = useState(false);
  const load = useCallback(async (signal?: AbortSignal) => {
    const next = await api<SftpState>("/api/admin/sftp-backup", undefined, {}, signal);
    if (signal?.aborted) return;
    setState(next);
    setForm(next.settings);
  }, []);
  const refresh = useCallback((signal?: AbortSignal) => {
    load(signal).catch((e) => {
      if (!signal?.aborted) onError(adminRequestError(e, t));
    });
  }, [load, onError, t]);
  useSubscription(() => {
    const controller = new AbortController();
    refresh(controller.signal);
    return () => controller.abort();
  }, [refresh]);
  const running = !!state?.status.run?.running;
  // While a run is going on: its progress every 2 s, only while the tab is
  // visible; at its end the outcome (and the status line of the page).
  const runId = running ? state?.status.run?.id : null;
  const changedRef = useLiveRef(onChange);
  const notifyChange = useCallback(async () => {
    try {
      await changedRef.current?.();
    } catch (e) {
      onError(adminRequestError(e, t));
    }
  }, [changedRef, onError, t]);
  useSubscription(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;
    let pending = false;
    const schedule = () => {
      pending = false;
      if (!stopped && !document.hidden) timer = setTimeout(poll, POLL_MS);
    };
    const poll = () => {
      timer = null;
      if (stopped || pending || document.hidden) return;
      pending = true;
      api<SftpState>("/api/admin/sftp-backup")
        .then((next) => {
          if (stopped) return;
          // Only the status: the form may hold what is being typed.
          setState((before) => (before ? { ...before, status: next.status } : next));
          if (next.status.run?.running) schedule();
          else {
            stopped = true;
            return notifyChange();
          }
        })
        .catch(schedule);
    };
    const visible = () => {
      if (document.hidden) {
        if (timer) clearTimeout(timer);
        timer = null;
      } else if (!timer) poll();
    };
    if (runId) {
      schedule();
      document.addEventListener("visibilitychange", visible);
    }
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [runId, notifyChange]);
  const act = async (key: string, body: SftpCommand) => {
    setBusy(key);
    setNote("");
    const work = async () => {
      try {
        const next = await api<SftpState>("/api/admin/sftp-backup", body);
        setState(next);
        return next;
      } catch (e) {
        const echoed = e instanceof ApiError && [password, privateKey, passphrase].some((value) => value && e.message.includes(value));
        onError(adminRequestError(echoed ? undefined : e, t));
        return null;
      }
    };
    return await work().finally(() => {
      setBusy("");
    });
  };
  if (!state || !form) return null;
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
        ...(!!password && { password }),
        ...(!!privateKey && { privateKey }),
        ...(!!passphrase && { passphrase }),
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
        setNote(t(`Verbindung in Ordnung · ${next.test.backups} Sicherungen im Ordner`, `Connection fine · ${next.test.backups} backups in the folder`));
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
            <MagicWand size={16} aria-hidden /> {t("Backup-Ziel einrichten …", "Set up a backup target …")}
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
            refresh();
            return notifyChange();
          }}
        />
      )}
      {note && (
        <p className="setting-row admin-note m-[0] text-secondary-text [font-size:var(--text-md)]" role="status">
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
                : `${formatDateTime(new Date(last.at), LOCALE_TAG)} (${ago(last.at, t)}) · ${last.name} (${bytes(last.bytes)})${state.settings.uploads ? ` · ${t(`${last.files} Dateien neu, ${last.removed} nach .deleted/ verschoben`, `${last.files} files new, ${last.removed} moved to .deleted/`)}` : ""}`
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
                    "Vergleiche den Fingerabdruck mit dem des Servers (ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub). Erst nach der Bestätigung meldet sich K-Note dort an.",
                    "Compare the fingerprint with the server's (ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub). K-Note signs in only after you confirm.",
                  )}
            </p>
            <dl className="move-facts display-grid grid-cols-[max-content_minmax(0,_1fr)] gap-[theme(--spacing-fixed-4)_theme(--spacing-fixed-12)] m-[0] [font-size:var(--text-md)]">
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
            <div className="move-inline flex-wrap items-center mt-fixed-4">
              <button type="button" className={`button ${test.state === "changed" ? "danger" : "primary"}`} disabled={!!busy} onClick={() => trust(test.fingerprint)}>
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
          return saving.run(save);
        }}
      >
        <div className="sftp-grid display-grid gap-[theme(--spacing-fixed-8)_theme(--spacing-fixed-12)] max-w-fixed-480">
          <label>
            {t("Server", "Server")}
            <input value={form.host} onChange={(e) => set({ host: e.currentTarget.value })} placeholder="backup.example.org" required autoComplete="off" spellCheck={false} />
          </label>
          <label className="sftp-port">
            {t("Port", "Port")}
            <input type="number" min={1} max={65535} value={form.port} onChange={(e) => set({ port: Number(e.currentTarget.value) || 22 })} required />
          </label>
          <label>
            {t("Benutzer", "User")}
            <input value={form.username} onChange={(e) => set({ username: e.currentTarget.value })} required autoComplete="off" spellCheck={false} />
          </label>
          <label>
            {t("Anmeldung", "Sign-in")}
            <Select value={form.auth} onChange={(e) => {
              const auth = e.currentTarget.value;
              if (auth === "password" || auth === "key") set({ auth });
            }}>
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
                className="sftp-key [font-family:var(--font-mono)] resize-y"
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
        <div className="sftp-grid display-grid gap-[theme(--spacing-fixed-8)_theme(--spacing-fixed-12)] max-w-fixed-480">
          <label>
            {t("Ordner auf dem Server", "Folder on the server")}
            <input value={form.directory} onChange={(e) => set({ directory: e.currentTarget.value })} placeholder="flowplan-backups" spellCheck={false} />
          </label>
          <label className="sftp-port">
            {t("Aufbewahren", "Keep")}
            <input type="number" min={1} max={365} value={form.keep} onChange={(e) => set({ keep: Math.min(365, Math.max(1, Number(e.currentTarget.value) || 1)) })} />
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
        <div className="move-inline flex-wrap items-center mt-fixed-4">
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
                try {
                  if (!(await confirmDanger(t("SFTP-Ziel entfernen? Die Sicherungen auf dem Server bleiben.", "Remove the SFTP target? The backups on the server stay."), t("Entfernen", "Remove")))) return;
                  const next = await act("remove", { action: "remove" });
                  if (next) {
                    setForm(next.settings);
                    setTest(null);
                  }
                } catch (e) {
                  onError(adminRequestError(e, t));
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

// The row of the "Usage" tab: the space on the SFTP target as last read
// (never read here – that takes a connection).
export function SftpSpaceRow() {
  const t = useT();
  const [error, setError] = useState("");
  const [space, setSpace] = useState<SftpSpaceState | null | undefined>(undefined);
  const readSpace = useCallback(async (signal: AbortSignal) => {
    try {
      return await api<SftpState>("/api/admin/sftp-backup", undefined, {}, signal);
    } catch (e) {
      throw new Error(adminRequestError(e, t));
    }
  }, [t]);
  useAbortableTask(readSpace, {
    onSuccess(next) {
      setError("");
      setSpace(next.settings.host ? next.status.space : undefined);
    },
    onError: (e) => setError(e.message),
  });
  const share = space && space.total ? Math.min(1, Math.max(0, (space.total - (space.free ?? 0)) / space.total)) : null;
  if (error) return <p role="alert">{error}</p>;
  if (space === undefined) return null;
  return (
    <SettingGroup id="sftp-space" title={t("SFTP-Ziel", "SFTP target")}>
      <SettingRow label={t("Platz auf dem SFTP-Ziel", "Space on the SFTP target")} description={<SpaceText space={space} />}>
        {share !== null && (
          <span
            ref={(bar) => bar?.style.setProperty("--sftp-progress", `${Math.max(2, share * 100)}%`)}
            className="admin-usage-bar block rounded-[theme(--spacing-fixed-999)] [background:var(--hover)] overflow-hidden sftp-bar sftp-space-bar max-w-full"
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
