// "Back up now" on the storage page and in the monitoring's quick actions.
// The request only starts the run, which may outlast a proxy's timeout; its
// result is asked for until it is there. A run that failed has a result too
// (recorded and shown like a scheduled one's), with the reason in `error`:
// thrown here, so neither button confirms a backup that does not exist. The
// same run's SFTP copy has an outcome of its own.
import { waitForJob } from "../../import-client";
import type { useT } from "../../i18n";
import { api } from "../../ui";
import { serverMessage } from "@/lib/server-message";

type Outcome = { error: string | null; sftp?: { error: string | null } | null };
export async function backupNow(t: ReturnType<typeof useT>) {
  const { job } = await api<{ job: string }>("/api/admin/backup-run", { background: true });
  const run = (await waitForJob(job, () => {}).catch((error: Error) => {
    throw error.message === "network" ? new Error(t("Keine Verbindung zum Server.", "No connection to the server.")) : error;
  })) as Outcome;
  if (run.error) throw new Error(serverMessage(run.error));
  if (run.sftp?.error)
    throw new Error(`${t("Sicherung erstellt.", "Backup created.")} ${t("SFTP-Sicherung fehlgeschlagen", "SFTP backup failed")}: ${serverMessage(run.sftp.error)}`);
}
