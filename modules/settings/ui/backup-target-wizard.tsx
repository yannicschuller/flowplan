"use client";
// "Backup-Ziel einrichten": the SFTP target of the scheduled backup
// (modules/admin/sftp-backup.ts) step by step, on the step dialog
// (modules/ui/ui/step-dialog.tsx), opened from Administration → Speicher &
// Sicherung → SFTP-Ziel while none is set up. The form there stays for
// changing it afterwards.
//
//   1 Ziel          a Hetzner Storage Box (the quick way: the login gives
//                   host and port 23) or any SFTP server; S3 is set in the
//                   environment and only named here
//   2 Verbindung    server, port, user, folder (modules/admin/backup-setup.ts checks
//                   them as the server will)
//   3 Schlüssel     private key (recommended; how to make one and put its
//                   public half on the server, install-ssh-key on the box)
//                   or password – type=password, sent once, never shown
//   4 Hostschlüssel the connection is saved (not active yet), the server's
//                   fingerprint fetched and confirmed (trust on first use)
//   5 Test          "Verbindung testen": signs in, writes a test file, reads
//                   the free space
//   6 Zeitplan      scheduled backup on, daily or hourly, copies kept, files
//                   along (skippable)
//   7 Erste Sicherung  run the first backup right away (skippable)
//   8 Zusammenfassung  then "Einrichten" makes the target active, saves the
//                   schedule and starts the run – whose progress shows
//
// Everything goes through /api/admin/sftp-backup and the admin command
// admin.settings, as the settings form does: same checks, same activity
// log (never with a secret). A failure says what is saved and what not.
import { errorMessage } from "@/modules/platform/error-message";
import { useState } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";
import { Cloud, HardDrives, Key, Password, ShieldCheck } from "@phosphor-icons/react";
import {
  DEFAULT_BACKUP_FOLDER,
  STORAGE_BOX_PORT,
  keyCommands,
  keptSpan,
  sftpProblem,
  storageBoxLogin,
  targetProblems,
  type BackupTargetKind,
  type SftpProblem,
  type TargetProblem,
} from "@/modules/admin/backup-setup";
import { ConfirmButton } from "@/modules/ui/ui/confirm-button";
import { useT } from "@/modules/i18n/ui/i18n";
import { api } from "@/modules/ui/ui/ui";
import { StepDialog, type StepDialogStep } from "@/modules/ui/ui/step-dialog";
import { Switch } from "@/modules/ui/ui/form-primitives";
import { showToast } from "@/modules/ui/ui/toast";
import { useAdminData } from "./admin-context";
import { RunProgress, SpaceText, type SftpCommand, type SftpState, type SftpTest } from "./admin/sftp-backup-parts";
import { CopyBlock, CopyValue, SetupNote, SetupSummary, SetupTiles, type SummaryRow } from "@/modules/settings-kit/ui/setup-wizard-parts";

type T = (de: string, en: string) => string;
type Draft = {
  kind: BackupTargetKind;
  box: string;
  host: string;
  port: number;
  username: string;
  directory: string;
  auth: "key" | "password";
  password: string;
  privateKey: string;
  passphrase: string;
  schedule: boolean;
  hourly: boolean;
  keep: number;
  uploads: boolean;
  firstRun: boolean;
};
const POLL_MS = 2000;
const URL_SFTP = "/api/admin/sftp-backup";

// What the connection is: the fields and secrets that were saved together
// (a change after saving needs saving again).
const connectionOf = (d: Draft) => JSON.stringify([d.host.trim(), d.port, d.username.trim(), d.directory.trim(), d.auth, d.auth === "key" ? [d.privateKey, d.passphrase] : d.password]);

function problemText(t: T, problem: SftpProblem, storageBox: boolean) {
  switch (problem) {
    case "auth":
      return storageBox
        ? t(
            "Die Storage Box lehnt die Anmeldung ab. Prüfe den Benutzer (u123456 bzw. u123456-sub1) und ob der öffentliche Schlüssel auf der Box liegt (install-ssh-key). Bei einem Unterkonto müssen „SSH-Support“ und „Externe Erreichbarkeit“ an sein.",
            "The Storage Box refuses the sign-in. Check the user (u123456 or u123456-sub1) and that the public key is on the box (install-ssh-key). For a sub-account, “SSH support” and “External reachability” must be on.",
          )
        : t("Der Server lehnt die Anmeldung ab: Benutzer, Passwort oder Schlüssel passen nicht – oder der öffentliche Schlüssel steht noch nicht in ~/.ssh/authorized_keys.", "The server refuses the sign-in: user, password or key do not match – or the public key is not in ~/.ssh/authorized_keys yet.");
    case "timeout":
      return t("Der Server antwortet nicht. Meist blockiert eine Firewall den Port – oder der Port stimmt nicht (Storage Box: 23).", "The server does not answer. Usually a firewall blocks the port – or the port is wrong (Storage Box: 23).");
    case "dns":
      return t("Diesen Servernamen gibt es nicht. Prüfe die Schreibweise.", "This server name does not exist. Check the spelling.");
    case "unreachable":
      return t("Der Server ist nicht erreichbar: Er lehnt die Verbindung auf diesem Port ab oder ist aus. Prüfe Port und Firewall.", "The server cannot be reached: it refuses the connection on this port or is down. Check the port and the firewall.");
    case "key":
      return t("Der private Schlüssel lässt sich nicht lesen. Füge die ganze Datei ein (mit -----BEGIN … und -----END …) und prüfe die Passphrase.", "The private key cannot be read. Paste the whole file (with -----BEGIN … and -----END …) and check the passphrase.");
    case "folder":
      return t("Der Ordner lässt sich nicht erstellen oder beschreiben. Prüfe den Pfad und die Rechte des Benutzers.", "The folder cannot be created or written. Check the path and the user's rights.");
    case "hostkey":
      return t("Der Hostschlüssel ist noch nicht bestätigt.", "The host key is not confirmed yet.");
    case "decrypt":
      return t("Die gespeicherten Zugangsdaten lassen sich nicht mehr entschlüsseln – gib das Passwort oder den Schlüssel neu ein.", "The stored credentials can no longer be decrypted – enter the password or the key again.");
    default:
      return t("Prüfe Server, Port und Anmeldung.", "Check server, port and sign-in.");
  }
}

function targetProblemText(t: T, problem: TargetProblem) {
  return {
    host: t("Gib den Server an (Name oder IP-Adresse).", "Enter the server (name or IP address)."),
    port: t("Der Port ist eine Zahl von 1 bis 65535.", "The port is a number from 1 to 65535."),
    user: t("Gib den Benutzer an.", "Enter the user."),
    folder: t("Der Ordner darf kein „..“ und keinen Backslash enthalten.", "The folder may not contain “..” or a backslash."),
    storagebox: t("Gib den Benutzer der Storage Box an: u123456 oder für ein Unterkonto u123456-sub1.", "Enter the Storage Box user: u123456, or u123456-sub1 for a sub-account."),
  }[problem];
}

export function BackupTargetWizard({ onClose }: { onClose: () => void }) {
  const t = useT();
  const { data, load, onError } = useAdminData();
  const [initial] = useState<Draft>(() => ({
    kind: "storagebox",
    box: "",
    host: "",
    port: STORAGE_BOX_PORT,
    username: "",
    directory: DEFAULT_BACKUP_FOLDER,
    auth: "key",
    password: "",
    privateKey: "",
    passphrase: "",
    schedule: data?.settings.backupSchedule ?? true,
    hourly: data?.settings.backupInterval === "hourly",
    keep: 14,
    uploads: true,
    firstRun: true,
  }));
  const [draft, setDraft] = useState<Draft>(initial);
  const [step, setStep] = useState(0);
  // The connection as saved (connectionOf), its confirmed host key, the
  // last test and what the server said.
  const [saved, setSaved] = useState<string | null>(null);
  const [hostKey, setHostKey] = useState<string | null>(null);
  const [test, setTest] = useState<SftpTest | null>(null);
  const [space, setSpace] = useState<SftpState["status"]["space"]>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [failure, setFailure] = useState<{ saved: string[]; missing: string[]; message: string } | null>(null);
  const [running, setRunning] = useState<SftpState | null>(null);
  const box = draft.kind === "storagebox";
  const current = connectionOf(draft);
  const savedNow = saved === current;
  const confirmed = savedNow && !!hostKey;
  const tested = confirmed && test?.state === "ok";
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial) || !!saved;

  const change = (patch: Partial<Draft>) => {
    setFailure(null);
    setDraft((d) => ({ ...d, ...patch }));
  };
  const chooseKind = (kind: BackupTargetKind) => {
    const login = storageBoxLogin(draft.box);
    change(kind === "storagebox" ? { kind, port: STORAGE_BOX_PORT, host: login?.host ?? "", username: login?.user ?? "" } : { kind, port: 22, host: "", username: "" });
  };
  const call = async (key: string, body: SftpCommand) => {
    setBusy(key);
    setError("");
    try {
      const next = await api<SftpState>(URL_SFTP, body);
      setSpace(next.status.space);
      return next;
    } catch (e) {
      setError(errorMessage(e) ?? "");
      return null;
    } finally {
      setBusy("");
    }
  };
  const connection = (enabled: boolean, secrets: boolean) => ({
    enabled,
    host: draft.host.trim(),
    port: draft.port,
    username: draft.username.trim(),
    auth: draft.auth,
    directory: draft.directory.trim() || DEFAULT_BACKUP_FOLDER,
    keep: draft.keep,
    uploads: draft.uploads,
    ...(secrets && (draft.auth === "key" ? { privateKey: draft.privateKey, ...(!!draft.passphrase && { passphrase: draft.passphrase }) } : { password: draft.password })),
  });
  const runTest = async () => {
    const next = await call("test", { action: "test" });
    if (next?.test) setTest(next.test);
    return next?.test?.state === "ok";
  };
  // Saves the connection (not active yet) and fetches the host key.
  const saveAndFetch = async () => {
    setTest(null);
    const next = await call("save", { action: "save", settings: connection(false, true) });
    if (!next) return;
    setSaved(current);
    setHostKey(next.settings.hostKey);
    await runTest();
  };
  const trust = async (fingerprint: string) => {
    const next = await call("trust", { action: "trust", fingerprint });
    if (!next) return;
    setHostKey(next.settings.hostKey);
    await runTest();
  };

  const finish = async () => {
    if (busy) return;
    if (!tested) {
      setStep(4);
      return;
    }
    setBusy("finish");
    setFailure(null);
    const done: string[] = [t("Verbindung und Hostschlüssel", "Connection and host key")];
    const missing: string[] = [];
    try {
      try {
        await api(URL_SFTP, { action: "save", settings: connection(true, false) });
        done.push(t("SFTP-Ziel aktiv", "SFTP target active"));
      } catch (e) {
        setFailure({
          saved: [t("Verbindung und Hostschlüssel (noch nicht aktiv)", "Connection and host key (not active yet)")],
          missing: [t("SFTP-Ziel aktiv", "SFTP target active"), t("Zeitplan", "Schedule"), t("Erste Sicherung", "First backup")],
          message: errorMessage(e) ?? "",
        });
        return;
      }
      const settings = data?.settings;
      if (settings && (settings.backupSchedule !== draft.schedule || (settings.backupInterval === "hourly") !== draft.hourly))
        try {
          await api("/api/command", { action: "admin.settings", settings: { backupSchedule: draft.schedule, backupInterval: draft.hourly ? "hourly" : "daily" } });
          done.push(t("Zeitplan", "Schedule"));
        } catch (e) {
          missing.push(t("Zeitplan", "Schedule"));
          if (draft.firstRun) missing.push(t("Erste Sicherung", "First backup"));
          setFailure({ saved: done, missing, message: errorMessage(e) ?? "" });
          return;
        }
      if (draft.firstRun) {
        try {
          const next = await api<SftpState>(URL_SFTP, { action: "run" });
          setRunning(next);
        } catch (e) {
          setFailure({ saved: done, missing: [t("Erste Sicherung", "First backup")], message: errorMessage(e) ?? "" });
          return;
        }
      } else {
        showToast({ text: t("Das Backup-Ziel ist eingerichtet.", "The backup target is set up.") });
        onClose();
      }
    } finally {
      setBusy("");
      load().catch((e) => onError(errorMessage(e) ?? ""));
    }
  };

  const steps: StepDialogStep[] = [
    { id: "kind", label: t("Ziel", "Target||backup"), content: <KindStep draft={draft} onChoose={chooseKind} /> },
    {
      id: "connection",
      label: t("Verbindung", "Connection"),
      canContinue: !targetProblems(draft).length,
      content: <ConnectionStep draft={draft} change={change} />,
    },
    {
      id: "key",
      label: t("Schlüssel", "Key"),
      canContinue: draft.auth === "key" ? /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(draft.privateKey) : !!draft.password,
      content: <KeyStep draft={draft} change={change} />,
    },
    {
      id: "hostkey",
      label: t("Hostschlüssel", "Host key"),
      canContinue: confirmed,
      content: (
        <HostKeyStep
          box={box}
          savedNow={savedNow}
          hostKey={savedNow ? hostKey : null}
          test={savedNow ? test : null}
          busy={busy}
          error={error}
          onFetch={saveAndFetch}
          onTrust={trust}
        />
      ),
    },
    {
      id: "test",
      label: t("Test", "Test"),
      canContinue: tested,
      content: <TestStep box={box} confirmed={confirmed} test={confirmed ? test : null} space={space} busy={busy} error={error} onTest={runTest} />,
    },
    { id: "schedule", label: t("Zeitplan", "Schedule"), skippable: true, content: <ScheduleStep draft={draft} change={change} /> },
    { id: "first", label: t("Erste Sicherung", "First backup"), skippable: true, content: <FirstRunStep draft={draft} change={change} /> },
    { id: "summary", label: t("Zusammenfassung", "Summary"), content: <SummaryStep draft={draft} hostKey={hostKey} test={test} space={space} /> },
  ];
  return (
    <StepDialog
      title={t("Backup-Ziel einrichten", "Set up a backup target")}
      className="setup-wizard backup-wizard"
      steps={steps}
      step={step}
      onStepChange={(next) => {
        setError("");
        setStep(next);
      }}
      submitLabel={draft.firstRun ? t("Einrichten und sichern", "Set up and back up") : t("Einrichten", "Set up||action")}
      busy={!!busy}
      busyLabel={busy === "finish" ? t("Wird eingerichtet …", "Setting up …") : undefined}
      dirty={dirty}
      discardText={
        saved
          ? t(
              "Schließen? Die Verbindung ist schon gespeichert, aber noch nicht aktiv – du findest sie unter „SFTP-Ziel“.",
              "Close? The connection is already saved but not active yet – you find it under “SFTP target”.",
            )
          : t("Verwerfen? Was du eingegeben hast, geht verloren.", "Discard? What you entered will be lost.")
      }
      discardLabel={saved ? t("Schließen", "Close") : t("Verwerfen", "Discard")}
      onSubmit={finish}
      onClose={onClose}
      note={failure && <FailureNote failure={failure} />}
      done={running ? <RunningView initial={running} onDone={onClose} /> : undefined}
    />
  );
}

type StepProps = { draft: Draft; change: (patch: Partial<Draft>) => void };

function KindStep({ draft, onChoose }: { draft: Draft; onChoose: (kind: BackupTargetKind) => void }) {
  const t = useT();
  return (
    <div className="setup-step display-grid gap-fixed-14 min-w-[0]">
      <SetupTiles
        legend={t("Wohin sollen die Sicherungen zusätzlich gehen? Die Datenbank geht verschlüsselt dorthin, auf Wunsch mit allen Dateien.", "Where should the backups also go? The database goes there encrypted, with all files if you like.")}
        value={draft.kind}
        onChange={onChoose}
        tiles={[
          {
            value: "storagebox",
            icon: Cloud,
            label: t("Hetzner Storage Box", "Hetzner Storage Box"),
            description: t("Günstiger Speicher mit SFTP – Server und Port ergeben sich aus dem Benutzer.", "Low-cost storage with SFTP – server and port follow from the user."),
          },
          {
            value: "sftp",
            icon: HardDrives,
            label: t("Eigener SFTP-Server", "Your own SFTP server"),
            description: t("Ein NAS, ein zweiter Server oder jeder Anbieter mit SFTP.", "A NAS, a second server or any provider with SFTP."),
          },
        ]}
      />
      <p className="wizard-hint text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45]">
        {t(
          "S3 (Bucket mit Litestream) richtest du über die Umgebungsvariablen S3_* ein – siehe die Karte „Sicherungen“. SMB- oder NFS-Freigaben hängst du als Docker-Volume ein.",
          "S3 (a bucket with Litestream) is set up through the S3_* environment variables – see the “Backups” card. Mount SMB or NFS shares as a Docker volume.",
        )}
      </p>
    </div>
  );
}

function ConnectionStep({ draft, change }: StepProps) {
  const t = useT();
  const box = draft.kind === "storagebox";
  const problems = targetProblems(draft);
  const login = storageBoxLogin(draft.box);
  const touched = box ? !!draft.box.trim() : !!(draft.host.trim() || draft.username.trim());
  return (
    <div className="setup-step display-grid gap-fixed-14 min-w-[0]">
      {box ? (
        <>
          <label className="setup-field">
            {t("Benutzer der Storage Box", "Storage Box user")}
            <input
              value={draft.box}
              autoComplete="off"
              spellCheck={false}
              placeholder="u123456"
              onChange={(e) => {
                const next = storageBoxLogin(e.target.value);
                change({ box: e.target.value, host: next?.host ?? "", username: next?.user ?? "", port: STORAGE_BOX_PORT });
              }}
            />
            <small>
              {t(
                "Steht in der Hetzner Console bei der Storage Box. Für ein Unterkonto (empfohlen: nur für K-Note) u123456-sub1.",
                "Shown in the Hetzner Console at the Storage Box. For a sub-account (recommended: one only for K-Note) u123456-sub1.",
              )}
            </small>
          </label>
          {login && (
            <div className="setup-records display-grid gap-fixed-8">
              <CopyValue label={t("Server", "Server")} value={login.host} />
              <CopyValue label={t("Port", "Port")} value={String(login.port)} />
            </div>
          )}
          {login?.sub !== null && login && (
            <SetupNote tone="info" title={t("Unterkonto", "Sub-account")}>
              <p>
                {t(
                  "Schalte beim Unterkonto in der Hetzner Console „SSH-Support“ und „Externe Erreichbarkeit“ ein – sonst lehnt die Box die Verbindung ab. Der Ordner liegt dann im Verzeichnis des Unterkontos.",
                  "Switch on “SSH support” and “External reachability” for the sub-account in the Hetzner Console – otherwise the box refuses the connection. The folder is then inside the sub-account's directory.",
                )}
              </p>
            </SetupNote>
          )}
        </>
      ) : (
        <div className="setup-fields display-grid gap-fixed-12">
          <label>
            {t("Server", "Server")}
            <input value={draft.host} autoComplete="off" spellCheck={false} placeholder="backup.example.org" onChange={(e) => change({ host: e.target.value })} />
          </label>
          <label>
            {t("Port", "Port")}
            <input type="number" min={1} max={65535} value={draft.port} onChange={(e) => change({ port: Number(e.target.value) || 0 })} />
          </label>
          <label className="wide">
            {t("Benutzer", "User")}
            <input value={draft.username} autoComplete="off" spellCheck={false} onChange={(e) => change({ username: e.target.value })} />
          </label>
        </div>
      )}
      <label className="setup-field">
        {t("Ordner auf dem Server", "Folder on the server")}
        <input value={draft.directory} spellCheck={false} placeholder={DEFAULT_BACKUP_FOLDER} onChange={(e) => change({ directory: e.target.value })} />
        <small>{t("Relativ zum Anmeldeordner oder absolut (/srv/backups). K-Note erstellt ihn.", "Relative to the login folder or absolute (/srv/backups). K-Note creates it.")}</small>
      </label>
      {touched &&
        problems.map((p) => (
          <p key={p} className="setup-field-error" role="status">
            {targetProblemText(t, p)}
          </p>
        ))}
    </div>
  );
}

function KeyStep({ draft, change }: StepProps) {
  const t = useT();
  const box = draft.kind === "storagebox";
  const commands = keyCommands(draft);
  return (
    <div className="setup-step display-grid gap-fixed-14 min-w-[0]">
      <SetupTiles
        legend={t("Wie meldet sich K-Note an?", "How does K-Note sign in?")}
        value={draft.auth}
        onChange={(auth) => change({ auth })}
        tiles={[
          { value: "key", icon: Key, label: t("Schlüssel (empfohlen)", "Key (recommended)"), description: t("Ein eigenes Schlüsselpaar nur für K-Note.", "A key pair of its own, only for K-Note.") },
          { value: "password", icon: Password, label: t("Passwort", "Password"), description: t("Einfacher, aber schwächer.", "Simpler, but weaker.") },
        ]}
      />
      {draft.auth === "key" ? (
        <>
          <section aria-labelledby="backup-key-make">
            <h4 id="backup-key-make">{t("1. Schlüsselpaar erzeugen", "1. Make a key pair")}</h4>
            <p className="wizard-hint text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45]">
              {t(
                "Auf deinem Rechner oder dem Server – K-Note erzeugt keine Schlüssel. Es entstehen zwei Dateien: flowplan-backup (privat, kommt gleich hier hinein) und flowplan-backup.pub (öffentlich, kommt auf den Server).",
                "On your computer or the server – K-Note makes no keys itself. Two files result: flowplan-backup (private, goes in here in a moment) and flowplan-backup.pub (public, goes on the server).",
              )}
            </p>
            <CopyBlock label={t("Befehl", "Command")} shown={commands.generate} copyLabel={t("Kopieren", "Copy")} />
          </section>
          <section aria-labelledby="backup-key-install">
            <h4 id="backup-key-install">{t("2. Öffentlichen Schlüssel auf den Server bringen", "2. Put the public key on the server")}</h4>
            <p className="wizard-hint text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45]">
              {box
                ? t(
                    "Die Storage Box nimmt ihn mit ihrem eigenen Befehl install-ssh-key an – oder mit ssh-copy-id über SFTP (-s). Beide fragen einmal nach dem Passwort der Box.",
                    "The Storage Box takes it with its own command install-ssh-key – or with ssh-copy-id over SFTP (-s). Both ask for the box's password once.",
                  )
                : t("ssh-copy-id fügt ihn in ~/.ssh/authorized_keys des Benutzers ein und fragt einmal nach dessen Passwort.", "ssh-copy-id adds it to the user's ~/.ssh/authorized_keys and asks for the user's password once.")}
            </p>
            <CopyBlock label={t("Befehl", "Command")} shown={commands.install.join("\n")} copied={commands.install[0]} copyLabel={t("Kopieren", "Copy")} />
          </section>
          <section aria-labelledby="backup-key-paste">
            <h4 id="backup-key-paste">{t("3. Privaten Schlüssel hier einfügen", "3. Paste the private key here")}</h4>
            <label className="setup-field">
              {t("Privater Schlüssel (OpenSSH oder PEM)", "Private key (OpenSSH or PEM)")}
              <textarea
                className="setup-key"
                rows={5}
                value={draft.privateKey}
                spellCheck={false}
                autoComplete="off"
                placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                onChange={(e) => change({ privateKey: e.target.value })}
              />
              <small>{t("Wird verschlüsselt gespeichert und nie wieder angezeigt, auch nicht im Aktivitätsprotokoll.", "Stored encrypted and never shown again, not in the activity log either.")}</small>
            </label>
            <label className="setup-field">
              {t("Passphrase (optional)", "Passphrase (optional)")}
              <input type="password" value={draft.passphrase} autoComplete="new-password" onChange={(e) => change({ passphrase: e.target.value })} />
            </label>
            {draft.privateKey.trim() && !/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(draft.privateKey) && (
              <p className="setup-field-error" role="status">
                {t("Das sieht nicht nach einem privaten Schlüssel aus: Er beginnt mit -----BEGIN … PRIVATE KEY-----. Die Datei mit .pub ist der öffentliche.", "This does not look like a private key: it starts with -----BEGIN … PRIVATE KEY-----. The file ending in .pub is the public one.")}
              </p>
            )}
          </section>
        </>
      ) : (
        <label className="setup-field">
          {t("Passwort", "Password")}
          <input type="password" value={draft.password} autoComplete="new-password" onChange={(e) => change({ password: e.target.value })} />
          <small>
            {box
              ? t("Das Passwort der Storage Box bzw. des Unterkontos. Wird verschlüsselt gespeichert und nie wieder angezeigt.", "The password of the Storage Box or the sub-account. Stored encrypted and never shown again.")
              : t("Wird verschlüsselt gespeichert und nie wieder angezeigt.", "Stored encrypted and never shown again.")}
          </small>
        </label>
      )}
    </div>
  );
}

function HostKeyStep({
  box,
  savedNow,
  hostKey,
  test,
  busy,
  error,
  onFetch,
  onTrust,
}: {
  box: boolean;
  savedNow: boolean;
  hostKey: string | null;
  test: SftpTest | null;
  busy: string;
  error: string;
  onFetch: () => void;
  onTrust: (fingerprint: string) => void;
}) {
  const t = useT();
  const pending = test && test.state !== "ok" ? test : null;
  return (
    <div className="setup-step display-grid gap-fixed-14 min-w-[0]">
      <p className="wizard-hint text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45]">
        {t(
          "Der Hostschlüssel weist den Server aus. K-Note holt seinen Fingerabdruck, ohne sich anzumelden; erst wenn du ihn bestätigst, schickt K-Note Zugangsdaten. Ändert er sich später, hält jede Sicherung an.",
          "The host key identifies the server. K-Note fetches its fingerprint without signing in; only once you confirm it does K-Note send credentials. If it changes later, every backup stops.",
        )}
      </p>
      {!savedNow && (
        <>
          <p className="wizard-hint text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45]">
            {t("Dafür speichert K-Note die Verbindung jetzt – noch nicht aktiv: Sicherungen gehen erst nach dem letzten Schritt dorthin.", "For that K-Note saves the connection now – not active yet: backups go there only after the last step.")}
          </p>
          <div className="setup-inline flex flex-wrap items-center gap-fixed-8">
            <button type="button" className="button primary" disabled={!!busy} onClick={onFetch}>
              <ShieldCheck size={16} aria-hidden /> {busy === "save" || busy === "test" ? t("Holt den Hostschlüssel …", "Fetching the host key …") : t("Speichern und Hostschlüssel abrufen", "Save and fetch the host key")}
            </button>
          </div>
        </>
      )}
      {error && (
        <SetupNote tone="error" title={error}>
          <p>{problemText(t, sftpProblem(error), box)}</p>
        </SetupNote>
      )}
      {pending && (
        <SetupNote tone="warn" title={pending.state === "changed" ? t("Der Hostschlüssel hat sich geändert", "The host key has changed") : t("Fingerabdruck prüfen", "Check the fingerprint")}>
          <p>
            {box
              ? t(
                  "Hetzner nennt die Fingerabdrücke der Storage Boxen in seiner Storage-Box-Dokumentation. Stimmt einer davon überein, bestätige ihn.",
                  "Hetzner lists the Storage Boxes' fingerprints in its Storage Box documentation. If one of them matches, confirm it.",
                )
              : t(
                  "Vergleiche ihn mit dem des Servers: ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub (auf dem Server). Stimmt er überein, bestätige ihn.",
                  "Compare it with the server's: ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub (on the server). If it matches, confirm it.",
                )}
          </p>
          {pending.expected && <CopyValue label={t("Bisher", "Before")} value={pending.expected} />}
          <CopyValue label={t("Fingerabdruck", "Fingerprint")} value={pending.fingerprint} />
          <div className="setup-inline flex flex-wrap items-center gap-fixed-8">
            <button type="button" className={`button ${pending.state === "changed" ? "danger" : "primary"}`} disabled={!!busy} onClick={() => onTrust(pending.fingerprint)}>
              {busy === "trust" ? t("Bestätigt …", "Confirming …") : pending.state === "changed" ? t("Neuen Schlüssel annehmen", "Accept the new key") : t("Schlüssel vertrauen", "Trust this key")}
            </button>
          </div>
        </SetupNote>
      )}
      {hostKey && (
        <SetupNote tone="ok" title={t("Hostschlüssel bestätigt", "Host key confirmed")}>
          <p>
            <code>{hostKey}</code>
          </p>
        </SetupNote>
      )}
    </div>
  );
}

function TestStep({
  box,
  confirmed,
  test,
  space,
  busy,
  error,
  onTest,
}: {
  box: boolean;
  confirmed: boolean;
  test: SftpTest | null;
  space: SftpState["status"]["space"];
  busy: string;
  error: string;
  onTest: () => Promise<boolean>;
}) {
  const t = useT();
  return (
    <div className="setup-step display-grid gap-fixed-14 min-w-[0]">
      <p className="wizard-hint text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45]">
        {t(
          "„Verbindung testen“ meldet sich an, erstellt den Ordner, schreibt eine Testdatei, löscht sie wieder und liest den freien Platz.",
          "“Test connection” signs in, creates the folder, writes a test file, deletes it again and reads the free space.",
        )}
      </p>
      <div className="setup-inline flex flex-wrap items-center gap-fixed-8">
        <ConfirmButton className="button" disabled={!!busy || !confirmed} done={t("Verbunden", "Connected")} onClick={onTest}>
          {t("Verbindung testen", "Test connection")}
        </ConfirmButton>
      </div>
      {!confirmed && <p className="wizard-hint text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45]">{t("Bestätige zuerst den Hostschlüssel (Schritt davor).", "Confirm the host key first (the step before).")}</p>}
      {error && (
        <SetupNote tone="error" title={error}>
          <p>{problemText(t, sftpProblem(error), box)}</p>
        </SetupNote>
      )}
      {test?.state === "ok" && !error && (
        <SetupNote tone="ok" title={t("Verbindung in Ordnung", "Connection fine")}>
          <p>{t(`${test.backups} Sicherungen liegen schon im Ordner.`, `${test.backups} backups are already in the folder.`)}</p>
          <p>
            <SpaceText space={space} />
          </p>
        </SetupNote>
      )}
    </div>
  );
}

function ScheduleStep({ draft, change }: StepProps) {
  const t = useT();
  return (
    <div className="setup-step display-grid gap-fixed-14 min-w-[0]">
      <p className="wizard-hint text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45]">
        {t(
          "Jede geplante Sicherung geht auch auf dieses Ziel. Den Zeitplan teilen sich alle Ziele (Datenordner, S3, SFTP); ändern kannst du ihn später unter „Sicherungen“.",
          "Every scheduled backup also goes to this target. All targets (data folder, S3, SFTP) share the schedule; change it later under “Backups”.",
        )}
      </p>
      <div className="setup-switch-row justify-between">
        <span>
          {t("Geplante Sicherung", "Scheduled backup")}
          <small>{t("Aus: Sicherungen nur, wenn du „Jetzt sichern“ wählst.", "Off: backups only when you choose “Back up now”.")}</small>
        </span>
        <Switch checked={draft.schedule} label={t("Geplante Sicherung", "Scheduled backup")} onChange={(schedule) => change({ schedule })} />
      </div>
      <div className="setup-switch-row justify-between">
        <span>
          {t("Stündlich statt täglich", "Hourly instead of daily")}
          <small>{t("Für verschlüsselte Sicherungen ohne Litestream. Dann mehr Kopien aufbewahren, z. B. 72 für drei Tage.", "For encrypted backups without Litestream. Keep more copies then, e.g. 72 for three days.")}</small>
        </span>
        <Switch checked={draft.hourly} disabled={!draft.schedule} label={t("Stündlich statt täglich", "Hourly instead of daily")} onChange={(hourly) => change({ hourly })} />
      </div>
      <label className="setup-field">
        {t("Aufbewahrte Sicherungen auf dem Ziel", "Backups kept on the target")}
        <input type="number" min={1} max={365} value={draft.keep} onChange={(e) => change({ keep: Math.min(365, Math.max(1, Number(e.target.value) || 1)) })} />
        <small>
          {t(
            `Die neuesten ${draft.keep} bleiben, ältere werden entfernt – das reicht ${Math.round(keptSpan(draft) / 24) || 1} Tage zurück.`,
            `The newest ${draft.keep} stay, older ones are removed – that reaches back ${Math.round(keptSpan(draft) / 24) || 1} days.`,
          )}
        </small>
      </label>
      <div className="setup-switch-row justify-between">
        <span>
          {t("Dateien mitsichern", "Include files")}
          <small>
            {t(
              "Spiegelt die hochgeladenen Dateien nach uploads/. Gelöschte wandern dort nach .deleted/, bis keine aufbewahrte Sicherung sie mehr braucht.",
              "Mirrors the uploaded files to uploads/. Deleted ones move to .deleted/ there until no kept backup needs them.",
            )}
          </small>
        </span>
        <Switch checked={draft.uploads} label={t("Dateien mitsichern", "Include files")} onChange={(uploads) => change({ uploads })} />
      </div>
    </div>
  );
}

function FirstRunStep({ draft, change }: StepProps) {
  const t = useT();
  return (
    <div className="setup-step display-grid gap-fixed-14 min-w-[0]">
      <label className="checkbox-label">
        <input type="checkbox" checked={draft.firstRun} onChange={(e) => change({ firstRun: e.target.checked })} />
        <span>
          {t("Gleich die erste Sicherung starten", "Start the first backup right away")}
          <small>
            {t(
              "Läuft im Hintergrund weiter, auch wenn du den Dialog schließt; den Fortschritt siehst du hier und auf der Karte „SFTP-Ziel“. Mit allen Dateien kann die erste Sicherung eine Weile dauern.",
              "Runs on in the background even when you close the dialog; you see the progress here and on the “SFTP target” card. With all files the first backup can take a while.",
            )}
          </small>
        </span>
      </label>
    </div>
  );
}

function SummaryStep({ draft, hostKey, test, space }: { draft: Draft; hostKey: string | null; test: SftpTest | null; space: SftpState["status"]["space"] }) {
  const t = useT();
  const rows: SummaryRow[] = [
    { label: t("Ziel", "Target||backup"), value: draft.kind === "storagebox" ? t("Hetzner Storage Box", "Hetzner Storage Box") : t("Eigener SFTP-Server", "Your own SFTP server"), state: "ok" },
    { label: t("Server", "Server"), value: `${draft.username.trim()}@${draft.host.trim()}:${draft.port}`, state: "ok" },
    { label: t("Ordner", "Folder"), value: draft.directory.trim() || DEFAULT_BACKUP_FOLDER, state: "ok" },
    { label: t("Anmeldung", "Sign-in"), value: draft.auth === "key" ? t("Privater Schlüssel", "Private key") : t("Passwort", "Password"), state: "ok" },
    { label: t("Hostschlüssel", "Host key"), value: hostKey ?? t("Nicht bestätigt", "Not confirmed"), state: hostKey ? "ok" : "warn" },
    {
      label: t("Test", "Test"),
      value: test?.state === "ok" ? <SpaceText space={space} /> : t("Noch nicht erfolgreich", "Not successful yet"),
      state: test?.state === "ok" ? "ok" : "warn",
    },
    {
      label: t("Zeitplan", "Schedule"),
      value: draft.schedule ? (draft.hourly ? t("Stündlich", "Hourly") : t("Täglich", "Daily")) : t("Nur von Hand", "By hand only"),
      state: draft.schedule ? "ok" : "skip",
    },
    { label: t("Aufbewahren", "Keep"), value: t(`${draft.keep} Sicherungen`, `${draft.keep} backups`), state: "ok" },
    { label: t("Dateien", "Files"), value: draft.uploads ? t("Werden mitgesichert", "Included") : t("Nur die Datenbank", "Database only"), state: draft.uploads ? "ok" : "skip" },
    { label: t("Erste Sicherung", "First backup"), value: draft.firstRun ? t("Startet gleich", "Starts right away") : t("Mit der nächsten geplanten", "With the next scheduled one"), state: draft.firstRun ? "ok" : "todo" },
  ];
  return (
    <div className="setup-step display-grid gap-fixed-14 min-w-[0]">
      <SetupSummary rows={rows} />
      <p className="wizard-hint text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.45]">
        {t(
          "„Einrichten“ schaltet das Ziel ein und speichert den Zeitplan. Ändern kannst du alles später unter Speicher & Sicherung → SFTP-Ziel.",
          "“Set up” switches the target on and saves the schedule. You can change everything later under Storage & backup → SFTP target.",
        )}
      </p>
    </div>
  );
}

function FailureNote({ failure }: { failure: { saved: string[]; missing: string[]; message: string } }) {
  const t = useT();
  return (
    <div className="step-dialog-failed m-[0] p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] [background:var(--danger-soft)] text-danger [font-size:var(--text-sm-plus)]" role="status">
      <strong>{failure.message}</strong>
      <p>
        {t("Gespeichert:", "Saved:")} {failure.saved.join(", ") || t("nichts", "nothing")}. {t("Nicht gespeichert:", "Not saved:")} {failure.missing.join(", ")}.{" "}
        {t("Versuch es noch einmal oder richte den Rest im Formular „SFTP-Ziel“ ein.", "Try again or set up the rest in the “SFTP target” form.")}
      </p>
    </div>
  );
}

// After "Einrichten und sichern": the first run's progress (polled every
// 2 s while the tab is visible), then its outcome.
function RunningView({ initial, onDone }: { initial: SftpState; onDone: () => void }) {
  const t = useT();
  const [state, setState] = useState(initial);
  const running = !!state.status.run?.running;
  useSubscription(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const poll = async () => {
      if (stopped) return;
      if (!document.hidden)
        try {
          const next = await api<SftpState>(URL_SFTP);
          if (!stopped) setState(next);
        } catch {
          /* the next round tries again */
        }
      if (!stopped) timer = setTimeout(poll, POLL_MS);
    };
    if (running) timer = setTimeout(poll, POLL_MS);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [running]);
  const last = state.status.last;
  return (
    <div className="setup-done display-grid gap-fixed-14">
      <SetupNote tone="ok" title={t("Das Backup-Ziel ist eingerichtet.", "The backup target is set up.")}>
        <p>{t("Die erste Sicherung läuft im Hintergrund – du kannst den Dialog schließen.", "The first backup runs in the background – you can close the dialog.")}</p>
      </SetupNote>
      {running && state.status.run ? (
        <RunProgress run={state.status.run} uploads={state.settings.uploads} />
      ) : last?.error ? (
        <SetupNote tone="error" title={t("Die erste Sicherung ist fehlgeschlagen", "The first backup failed")}>
          <p>{last.error}</p>
          <p>{problemText(t, sftpProblem(last.error), false)}</p>
        </SetupNote>
      ) : last ? (
        <SetupNote tone="ok" title={t("Die erste Sicherung ist fertig", "The first backup is done")}>
          <p>
            {last.name} · {t(`${last.files} Dateien`, `${last.files} files`)}
          </p>
          <p>
            <SpaceText space={state.status.space} />
          </p>
        </SetupNote>
      ) : null}
      <div className="modal-actions">
        <button type="button" className="button primary" autoFocus onClick={onDone}>
          {t("Fertig", "Done")}
        </button>
      </div>
    </div>
  );
}
