// An operations alert once per incident (modules/admin/admin-ops.ts):
// cut verbatim out of admin-ops.ts so the stuck Litestream replica
// (modules/admin/litestream-health.ts) and the unexpected restarts
// (modules/admin/restarts/history.ts) need not load all of admin-ops;
// admin-ops.ts imports the helpers back and re-exports
// sendIncidentAlert for its remaining callers. The daily health alerts
// (checkHealthAlerts in admin-ops.ts) claim and record through the same
// helpers here, and ask through hasOpsMessengerAdmins /
// queueOpsAlertForEvent whether and how the administrators' chat apps
// get their copy, so admin-ops.ts need not import the messengers itself.
import { and, eq } from "drizzle-orm";
import { changes, orm } from "@/modules/platform/orm";
import { opsAlertsTable } from "@/modules/platform/db-schema/ops-alerts";
import { opsMessengerAdmins, queueOpsAlert } from "@/modules/notifications/messengers";
import { deliver, storedAlerts, type AlertEvent } from "@/modules/instance/ops-alerts";

const alerts = opsAlertsTable;

// The title of an alert in a given language (chat apps of administrators).
export const alertTitleIn = (event: AlertEvent) => (say: (de: string, en: string) => string) =>
  ({
    backup_failed: say("Backup fehlgeschlagen", "Backup failed"),
    storage_high: say("Speicher > 90 %", "Storage > 90 %"),
    worker_error: say("Worker-Fehler", "Worker error"),
    login_failures: say("Viele fehlgeschlagene Anmeldungen", "Many failed sign-ins"),
    security: say("Sicherheitsvorfall", "Security incident"),
    litestream_stuck: say("Litestream-Replik hängt", "Litestream replica stuck"),
    unexpected_restart: say("Unerwartete Neustarts", "Unexpected restarts"),
    server_warning: say("Warnung zum Server", "Server warning"),
  })[event];

// Claims an alert of an event for a day (or incident): false when it was claimed before.
export const claimAlert = async (event: AlertEvent, day: string, now: number) => (await changes(orm.insert(alerts).values({ event, day, sent_at: now }).onConflictDoNothing())) > 0;
export const alertResult = async (event: AlertEvent, day: string, result: { status: number | null; error: string | null }) =>
  await orm.update(alerts).set({ status: result.status, error: result.error }).where(and(eq(alerts.event, event), eq(alerts.day, day)));

// Whether any administrator receives operations alerts in a chat app.
export async function hasOpsMessengerAdmins() {
  return (await opsMessengerAdmins()).length > 0;
}

// Queues the chat-app copy of an alert (the administrators' chat apps).
export async function queueOpsAlertForEvent(event: AlertEvent, detail: string, now: number) {
  await queueOpsAlert(alertTitleIn(event), detail, now);
}

// An alert once per incident, right away (`key` names the incident; the
// stuck Litestream replica, modules/admin/litestream-health.ts; unexpected restarts,
// modules/admin/restarts/history.ts): to the operator's
// webhook when it chose the event, and to the administrators' chat apps.
export async function sendIncidentAlert(event: AlertEvent, key: string, detail: string, now = Date.now()) {
  const config = await storedAlerts();
  const webhook = config?.plainSecret && config.events.includes(event) ? config : null;
  const admins = (await opsMessengerAdmins()).length > 0;
  if (!webhook && !admins) return null;
  if (!(await claimAlert(event, key.slice(0, 80), now))) return null;
  if (admins) await queueOpsAlert(alertTitleIn(event), detail, now);
  if (!webhook) return { status: null, error: null };
  const result = await deliver(webhook, event, detail, now);
  await alertResult(event, key.slice(0, 80), result);
  return result;
}
