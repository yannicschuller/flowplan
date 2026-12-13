// "Backup-Ziel einrichten" (modules/settings/ui/backup-target-wizard.tsx): the pure
// parts of the wizard over the SFTP target of the scheduled backup
// (modules/admin/sftp-backup.ts) – the Hetzner Storage Box preset, the check of the
// connection fields before anything is saved, the commands that install a
// public key on the server, and what a failed test means in words. Nothing
// here talks to a server; the wizard saves, tests and confirms the host key
// through /api/admin/sftp-backup like the settings form.

export type BackupTargetKind = "sftp" | "storagebox";
export const STORAGE_BOX_PORT = 23;
export const STORAGE_BOX_DOMAIN = "your-storagebox.de";
export const DEFAULT_BACKUP_FOLDER = "flowplan-backups";

// A Storage Box login as Hetzner names it: the main account u123456, or a
// sub-account u123456-sub3. Typed with or without the host ("u123456@…",
// "u123456.your-storagebox.de").
const BOX = /^(u\d{4,9})(?:-sub(\d{1,4}))?$/;
export type StorageBoxLogin = { user: string; host: string; port: number; account: string; sub: number | null };
export function storageBoxLogin(input: string): StorageBoxLogin | null {
  let text = input.trim().toLowerCase();
  if (text.includes("@")) text = text.slice(0, text.indexOf("@"));
  if (text.endsWith(`.${STORAGE_BOX_DOMAIN}`)) text = text.slice(0, -STORAGE_BOX_DOMAIN.length - 1);
  const match = BOX.exec(text);
  if (!match) return null;
  // The sub-account has its own host name (uXXXXXX-subN.your-storagebox.de).
  return { user: text, host: `${text}.${STORAGE_BOX_DOMAIN}`, port: STORAGE_BOX_PORT, account: match[1], sub: match[2] ? Number(match[2]) : null };
}

export type TargetDraft = {
  kind: BackupTargetKind;
  host: string;
  port: number;
  username: string;
  directory: string;
};
export function invalidBackupFolder(folder: string) {
  return folder.length > 500 || [...folder].some((char) => char.charCodeAt(0) < 32 || char === "\x7f" || char === "\\") || folder.split("/").includes("..");
}

export type TargetProblem = "host" | "port" | "user" | "folder" | "storagebox";
// What is wrong with the connection fields, before saving (the server
// checks the same once more): the host as modules/admin/sftp.ts sftpHost takes it,
// a port, a user, a folder without "..", control characters or backslashes.
export function targetProblems(draft: TargetDraft): TargetProblem[] {
  const problems: TargetProblem[] = [];
  const host = draft.host.trim().replace(/^\[(.+)\]$/, "$1");
  if (draft.kind === "storagebox" && !storageBoxLogin(draft.username)) problems.push("storagebox");
  if (!host || host.length > 253 || !/^[A-Za-z0-9.:_-]+$/.test(host) || host.startsWith("-")) problems.push("host");
  if (!Number.isInteger(draft.port) || draft.port < 1 || draft.port > 65535) problems.push("port");
  if (!draft.username.trim() || draft.username.trim().length > 200) problems.push("user");
  const folder = draft.directory.trim();
  if (invalidBackupFolder(folder)) problems.push("folder");
  return problems;
}

// The commands that put a public key on the server: on a Storage Box
// Hetzner's own install-ssh-key (or ssh-copy-id over SFTP with -s), on any
// other server ssh-copy-id. `key` is the file name the key pair was made
// with (ssh-keygen -f).
export function keyCommands(target: { kind: BackupTargetKind; host: string; port: number; username: string }, key = "flowplan-backup") {
  const host = target.host.trim() || "backup.example.org";
  const user = target.username.trim() || (target.kind === "storagebox" ? "u123456" : "backup");
  const port = target.port || (target.kind === "storagebox" ? STORAGE_BOX_PORT : 22);
  const generate = `ssh-keygen -t ed25519 -N "" -C flowplan-backup -f ${key}`;
  const portFlag = port === 22 ? "" : ` -p ${port}`;
  if (target.kind === "storagebox")
    return {
      generate,
      install: [`cat ${key}.pub | ssh -p ${port} ${user}@${host} install-ssh-key`, `ssh-copy-id -p ${port} -s -i ${key}.pub ${user}@${host}`],
    };
  return { generate, install: [`ssh-copy-id${portFlag} -i ${key}.pub ${user}@${host}`] };
}

// What a failed save or test means, from the server's message
// (modules/admin/sftp.ts friendly(), modules/admin/sftp-backup.ts – German, as the server
// writes them): the wizard words what to do about it.
export type SftpProblem = "auth" | "timeout" | "dns" | "unreachable" | "key" | "folder" | "hostkey" | "decrypt" | "other";
export function sftpProblem(message: string): SftpProblem {
  const text = message.toLowerCase();
  if (/anmeldung am sftp-server fehlgeschlagen|authentication/.test(text)) return "auth";
  if (/zeitüberschreitung|timed out|timeout/.test(text)) return "timeout";
  if (/gibt es unter diesem namen nicht|enotfound|eai_again/.test(text)) return "dns";
  if (/nicht erreichbar|econnrefused|ehostunreach|enetunreach|econnreset/.test(text)) return "unreachable";
  if (/privater schlüssel|privaten schlüssel|private key|passphrase/.test(text)) return "key";
  if (/nicht beschreibbar|ordner/.test(text)) return "folder";
  if (/hostschlüssel|host key/.test(text)) return "hostkey";
  if (/entschlüsseln/.test(text)) return "decrypt";
  return "other";
}

export type ScheduleDraft = { schedule: boolean; hourly: boolean; keep: number; uploads: boolean };
// How long the kept copies reach back, in hours (for the summary).
export function keptSpan(schedule: ScheduleDraft) {
  return schedule.keep * (schedule.hourly ? 1 : 24);
}
