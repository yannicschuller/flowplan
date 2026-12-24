// The operator's alert webhook: the stored settings (modules/admin/
// admin-ops.ts Administration → Operations), the signed delivery and
// the security-incident alert (modules/auth/security-detect.ts). Cut
// verbatim out of admin-ops.ts so the detection rules can send their
// alert without importing all of admin-ops; admin-ops imports the
// helpers back and re-exports alertEvents, AlertEvent and
// sendSecurityAlert for its remaining callers. Moved from modules/admin to
// modules/instance so that auth (the detection rules, the security
// overview) and admin both read it without an upward edge. The webhook part
// of the server's own warnings (#1558) and what of them holds now are here
// too: modules/admin-console/ops-warnings-server.ts, above admin, decides
// and stores them.
import { createHmac } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { all } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { instanceSettingsTable } from "@/modules/platform/db-schema/instance-settings";
import { opsAlertsTable } from "@/modules/platform/db-schema/ops-alerts";
import { ct } from "@/modules/platform/content-locale";
import { instanceSettings } from "./instance-settings";
import { safeSend } from "@/modules/platform/safe-fetch";
import { openSecret } from "@/modules/platform/secret-box";
import { securityDetail, securityRules, type SecurityRule } from "@/modules/i18n/security-kinds";
import type { WarningFacts, WarningLevel, WarningTrigger } from "@/modules/shared/ops-warnings";

// The settings stored next to the instance settings, read and written
// by admin-ops.ts (alerts, the maintenance notice) through these two.
export async function readSetting<T>(key: string): Promise<T | null> {
  const [row] = await orm.select({ value: instanceSettingsTable.value }).from(instanceSettingsTable).where(eq(instanceSettingsTable.key, key)).limit(1);
  try {
    return row ? JSON.parse(row.value) : null;
  } catch {
    return null;
  }
}
export async function writeSetting(key: string, value: StoredAlerts | { message: string; start: number; end: number } | null) {
  const t = instanceSettingsTable;
  if (value === null) await orm.delete(t).where(eq(t.key, key));
  else
    await orm
      .insert(t)
      .values({ key, value: JSON.stringify(value) })
      .onConflictDoUpdate({ target: t.key, set: { value: sql`excluded.value` } });
}
/* ---------- Health alerts ---------- */

// litestream_stuck: the Litestream replica in the bucket is stuck
// (modules/admin/litestream-health.ts) – sent once per incident, not once a day.
// unexpected_restart: a crash, or two unexpected restarts within an hour
// (modules/admin/restarts/history.ts) – also once per incident.
// server_warning: memory, disk, CPU, server errors, queues or services
// (#1558, modules/admin-console/ops-warnings-server.ts) – at the start, when it becomes
// critical, once a day while it lasts, and at the end.
export const alertEvents = ["backup_failed", "storage_high", "worker_error", "login_failures", "security", "litestream_stuck", "unexpected_restart", "server_warning"] as const;
export type AlertEvent = (typeof alertEvents)[number];
export type StoredAlerts = { url: string; events: AlertEvent[]; secret: string; version?: number };
export const ALERTS_KEY = "opsAlerts";
export const allowPrivate = () => process.env.FLOWPLAN_WEBHOOK_ALLOW_PRIVATE === "true";

export async function storedAlerts(): Promise<(StoredAlerts & { plainSecret: string }) | null> {
  const stored = await readSetting<StoredAlerts>(ALERTS_KEY);
  if (!stored?.url) return null;
  let plainSecret = "";
  try {
    plainSecret = openSecret(stored.secret, "ops-alerts");
  } catch {}
  const events = (stored.events || []).filter((e) => alertEvents.includes(e));
  // Saved before security incidents existed: they are reported as well.
  if (!stored.version && !events.includes("security")) events.push("security");
  // … and before the stuck Litestream replica (version 3).
  if ((stored.version ?? 0) < 3 && !events.includes("litestream_stuck")) events.push("litestream_stuck");
  // … and before unexpected restarts (version 4).
  if ((stored.version ?? 0) < 4 && !events.includes("unexpected_restart")) events.push("unexpected_restart");
  // … and before the server's own warnings (version 5).
  if ((stored.version ?? 0) < 5 && !events.includes("server_warning")) events.push("server_warning");
  return { ...stored, events, plainSecret };
}

const alertTitle = (event: AlertEvent | "test") =>
  ({
    backup_failed: ct("Backup fehlgeschlagen", "Backup failed"),
    storage_high: ct("Speicher > 90 %", "Storage > 90 %"),
    worker_error: ct("Worker-Fehler", "Worker error"),
    login_failures: ct("Viele fehlgeschlagene Anmeldungen", "Many failed sign-ins"),
    security: ct("Sicherheitsvorfall", "Security incident"),
    litestream_stuck: ct("Litestream-Replik hängt", "Litestream replica stuck"),
    unexpected_restart: ct("Unerwartete Neustarts", "Unexpected restarts"),
    server_warning: ct("Warnung zum Server", "Server warning"),
    test: ct("Test-Benachrichtigung", "Test notification"),
  })[event];

export async function deliver(config: { url: string; plainSecret: string; instance?: string }, event: AlertEvent | "test", detail: string, now: number, extra: Record<string, string> = {}) {
  const body = JSON.stringify({
    event: `ops.${event}`,
    title: alertTitle(event),
    detail,
    ...extra,
    instance: config.instance ?? ((await instanceSettings()).name || "K-Note"),
    url: process.env.APP_URL || "",
    at: new Date(now).toISOString(),
  });
  const headers = {
    "Content-Type": "application/json",
    "User-Agent": "Flowplan-Alerts",
    "X-Flowplan-Event": `ops.${event}`,
    "X-Flowplan-Signature": `sha256=${createHmac("sha256", config.plainSecret).update(body).digest("hex")}`,
  };
  try {
    const answer = await safeSend(config.url, body, headers, { allowPrivate: allowPrivate() });
    return { status: answer.status, error: answer.status >= 200 && answer.status < 300 ? null : `HTTP ${answer.status}` };
  } catch (error) {
    const failure: { message?: unknown } | undefined = error == null ? undefined : Object(error);
    return { status: null, error: String(failure?.message || error).slice(0, 300) };
  }
}

// A new security incident (modules/auth/security-detect.ts), right away – not once
// a day like the health alerts. Not to the administrators' chat apps: the
// incident is also a notification of the kind "incident" for each of them
// (modules/auth/security-detect.ts), which reaches their chat apps by that kind.
export async function sendSecurityAlert(rule: SecurityRule, detail: string, now = Date.now()) {
  const config = await storedAlerts();
  if (!config?.plainSecret || !config.events.includes("security")) return null;
  const title = securityRules[rule];
  return deliver(config, "security", `${ct(title.de, title.en)}${detail ? ` – ${securityDetail(detail, ct)}` : ""}`, now, { rule, severity: title.severity });
}

// The server's own warnings (#1558, modules/admin-console/ops-warnings-server.ts), each step
// once (`key`). Not to the administrators' chat apps from here either: the
// warning is a notification for each of them (kinds "ops_warning" and
// "ops_critical"), which reaches their chat apps by that kind.
export async function sendWarningAlert(key: string, detail: string, extra: Record<string, string>, now = Date.now()) {
  const webhook = await alertWebhook("server_warning");
  if (!webhook) return null;
  const day = key.slice(0, 80);
  if (!(await changes(orm.insert(opsAlertsTable).values({ event: "server_warning", day, sent_at: now }).onConflictDoNothing()))) return null;
  const result = await deliver(webhook, "server_warning", detail, now, extra);
  await orm
    .update(opsAlertsTable)
    .set({ status: result.status, error: result.error })
    .where(and(eq(opsAlertsTable.event, "server_warning"), eq(opsAlertsTable.day, day)));
  return result;
}
// The webhook with all it takes to call it without the database (kept in
// memory, for when the database itself is away); null: not wanted.
export type AlertWebhook = { url: string; plainSecret: string; instance: string };
export async function alertWebhook(event: AlertEvent): Promise<AlertWebhook | null> {
  const config = await storedAlerts();
  if (!config?.plainSecret || !config.events.includes(event)) return null;
  return { url: config.url, plainSecret: config.plainSecret, instance: (await instanceSettings()).name || "K-Note" };
}
export const sendWarningDirectly = (webhook: AlertWebhook, detail: string, extra: Record<string, string>, now = Date.now()) => deliver(webhook, "server_warning", detail, now, extra);

// The warnings that hold now, as ops-warnings-server.ts stores them.
type WarningRow = { kind: WarningTrigger; subject: string; level: WarningLevel; since: number; facts: string };
const warningFacts = (text: string): WarningFacts => {
  try {
    return JSON.parse(text) || {};
  } catch {
    return {};
  }
};
export type ActiveWarning = { trigger: WarningTrigger; subject: string; level: WarningLevel; since: number; params: WarningFacts };
export async function activeWarnings(): Promise<ActiveWarning[]> {
  const rows = await all<WarningRow>("SELECT kind,subject,level,since,facts FROM ops_warnings ORDER BY since");
  return rows.map((r) => ({ trigger: r.kind, subject: r.subject, level: r.level, since: Number(r.since), params: { ...warningFacts(r.facts), trigger: r.kind, level: r.level, state: "start" } }));
}

// What Administration → Operations shows of the alert webhook: its settings, the
// secret and the last ten alerts sent; the security overview of auth
// (modules/auth/security-admin.ts) reads whether a webhook takes security
// incidents from it.
const alerts = opsAlertsTable;
export async function alertSettingsForAdmin() {
  const stored = await storedAlerts();
  return {
    url: stored?.url || "",
    events: stored?.events || [...alertEvents],
    // Shown to administrators to verify the X-Flowplan-Signature header.
    secret: stored?.plainSecret || "",
    sent: await orm
      .select({ event: alerts.event, day: alerts.day, sent_at: alerts.sent_at, status: alerts.status, error: alerts.error })
      .from(alerts)
      .orderBy(desc(alerts.sent_at))
      .limit(10),
  };
}
