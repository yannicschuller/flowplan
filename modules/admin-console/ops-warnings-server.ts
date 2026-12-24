// Proactive warnings to the instance's administrators (#1558): once a
// minute memory, disk, CPU, server errors, queues and services are read
// (numbers the monitoring keeps anyway), the rules decide
// (modules/admin-console/ops-warnings-rules.ts), and a change is sent: as a notification of the
// kind "ops_warning" or "ops_critical" to every administrator (inbox, push,
// e-mail and chat apps by each one's own choice) and to the operator's
// webhook (event ops.server_warning, modules/instance/ops-alerts.ts).
//
// - ops_warnings holds what is going on now, one row per trigger and subject
//   (a host in cluster mode, a queue, a service). Every step first claims its
//   row in the same transaction that writes the notifications, so several
//   processes or instances never send a step twice and a restart forgets
//   nothing.
// - The round is the leader's (modules/platform/cluster/leader.ts). The samples of every
//   instance are in metrics_server, so one instance watches all of them.
// - The database itself: without it nothing can be stored, and nobody can
//   get an inbox message. Every instance checks it for itself, writes the
//   log and calls the webhook with the address it last read (in memory).
//   Once the database is back, the administrators get one notification that
//   it was away. A process that starts during the outage knows no address
//   and stays silent; docs/content/docs/operations.md says so.
import { z } from "zod";
import { adminUserIds } from "@/modules/instance/admin-ids";
import { errorMessage } from "@/modules/platform/error-message";
import { HttpError } from "@/modules/platform/http-error";
import { requireOpsAdmin } from "@/modules/workspaces/ops-admin";
import { activeWarnings, alertWebhook, sendWarningAlert, sendWarningDirectly, type AlertWebhook } from "@/modules/instance/ops-alerts";
import { all, audit, id, one, run, transaction } from "@/modules/platform/db";
import { ct, contentLocale } from "@/modules/platform/content-locale";
import { localeTag } from "@/modules/i18n/i18n";
import { clusterMode, instanceId } from "@/modules/platform/cluster/config";
import { checkBucket, checkDatabase, type Check } from "@/modules/platform/cluster/health";
import { leaderDuty } from "@/modules/platform/cluster/leader";
import { instanceAiSettings } from "@/modules/instance/ai-instance-settings";
import { workersPaused } from "@/modules/instance/instance-read-only";
import { MAIL_ATTEMPTS, mailConfig } from "@/modules/notifications/mail";
import { metricsEnabled } from "@/modules/platform/metrics";
import { NOTIFICATION_FIELDS, NOTIFICATION_FIELD_VALUES, notificationFields } from "@/modules/platform/notification-fields";
import { hostOf } from "@/modules/platform/server-metrics";
import { storageConfig } from "@/modules/platform/storage";
import { cleanWarningSettings, isWholeThreshold, thresholdConflict, warningLine, warningLink, WARNING_LIMITS, WARNING_QUEUES, WARNING_THRESHOLDS, WARNING_TRIGGERS } from "@/modules/shared/ops-warnings";
import type { WarningFacts, WarningLevel, WarningQueue, WarningSettings, WarningState, WarningThreshold, WarningTrigger } from "@/modules/shared/ops-warnings";
import { cpuReading, diskReading, errorsReading, memoryReading, nextStep, noteCheck, PACE_HOURS, queueReading, REMIND_AFTER_MS, RISE_MINUTES, serviceReading, type CpuSample, type DiskSample, type MemorySample, type QueueState, type Reading, type ServiceWatch } from "./ops-warnings-rules";
import type { Identity } from "@/modules/shared/types";

const MINUTE = 60_000,
  HOUR = 60 * MINUTE;
const KEY = "warnings";
// Without a sample for this long (an instance that is gone, statistics
// switched off) a warning is dropped without a word: nobody knows how it ended.
const FORGET_MS = HOUR;

/* ---------- Settings ---------- */

export async function warningSettings(): Promise<WarningSettings> {
  const row = await one<{ value: string }>("SELECT value FROM instance_settings WHERE key=?", KEY);
  try {
    return cleanWarningSettings(row ? JSON.parse(row.value) : null);
  } catch {
    return cleanWarningSettings(null);
  }
}
const threshold = (key: WarningThreshold) => {
  const [min, max] = WARNING_LIMITS[key];
  const value = z.number().min(min).max(max);
  return (isWholeThreshold(key) ? value.int() : value).optional();
};
const thresholdSchema = z.strictObject({
  memoryWarnShare: threshold("memoryWarnShare"),
  memoryCriticalShare: threshold("memoryCriticalShare"),
  memoryMinutes: threshold("memoryMinutes"),
  memoryRiseShare: threshold("memoryRiseShare"),
  memoryRiseFloorShare: threshold("memoryRiseFloorShare"),
  diskWarnShare: threshold("diskWarnShare"),
  diskWarnGb: threshold("diskWarnGb"),
  diskCriticalShare: threshold("diskCriticalShare"),
  diskWarnHours: threshold("diskWarnHours"),
  diskCriticalHours: threshold("diskCriticalHours"),
  cpuShare: threshold("cpuShare"),
  cpuMinutes: threshold("cpuMinutes"),
  errorsCount: threshold("errorsCount"),
  errorsShare: threshold("errorsShare"),
  errorsMinutes: threshold("errorsMinutes"),
  queueMinutes: threshold("queueMinutes"),
  serviceMinutes: threshold("serviceMinutes"),
} satisfies Record<WarningThreshold, z.ZodOptional<z.ZodNumber>>);
export const warningAction = z.object({ action: z.literal("warnings.save"), off: z.array(z.enum(WARNING_TRIGGERS)).max(WARNING_TRIGGERS.length).optional(), thresholds: thresholdSchema.optional() });

export async function saveWarningSettings(user: Identity, input: z.input<typeof warningAction>) {
  requireOpsAdmin(user);
  const body = warningAction.parse(input);
  const before = await warningSettings();
  const next: WarningSettings = {
    off: body.off ? WARNING_TRIGGERS.filter((trigger) => body.off!.includes(trigger)) : before.off,
    thresholds: { ...before.thresholds, ...body.thresholds },
  };
  const conflict = thresholdConflict(next.thresholds);
  if (conflict === "memory") throw new HttpError(400, "Beim Arbeitsspeicher muss die kritische Schwelle über der Warnschwelle liegen.");
  if (conflict === "disk") throw new HttpError(400, "Beim Speicherplatz muss die kritische Schwelle unter der Warnschwelle liegen.");
  if (conflict === "diskHours") throw new HttpError(400, "„Kritisch, wenn voll in“ muss kürzer sein als „Warnen, wenn voll in“.");
  await run("INSERT INTO instance_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", KEY, JSON.stringify(next));
  // What is switched off no longer holds – without an all-clear.
  for (const trigger of next.off) await run("DELETE FROM ops_warnings WHERE kind=?", trigger);
  const changed = WARNING_THRESHOLDS.filter((key) => next.thresholds[key] !== before.thresholds[key]);
  await audit(user.id, "admin.warnings", "instance", [`off: ${next.off.join(", ") || "–"}`, ...changed.map((key) => `${key}: ${before.thresholds[key]} → ${next.thresholds[key]}`)].join("; ").slice(0, 500));
}

/* ---------- What holds now ---------- */

type Row = { kind: WarningTrigger; subject: string; level: WarningLevel; since: number; notified_at: number; seen_at: number; facts: string };
const parse = (text: string): WarningFacts => {
  try {
    return JSON.parse(text) || {};
  } catch {
    return {};
  }
};
// Read by the health alerts below as well (modules/admin/admin-ops.ts).
export { activeWarnings, type ActiveWarning } from "@/modules/instance/ops-alerts";
export async function warningsForAdmin() {
  return { ...(await warningSettings()), active: await activeWarnings(), counting: metricsEnabled() };
}

/* ---------- The numbers ---------- */

type SampleRow = {
  at: number; host: string; instance: string; process_index: number; wall_ms: number; cpu_us: number; cpu_limit: number; rss: number;
  mem_limit: number; mem_limited: number; cgroup_mem: number | null; cgroup_anon: number | null; cgroup_file: number | null; host_available: number | null; uptime_s: number | null;
};
type HostSamples = { memory: MemorySample[]; cpu: CpuSample[] };
// One host's rows (one per process and minute) as samples per minute. The
// current minute is left out: not every process has written it.
export function hostSamples(rows: SampleRow[], now: number): HostSamples {
  const minutes = new Map<number, SampleRow[]>();
  for (const r of rows) if (Number(r.at) + MINUTE <= now) minutes.set(Number(r.at), [...(minutes.get(Number(r.at)) || []), r]);
  const times = [...minutes.keys()].sort((a, b) => a - b);
  const memory: MemorySample[] = [],
    cpu: CpuSample[] = [];
  for (const at of times) {
    const found = minutes.get(at)!;
    // Fewer processes than in the minutes around: one missed this minute,
    // so the sums over the processes would be too low.
    const usual = Math.max(...times.filter((x) => Math.abs(x - at) <= 5 * MINUTE).map((x) => minutes.get(x)!.length));
    const complete = found.length >= usual;
    const uptimeS = Math.max(...found.map((r) => Number(r.uptime_s) || 0));
    const first = [...found].sort((a, b) => a.process_index - b.process_index)[0];
    const limit = Number(first.mem_limit);
    let used: number | null = null;
    // The whole host: what is not available any more (its caches are).
    if (!Number(first.mem_limited) && first.host_available !== null) used = Math.max(0, limit - Number(first.host_available));
    // The container without its file cache, which is given back when needed.
    else if (first.cgroup_mem !== null && first.cgroup_file !== null) used = Math.max(Number(first.cgroup_anon) || 0, Number(first.cgroup_mem) - Number(first.cgroup_file));
    else if (first.cgroup_anon !== null) used = Number(first.cgroup_anon);
    else if (complete) used = found.reduce((a, r) => a + Number(r.rss), 0);
    if (used !== null) memory.push({ at, uptimeS, used, limit });
    const cores = Number(first.cpu_limit) / 1000;
    if (complete && cores > 0) cpu.push({ at, uptimeS, share: found.reduce((a, r) => a + (Number(r.wall_ms) > 0 ? Number(r.cpu_us) / 1000 / Number(r.wall_ms) : 0), 0) / cores });
  }
  return { memory, cpu };
}
// A host's name for the warning: without the supervisor's pid of several
// processes (hostKey, modules/platform/server-metrics.ts), which changes with a restart.
const hostName = (r: { host: string; instance: string; process_index: number }) => hostOf(r).replace(/:\d+$/, "");

// The rows per host: '' outside cluster mode, where there is only one –
// and the CPU and memory only of its latest run.
async function samples(settings: WarningSettings, now: number) {
  const t = settings.thresholds;
  const minutes = Math.max(RISE_MINUTES + 5, t.cpuMinutes, t.memoryMinutes) + 15;
  const rows = await all<SampleRow>(
    "SELECT at,host,instance,process_index,wall_ms,cpu_us,cpu_limit,rss,mem_limit,mem_limited,cgroup_mem,cgroup_anon,cgroup_file,host_available,uptime_s FROM metrics_server WHERE at>=? ORDER BY at",
    now - minutes * MINUTE,
  );
  const disks = await all<{ at: number; host: string; instance: string; process_index: number; total: number; free: number }>(
    "SELECT at,host,instance,process_index,disk_total AS total,disk_free AS free FROM metrics_server WHERE at>=? AND disk_total IS NOT NULL AND disk_free IS NOT NULL ORDER BY at",
    now - PACE_HOURS * HOUR - 5 * MINUTE,
  );
  const cluster = clusterMode();
  const byHost = new Map<string, SampleRow[]>();
  const newest = rows.length ? hostOf(rows.at(-1)!) : "";
  for (const r of rows) {
    if (!cluster && hostOf(r) !== newest) continue;
    const key = cluster ? hostName(r) : "";
    byHost.set(key, [...(byHost.get(key) || []), r]);
  }
  const byDisk = new Map<string, Map<number, DiskSample>>();
  for (const r of disks) {
    const key = cluster ? hostName(r) : "";
    if (!byDisk.has(key)) byDisk.set(key, new Map());
    byDisk.get(key)!.set(Number(r.at), { at: Number(r.at), total: Number(r.total), free: Number(r.free) });
  }
  return {
    hosts: new Map([...byHost].map(([key, list]) => [key, hostSamples(list, now)])),
    disks: new Map([...byDisk].map(([key, map]) => [key, [...map.values()]])),
    // How long the server has been up (the longest of its processes).
    uptimeS: rows.length ? Math.max(...rows.filter((r) => Number(r.at) >= now - 3 * MINUTE).map((r) => Number(r.uptime_s) || 0), 0) : 0,
  };
}

const at = (value: number | string | null | undefined) => (value === null || value === undefined ? null : Number(value));
// Each queue: what should have gone by now, since when the oldest of it
// waits, and when the queue last got something through. null: not set up.
export async function queueStates(now: number): Promise<Record<WarningQueue, QueueState | null>> {
  const state = async (waiting: string, done: string, ...args: number[]): Promise<QueueState> => {
    const w = await one<{ n: number; oldest: number | string | null }>(waiting, ...args);
    return { waiting: Number(w?.n || 0), oldestAt: at(w?.oldest), lastDoneAt: at((await one<{ last: number | null }>(done))?.last) };
  };
  const mail = mailConfig() ? await state(`SELECT COUNT(*) n,MIN(queued_at) oldest FROM mail_queue WHERE sent_at IS NULL AND attempts<${MAIL_ATTEMPTS} AND queued_at IS NOT NULL`, "SELECT MAX(sent_at) AS last FROM mail_queue") : null;
  // Tried five times within minutes: what waits longer was not tried, or
  // the relay is away (modules/notifications/push.ts).
  const pushed = await one<{ n: number; oldest: string | null }>(
    "SELECT COUNT(*) n,MIN(n.created_at) oldest FROM push_deliveries d JOIN notifications n ON n.id=d.notification_id WHERE d.delivered_at IS NULL AND d.attempts<5",
  );
  const push: QueueState = {
    waiting: Number(pushed?.n || 0),
    oldestAt: pushed?.oldest ? Date.parse(`${String(pushed.oldest).replace(" ", "T")}Z`) || null : null,
    lastDoneAt: at((await one<{ last: number | null }>("SELECT MAX(delivered_at) AS last FROM push_deliveries"))?.last),
  };
  // One receiver that does not answer is its own problem, not the queue's:
  // it counts when two or more fail and nothing got through since – also
  // what was given up meanwhile (after about half an hour), for a day – or
  // when entries are overdue and nobody tried them.
  const webhookDone = at((await one<{ last: number | null }>("SELECT MAX(delivered_at) AS last FROM webhook_deliveries"))?.last);
  const failing = await one<{ receivers: number; n: number; oldest: number | null }>(
    "SELECT COUNT(DISTINCT webhook_id) receivers,COUNT(*) n,MIN(created_at) oldest FROM webhook_deliveries WHERE delivered_at IS NULL AND attempts>0 AND created_at>?",
    Math.max(webhookDone ?? 0, now - 24 * HOUR),
  );
  const overdue = await one<{ n: number; oldest: number | null }>("SELECT COUNT(*) n,MIN(created_at) oldest FROM webhook_deliveries WHERE delivered_at IS NULL AND attempts<6 AND next_at<?", now - 5 * MINUTE);
  const counted = Number(failing?.receivers || 0) >= 2 ? failing : overdue;
  const webhooks: QueueState = { waiting: Number(counted?.n || 0), oldestAt: at(counted?.oldest), lastDoneAt: webhookDone };
  // Values that wait for a used-up quota are postponed on purpose.
  const aiSettings = await instanceAiSettings().catch((error) => {
    console.error("AI settings for the warnings failed:", errorMessage(error));
    return null;
  });
  const ai = aiSettings?.enabled
    ? await state("SELECT COUNT(*) n,MIN(queued_at) oldest FROM ai_cell_jobs WHERE next_at<=?", "SELECT MAX(computed_at) AS last FROM ai_cell_meta", now + 15 * MINUTE)
    : null;
  return { mail, push, webhooks, ai };
}

/* ---------- Sending ---------- */

export type SentWarning = { trigger: WarningTrigger; subject: string; state: WarningState; level: WarningLevel };

const text = (params: WarningFacts, t: (de: string, en: string) => string, tag: string) => warningLine(params, t, tag) || "";
async function notifyAdmins(trigger: WarningTrigger, level: WarningLevel, params: WarningFacts) {
  const kind = level === "critical" ? "ops_critical" : "ops_warning";
  for (const admin of await adminUserIds())
    await run(
      `INSERT INTO notifications(id,user_id,body,kind,link,${NOTIFICATION_FIELDS}) VALUES(?,?,?,?,?,${NOTIFICATION_FIELD_VALUES})`,
      id(),
      admin,
      text(params, (de) => de, "de-DE"),
      kind,
      warningLink(trigger),
      ...notificationFields({ subtype: "server_warning", severity: params.state === "end" ? null : level === "critical" ? "critical" : "warn", params }),
    );
}
function dispatch() {
  // Push also starts the chat apps (modules/notifications/push.ts).
  import("@/modules/notifications/push").then((m) => m.dispatchPush()).catch(() => console.error("Warning push dispatch failed"));
  import("@/modules/notifications/mail").then((m) => m.dispatchMail()).catch(() => console.error("Warning mail dispatch failed"));
}

// One reading against the stored row: the step it leads to is claimed (the
// row changed by exactly one process) and sent.
async function apply(trigger: WarningTrigger, subject: string, reading: Reading, row: Row | undefined, now: number, host: string): Promise<SentWarning | null> {
  if (row && !reading.known) {
    if (now - Number(row.seen_at) >= FORGET_MS) await run("DELETE FROM ops_warnings WHERE kind=? AND subject=? AND seen_at=?", trigger, subject, row.seen_at);
    return null;
  }
  const active = row ? { level: row.level, since: Number(row.since), notifiedAt: Number(row.notified_at) } : null;
  const step = nextStep(active, reading, now);
  const facts: WarningFacts = {
    ...reading.facts,
    ...(trigger === "queues" ? { queue: subject } : trigger === "services" ? { service: subject } : !!host && { host }),
  };
  const stored = JSON.stringify(facts);
  if (!step) {
    if (row) await run("UPDATE ops_warnings SET seen_at=?,facts=? WHERE kind=? AND subject=? AND since=?", now, stored, trigger, subject, row.since);
    return null;
  }
  const level: WarningLevel = step === "start" ? reading.level! : step === "critical" ? "critical" : active!.level;
  const lasting = active ? Math.round((now - active.since) / MINUTE) : 0;
  const params: WarningFacts = {
    ...facts,
    trigger,
    level,
    state: step,
    ...(step === "reminder" && { lasting }),
    // How long the service was away, not how long it has answered since.
    ...(trigger === "services" && step === "end" && { minutes: Math.max(1, lasting) }),
  };
  const claimed = await transaction(async () => {
    const { changes } =
      step === "start"
        ? await run("INSERT INTO ops_warnings(kind,subject,level,since,notified_at,seen_at,facts) VALUES(?,?,?,?,?,?,?) ON CONFLICT DO NOTHING", trigger, subject, level, now, now, now, stored)
        : step === "end"
          ? await run("DELETE FROM ops_warnings WHERE kind=? AND subject=? AND since=?", trigger, subject, row!.since)
          : await run(
              "UPDATE ops_warnings SET level=?,notified_at=?,seen_at=?,facts=? WHERE kind=? AND subject=? AND since=? AND notified_at=? AND level=?",
              level, now, now, stored, trigger, subject, row!.since, row!.notified_at, row!.level,
            );
    if (!changes) return false;
    await notifyAdmins(trigger, level, params);
    return true;
  });
  if (!claimed) return null;
  dispatch();
  await sendWarningAlert(
    `${trigger}:${subject.slice(0, 40)}:${active?.since ?? now}:${step === "reminder" ? now : step}`,
    text(params, ct, localeTag(contentLocale())),
    { trigger, level, state: step, ...(!!host && { host }), ...(!!facts.queue && { queue: String(facts.queue) }), ...(!!facts.service && { service: String(facts.service) }) },
    now,
  ).catch((error) => console.error("Warning webhook failed:", errorMessage(error)));
  return { trigger, subject, state: step, level };
}

/* ---------- A round ---------- */

type Watch = { bucket?: ServiceWatch; database?: ServiceWatch; down?: { since: number; notifiedAt: number }; known?: { settings: WarningSettings; webhook: AlertWebhook | null }; timer?: ReturnType<typeof setInterval>; running?: boolean; checking?: boolean };
const holder: typeof globalThis & { flowplanWarnings?: Watch } = globalThis;
const watch = () => (holder.flowplanWarnings ??= {});
export const resetWarningsForTests = () => {
  holder.flowplanWarnings = undefined;
};

export async function checkWarnings(now = Date.now(), checks: { bucket?: () => Promise<Check> } = {}): Promise<SentWarning[]> {
  const settings = await warningSettings();
  const t = settings.thresholds;
  const on = (trigger: WarningTrigger) => !settings.off.includes(trigger);
  const rows = await all<Row>("SELECT kind,subject,level,since,notified_at,seen_at,facts FROM ops_warnings");
  const readings: { trigger: WarningTrigger; subject: string; reading: Reading; host: string }[] = [];
  const add = (trigger: WarningTrigger, subject: string, reading: Reading, host = "") => readings.push({ trigger, subject, reading, host });
  const measured = await samples(settings, now);
  // The instance's name only where there are several.
  const named = (subject: string) => (measured.hosts.size > 1 || measured.disks.size > 1 ? subject : "");
  for (const [subject, s] of measured.hosts) {
    if (on("memory")) add("memory", subject, memoryReading(s.memory, t, now), named(subject));
    if (on("cpu")) add("cpu", subject, cpuReading(s.cpu, t, now), named(subject));
  }
  if (on("disk"))
    for (const [subject, list] of measured.disks) {
      const row = rows.find((r) => r.kind === "disk" && r.subject === subject);
      add("disk", subject, diskReading(list, t, now, row && String(parse(row.facts).reason)), named(subject));
    }
  if (on("errors")) {
    const minutes = await all<{ at: number; requests: number; errors: number }>("SELECT at,requests,errors FROM metrics_minute WHERE at>=?", now - (t.errorsMinutes * 2 + 3) * MINUTE);
    add("errors", "", errorsReading(minutes.map((m) => ({ at: Number(m.at), requests: Number(m.requests), errors: Number(m.errors) })), t, now, metricsEnabled(), measured.uptimeS));
  }
  if (on("queues")) {
    const states = await queueStates(now);
    for (const queue of WARNING_QUEUES) add("queues", queue, queueReading(states[queue], t, now));
  }
  if (on("services") && (checks.bucket || storageConfig())) {
    const w = watch();
    w.bucket = noteCheck(w.bucket ?? null, (await (checks.bucket ?? (() => checkBucket(now)))()).ok, now);
    add("services", "s3", serviceReading(w.bucket, t, now));
  }
  const sent: SentWarning[] = [];
  for (const r of readings) {
    const step = await apply(r.trigger, r.subject, r.reading, rows.find((x) => x.kind === r.trigger && x.subject === r.subject), now, r.host);
    if (step) sent.push(step);
  }
  // Rows nothing was read for: switched off, or their subject is gone.
  for (const row of rows) {
    if (readings.some((r) => r.trigger === row.kind && r.subject === row.subject)) continue;
    if (!on(row.kind)) await run("DELETE FROM ops_warnings WHERE kind=? AND subject=?", row.kind, row.subject);
    else await apply(row.kind, row.subject, { known: false, level: null, clear: false, facts: {} }, row, now, "");
  }
  return sent;
}

/* ---------- The database itself ---------- */

const databaseParams = (state: WarningState, minutes: number, lasting = minutes): WarningFacts => ({
  trigger: "services",
  service: "database",
  level: "critical",
  state,
  minutes,
  ...(state === "reminder" && { lasting }),
  ...(clusterMode() && { host: instanceId() }),
});
// By webhook and in the log only while the database is away, on every
// instance for itself; afterwards one notification for the administrators.
export async function watchDatabase(now = Date.now(), check: () => Promise<Check> = checkDatabase): Promise<WarningState | null> {
  const w = watch();
  const result = await check();
  w.database = noteCheck(w.database ?? null, result.ok, now);
  if (result.ok)
    try {
      w.known = { settings: await warningSettings(), webhook: await alertWebhook("server_warning") };
    } catch {}
  const settings = w.known?.settings ?? cleanWarningSettings(null);
  if (settings.off.includes("services")) {
    w.down = undefined;
    return null;
  }
  const reading = serviceReading(w.database, settings.thresholds, now);
  const step: WarningState | null = !w.down ? (reading.level ? "start" : null) : reading.clear ? "end" : !result.ok && now - w.down.notifiedAt >= REMIND_AFTER_MS ? "reminder" : null;
  if (!step) return null;
  if (step === "start") w.down = { since: w.database.since, notifiedAt: now };
  const since = w.down!.since;
  // Back since the first check that worked.
  const minutes = Math.max(1, Math.round(((step === "end" ? w.database.since : now) - since) / MINUTE));
  if (step === "end") w.down = undefined;
  else w.down!.notifiedAt = now;
  const params = databaseParams(step, minutes);
  const line = text(params, ct, localeTag(contentLocale()));
  // English like the rest of the log.
  if (step === "end") console.warn(`Database reachable again after about ${minutes} min.`);
  else console.error(`Database not reachable for ${minutes} min: ${result.error || "no answer"}`);
  const extra = { trigger: "services", level: "critical", state: step, service: "database", ...(!!params.host && { host: String(params.host) }) };
  const webhook = w.known?.webhook ?? null;
  const answer = webhook ? await sendWarningDirectly(webhook, line, extra, now) : null;
  if (step === "end") {
    // One notification per outage, whichever instance is first.
    const told = await transaction(async () => {
      if (await one("SELECT 1 FROM ops_alerts WHERE event='server_warning' AND day LIKE 'database:%' AND sent_at>=?", since)) return false;
      if (!(await run("INSERT INTO ops_alerts(event,day,sent_at,status,error) VALUES('server_warning',?,?,?,?) ON CONFLICT DO NOTHING", `database:${Math.floor(now / (10 * MINUTE))}`, now, answer?.status ?? null, answer?.error ?? null)).changes)
        return false;
      const { host: _, ...shared } = params;
      await notifyAdmins("services", "critical", shared);
      return true;
    });
    if (told) dispatch();
  }
  return step;
}

/* ---------- Worker ---------- */

// Once a minute, in process 1 of every host (modules/api/server-workers.ts).
export function startWarningsWorker() {
  const w = watch();
  if (w.timer) return;
  const tick = async () => {
    // Two guards: a round that hangs on the database must not keep the
    // check from noticing that.
    if (!w.checking) {
      w.checking = true;
      try {
        await watchDatabase();
      } catch (error) {
        console.error("Database check failed:", errorMessage(error));
      } finally {
        w.checking = false;
      }
    }
    if (w.running || (w.database && !w.database.ok)) return;
    w.running = true;
    try {
      // While the instance moves nothing is written (modules/admin/instance-move.ts).
      if (!(await workersPaused())) await leaderDuty("warnings", () => checkWarnings());
    } catch (error) {
      console.error("Warnings check failed:", errorMessage(error));
    } finally {
      w.running = false;
    }
  };
  const run = () => {
    tick().catch((error) => console.error("Warnings worker failed:", errorMessage(error)));
  };
  w.timer = setInterval(run, MINUTE);
  w.timer.unref?.();
  setTimeout(run, 45_000).unref?.();
}
