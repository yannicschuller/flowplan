"use client";
// "Restore from a backup" on the setup screen of a new instance (#128,
// modules/admin/setup-restore.ts): upload a backup file, or fetch the newest one from
// an S3 bucket or SFTP server, with the key when it is encrypted. Only
// offered while the instance has no account; the setup link's token (when
// FLOWPLAN_SETUP_TOKEN is set) goes along with every request.
import { AuthNotice, authMessage, authRefusal } from "./auth-action";
import { displayDateTime } from "@/modules/shared/display-date";
import { useInterval } from "@/modules/ui/ui/browser-effects";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { useRef, useState, type FormEvent } from "react";
import { CheckCircle, CloudArrowDown, ShieldCheck, SpinnerGap, UploadSimple } from "@phosphor-icons/react";
import { serverMessage } from "@/modules/i18n/server-message";
import type { RestoreProgress, RestoreResult } from "@/modules/shared/restore-types";
import { useT } from "@/modules/i18n/ui/i18n";
import { PasswordInput } from "@/modules/ui/ui/password-input";
import { cn } from "@/modules/ui/cn";
import { RESTORE_DONE_ICON } from "./restore-parts";

type Source = "file" | "s3" | "sftp";
type UploadReply = { result?: RestoreResult; error?: string; needsKey?: boolean };

// The setup screen's parts (Tailwind, unit U4+), in the sign-in's column.
// `setup-restore` and `setup-restore-form` stay for
// tests/browser/setup-restore.spec.ts; `no-select` on the tabs: the chrome
// rule of app/globals.css matched the old class name (`-tabs`).
const ROOT = "setup-restore display-grid gap-3.5 text-left";
const DONE = "flex items-center gap-2 font-semibold text-foreground!";
const TABS = "no-select flex gap-1 p-0.75 border border-border rounded-control bg-surface";
const TAB = "flex-1 py-1.75 px-2.5 border-none rounded-control text-secondary-text font-tab cursor-pointer";
const TAB_ON = "[background:var(--bg)] text-foreground shadow-tab";
// The old `background` shorthands (colour plus the initial position, 0% 0%).
const TAB_OFF = "[background:transparent]";
const KEY = "display-grid gap-1.25 m-0 text-md font-[550] text-secondary-text";
const FIELD = "w-full py-2.5 px-3 border border-border rounded-control bg-background text-foreground";
const ROW = "display-grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-2.5 admin-xs:grid-cols-[minmax(0,1fr)]";
const ROW_PORT = "display-grid grid-cols-[minmax(0,1fr)_6rem] gap-2.5 admin-xs:grid-cols-[minmax(0,1fr)]";
const ENDPOINT = "/api/setup/restore";

const size = (n: number) => (n >= 1073741824 ? `${(n / 1073741824).toFixed(1)} GB` : n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export function SetupRestore({ onCancel }: { onCancel: () => void }) {
  const t = useT();
  const [source, setSource] = useState<Source>("file");
  const [key, setKey] = useState("");
  const [askKey, setAskKey] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [uploaded, setUploaded] = useState<{ done: number; total: number } | null>(null);
  const [progress, setProgress] = useState<RestoreProgress | null>(null);
  const [result, setResult] = useState<RestoreResult | null>(null);
  const [fingerprint, setFingerprint] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const keyInput = useRef<HTMLInputElement>(null);
  const [setup] = useState(() => new URLSearchParams(globalThis.location?.search).get("setup") || "");
  const headers = (extra: Record<string, string> = {}) => ({ "X-Flowplan-Setup": setup, ...extra });
  const fail = (message: string, needsKey = false) => {
    setError(message);
    setBusy(false);
    if (needsKey) setAskKey(true);
  };
  // Asked for the key: the field takes the focus once it is enabled again.
  const keyRequest = askKey && !busy ? error : null;
  useLayoutSync(() => {
    if (keyRequest !== null) keyInput.current?.focus();
  }, [keyRequest]);

  // A restore from S3 or SFTP runs on the server: its progress every second.
  const running = !!progress && progress.phase !== "done" && progress.phase !== "error";
  useInterval(async () => {
    try {
      const r = await fetch(ENDPOINT, { headers: headers(), cache: "no-store" });
      const data = await r.json();
      if (!r.ok) return fail(serverMessage(data.error));
      const next: RestoreProgress | null = data.progress;
      setProgress(next);
      if (next?.phase === "done") {
        setResult(next.result);
        setBusy(false);
      } else if (next?.phase === "error") fail(serverMessage(next.error || ""), next.needsKey);
    } catch {}
  }, running ? 1000 : null);

  const upload = (file: File) => {
    setError("");
    setBusy(true);
    setUploaded({ done: 0, total: file.size });
    // XMLHttpRequest for the upload's progress; the file is streamed.
    const xhr = new XMLHttpRequest();
    xhr.open("POST", ENDPOINT);
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    for (const [name, value] of Object.entries(headers({ "X-Flowplan-Backup-Key": key.trim(), "X-Flowplan-File-Name": encodeURIComponent(file.name) }))) xhr.setRequestHeader(name, value);
    xhr.upload.onprogress = (e) => setUploaded({ done: e.loaded, total: e.total || file.size });
    xhr.onload = () => {
      let data: UploadReply;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        data = {};
      }
      setUploaded(null);
      if (xhr.status >= 200 && xhr.status < 300 && data.result) {
        setResult(data.result);
        setBusy(false);
      } else fail(serverMessage(data.error || t("Wiederherstellung fehlgeschlagen.", "Restore failed.")), data.needsKey);
    };
    xhr.onerror = () => {
      setUploaded(null);
      fail(t("Keine Verbindung – bitte erneut versuchen.", "No connection – try again."));
    };
    xhr.send(file);
  };

  const post = async (body: { action: Source | "probe-sftp"; target: ReturnType<typeof target>; key?: string }) => {
    const r = await fetch(ENDPOINT, { method: "POST", headers: headers({ "Content-Type": "application/json" }), body: JSON.stringify(body) });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new AuthNotice(authRefusal(r.status, serverMessage(data?.error), body, setup)), { needsKey: !!data?.needsKey });
    return data;
  };
  const target = (form: HTMLFormElement) => {
    const value = (name: string) => String(new FormData(form).get(name) ?? "");
    return source === "s3"
      ? { endpoint: value("endpoint"), bucket: value("bucket"), region: value("region"), prefix: value("prefix"), accessKeyId: value("accessKeyId"), secretAccessKey: value("secretAccessKey") }
      : {
          host: value("host"),
          port: Number(value("port")) || 22,
          username: value("username"),
          password: value("password"),
          privateKey: value("privateKey"),
          passphrase: value("passphrase"),
          directory: value("directory"),
          fingerprint,
        };
  };
  const remote = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      if (source === "sftp" && !(fingerprint && confirmed)) {
        const data = await post({ action: "probe-sftp", target: target(e.currentTarget) });
        setFingerprint(String(data.fingerprint));
        setConfirmed(false);
        setBusy(false);
        return;
      }
      const data = await post({ action: source, target: target(e.currentTarget), key: key.trim() });
      setProgress(data.progress);
    } catch (err) {
      fail(authMessage(err), err instanceof AuthNotice && "needsKey" in err && err.needsKey === true);
    }
  };

  if (result)
    return (
      <div className={ROOT} role="status">
        <p className={DONE}>
          <CheckCircle size={22} weight="fill" aria-hidden className={RESTORE_DONE_ICON} />
          {result.restart ? t("Sicherung geprüft – fast fertig.", "Backup checked – almost done.") : t("Wiederhergestellt.", "Restored.")}
        </p>
        <p>
          {result.createdAt ? `${t("Stand vom", "State of")} ${displayDateTime(new Date(result.createdAt))}: ` : ""}
          {t(
            `${result.users} Konten, ${result.workspaces} Arbeitsbereiche, ${result.pages} Seiten, ${result.files} Dateien.`,
            `${result.users} accounts, ${result.workspaces} workspaces, ${result.pages} pages, ${result.files} files.`,
          )}
        </p>
        {result.missingFiles > 0 && (
          <p className="callout">
            {source === "file"
              ? t(
                  `${result.missingFiles} Dateien sind weder in der Sicherung noch im Dateispeicher, diese Anhänge fehlen. Lagen die Dateien der alten Instanz in S3 oder auf einem SFTP-Server, stelle von dort wieder her.`,
                  `${result.missingFiles} files are neither in the backup nor in the file storage, so those attachments are missing. If the old instance kept its files in S3 or on an SFTP server, restore from there.`,
                )
              : t(
                  `${result.missingFiles} Dateien wurden an der Quelle nicht gefunden, diese Anhänge fehlen.`,
                  `${result.missingFiles} files were not found at the source, so those attachments are missing.`,
                )}
          </p>
        )}
        {result.restart && (
          <p className="callout">
            {result.restartFor === "processes"
              ? t(
                  "K-Note läuft in mehreren Prozessen: Bitte den Container jetzt neu starten (docker compose restart). Beim Start wird die Sicherung übernommen.",
                  "K-Note runs in several processes: please restart the container now (docker compose restart). The backup is applied on start.",
                )
              : t(
                  "Litestream läuft: Bitte den Container jetzt neu starten (docker compose restart). Beim Start wird die Sicherung übernommen.",
                  "Litestream is running: please restart the container now (docker compose restart). The backup is applied on start.",
                )}
          </p>
        )}
        {result.keyHint && (
          <p className="callout">
            {t(
              "Trage den eingegebenen Schlüssel als FLOWPLAN_ENCRYPTION_KEY ein, damit neue Sicherungen wieder verschlüsselt sind und gespeicherte Geheimnisse lesbar bleiben.",
              "Set the key you entered as FLOWPLAN_ENCRYPTION_KEY so new backups are encrypted again and stored secrets stay readable.",
            )}
          </p>
        )}
        {!result.restart && (
          <a className="button primary wide" href="/login">
            {t("Mit einem Konto der Sicherung anmelden", "Sign in with an account of the backup")}
          </a>
        )}
      </div>
    );

  const share = uploaded ? (uploaded.total ? uploaded.done / uploaded.total : 0) : progress && progress.bytesTotal ? progress.bytesDone / progress.bytesTotal : 0;
  const phase = uploaded
    ? uploaded.done < uploaded.total
      ? t("Wird hochgeladen …", "Uploading …")
      : t("Wird geprüft …", "Checking …")
    : progress
      ? {
          connect: t("Verbindet …", "Connecting …"),
          download: t("Lädt die Sicherung …", "Downloading the backup …"),
          check: t("Wird geprüft …", "Checking …"),
          files: t(`Dateien ${progress.filesDone} / ${progress.filesTotal}`, `Files ${progress.filesDone} / ${progress.filesTotal}`),
          apply: t("Wird übernommen …", "Applying …"),
          done: t("Fertig", "Done||state"),
          error: t("Fehlgeschlagen", "Failed"),
        }[progress.phase]
      : "";
  return (
    <div className={ROOT}>
      <p>
        {t(
          "Übernimm eine bestehende Instanz: eine geplante Sicherung (.sqlite, .sqlite.enc) oder die Sicherung der gesamten Instanz (.zip, .zip.enc) – hochgeladen oder direkt aus S3 oder per SFTP. Danach meldest du dich mit den Konten der Sicherung an.",
          "Take over an existing instance: a scheduled backup (.sqlite, .sqlite.enc) or the backup of the whole instance (.zip, .zip.enc) – uploaded or straight from S3 or via SFTP. Afterwards you sign in with the accounts of the backup.",
        )}
      </p>
      {error && (
        <div role="alert" className="error">
          {error}
        </div>
      )}
      <div className={TABS} role="tablist" aria-label={t("Woher die Sicherung kommt", "Where the backup comes from")}>
        {(
          [
            ["file", t("Datei", "File")],
            ["s3", "S3"],
            ["sftp", "SFTP"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={source === value}
            className={cn(TAB, source === value ? TAB_ON : TAB_OFF)}
            disabled={busy}
            onClick={() => {
              setSource(value);
              setError("");
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <label className={KEY}>
        {askKey ? t("Schlüssel der Sicherung", "Key of the backup") : t("Schlüssel, falls verschlüsselt (optional)", "Key if encrypted (optional)")}
        <PasswordInput
          ref={keyInput}
          autoComplete="off"
          spellCheck={false}
          value={key}
          onChange={(e) => setKey(e.currentTarget.value)}
          placeholder="FLOWPLAN_ENCRYPTION_KEY"
          className={cn(FIELD, "font-setup-field", askKey && "border-signal")}
          disabled={busy}
        />
      </label>
      {source === "file" ? (
        <label className={`button primary wide file-label${busy ? " disabled" : ""}`}>
          {busy ? <SpinnerGap className="spin" aria-hidden /> : <UploadSimple size={18} aria-hidden />}
          {busy ? t("Läuft …", "Working …") : t("Sicherung auswählen", "Choose backup")}
          <input
            type="file"
            accept=".sqlite,.dump,.enc,.zip,application/zip,application/octet-stream"
            hidden
            aria-label={t("Sicherung hochladen", "Upload backup")}
            disabled={busy}
            onChange={(e) => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = "";
              if (file) upload(file);
            }}
          />
        </label>
      ) : (
        <form method="post" action="/api/auth/no-script" className="login-form setup-restore-form mb-0" onSubmit={remote} key={source}>
          {source === "s3" ? (
            <>
              <label>
                {t("Adresse (Endpoint)", "Address (endpoint)")}
                <input name="endpoint" type="url" required placeholder="https://s3.eu-central-1.amazonaws.com" />
              </label>
              <label>
                Bucket
                <input name="bucket" required />
              </label>
              <div className={ROW}>
                <label>
                  {t("Region", "Region")}
                  <input name="region" placeholder="us-east-1" />
                </label>
                <label>
                  {t("Ordner (Präfix)", "Folder (prefix)")}
                  <input name="prefix" defaultValue="flowplan" />
                </label>
              </div>
              <label>
                {t("Zugangsschlüssel (Access Key ID)", "Access key ID")}
                <input name="accessKeyId" required autoComplete="off" spellCheck={false} />
              </label>
              <label>
                {t("Geheimer Schlüssel", "Secret access key")}
                <PasswordInput name="secretAccessKey" required autoComplete="off" />
              </label>
            </>
          ) : (
            <>
              <div className={ROW_PORT}>
                <label>
                  {t("Server", "Server")}
                  <input name="host" required spellCheck={false} onChange={() => setFingerprint("")} />
                </label>
                <label>
                  Port
                  <input name="port" type="number" min={1} max={65535} defaultValue={22} onChange={() => setFingerprint("")} />
                </label>
              </div>
              <label>
                {t("Benutzer", "User")}
                <input name="username" required autoComplete="off" spellCheck={false} />
              </label>
              <label>
                {t("Passwort", "Password")}
                <PasswordInput name="password" autoComplete="off" />
              </label>
              <details className="display-grid gap-2.5 text-md text-secondary-text [&_label]:mt-2.5">
                <summary>{t("Stattdessen mit privatem Schlüssel", "With a private key instead")}</summary>
                <label>
                  {t("Privater Schlüssel", "Private key")}
                  <textarea className={cn(FIELD, "font-setup-code")} name="privateKey" rows={3} spellCheck={false} placeholder="-----BEGIN OPENSSH PRIVATE KEY-----" />
                </label>
                <label>
                  {t("Passphrase (optional)", "Passphrase (optional)")}
                  <PasswordInput name="passphrase" autoComplete="off" />
                </label>
              </details>
              <label>
                {t("Ordner auf dem Server", "Folder on the server")}
                <input name="directory" defaultValue="flowplan-backups" spellCheck={false} />
              </label>
              {fingerprint && (
                <div className="flex gap-2.5 py-2.5 px-3 border border-border rounded-[0.5625rem] bg-surface">
                  <ShieldCheck size={18} aria-hidden />
                  <div className="display-grid gap-1.5 min-w-0">
                    <small>{t("Hostschlüssel des Servers – vergleiche ihn, bevor du dich anmeldest:", "The server's host key – compare it before you sign in:")}</small>
                    <code className="[font-family:var(--font-mono)] text-sm wrap-anywhere">{fingerprint}</code>
                    <label className="flex items-center gap-2">
                      <input className="w-auto" type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.currentTarget.checked)} />
                      {t("Der Fingerabdruck stimmt", "The fingerprint matches")}
                    </label>
                  </div>
                </div>
              )}
            </>
          )}
          <button className="button primary wide" disabled={busy || (source === "sftp" && !!fingerprint && !confirmed)}>
            {busy ? <SpinnerGap className="spin" aria-hidden /> : source === "sftp" && !fingerprint ? <ShieldCheck size={18} aria-hidden /> : <CloudArrowDown size={18} aria-hidden />}
            {source === "sftp" && !fingerprint ? t("Hostschlüssel prüfen", "Check the host key") : t("Neueste Sicherung holen", "Fetch the newest backup")}
          </button>
        </form>
      )}
      {(uploaded || running) && (
        <div className="move-progress display-grid gap-fixed-6 text-md" role="status" aria-live="polite">
          <div className="move-progress-head flex flex-wrap justify-between gap-fixed-8">
            <span>{phase}</span>
            {uploaded ? <span>{`${size(uploaded.done)} / ${size(uploaded.total)}`}</span> : progress && progress.bytesTotal ? <span>{`${size(progress.bytesDone)} / ${size(progress.bytesTotal)}`}</span> : null}
          </div>
          <span className="admin-usage-bar block rounded-fixed-999 bg-hover overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)} aria-label={t("Fortschritt", "Progress")}>
            <span style={{ width: `${Math.max(2, share * 100)}%` }} />
          </span>
        </div>
      )}
      <small className="muted">
        {t(
          "Gespeicherte Geheimnisse (Authenticator-Apps, API-Schlüssel) lassen sich nur mit demselben FLOWPLAN_ENCRYPTION_KEY oder FLOWPLAN_SECRETS_KEY lesen wie vorher.",
          "Stored secrets (authenticator apps, API keys) can only be read with the same FLOWPLAN_ENCRYPTION_KEY or FLOWPLAN_SECRETS_KEY as before.",
        )}
      </small>
      <p className="login-switch text-center">
        <button type="button" className="text-button" onClick={onCancel} disabled={busy}>
          {t("Zurück zum ersten Konto", "Back to the first account")}
        </button>
      </p>
    </div>
  );
}
