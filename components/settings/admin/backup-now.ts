// "Back up now" on the storage page and in the monitoring's quick actions.
// The request answers 200 for a run that failed too (its outcome is recorded
// and shown like a scheduled one's), with the reason in `error`: thrown
// here, so neither button confirms a backup that does not exist. The same
// run's SFTP copy has an outcome of its own.
import type { useT } from "../../i18n";
import { api } from "../../ui";
import { serverMessage } from "@/lib/server-message";

type Outcome = { error: string | null; sftp?: { error: string | null } | null };
export async function backupNow(t: ReturnType<typeof useT>) {
  const run = await api<Outcome>("/api/admin/backup-run", {});
  if (run.error) throw new Error(serverMessage(run.error));
  if (run.sftp?.error)
    throw new Error(`${t("Sicherung erstellt.", "Backup created.")} ${t("SFTP-Sicherung fehlgeschlagen", "SFTP backup failed")}: ${serverMessage(run.sftp.error)}`);
}
