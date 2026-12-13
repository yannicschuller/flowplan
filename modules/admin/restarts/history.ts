// The restart history (Administration → Überwachung → Neustarts): one row
// in restart_events per previous run that ended (modules/platform/restarts/tracker.ts
// classifies it) – when it was noticed, the run's start and uptime, the
// reason (clean, crash, oom, killed), the last heartbeat (memory) and, for
// an unexpected one, the error and the run's last 200 log lines (redacted).
// A clean restart is a light row without lines: the history shows every
// restart, the unexpected ones are those that matter. Kept 30 days (the
// daily operations sweep, modules/admin/admin-ops.ts). Per instance in cluster mode:
// every instance records the runs it took over.
//
// Alert (one per incident, like the stuck Litestream replica): a crash, or
// two unexpected restarts less than an hour apart. Restarts closer than an
// hour to each other form one incident; it is opened once (the first row's
// `incident` is claimed atomically), then the operator's webhook (event
// ops.unexpected_restart), the administrators' chat apps, the landing
// page's tile (for 24 hours) and an activity log entry.
import { z } from "zod";
import { errorMessage } from "@/modules/platform/error-message";
import { and, count, desc, eq, gte, inArray, isNotNull, isNull, lt, ne, sql } from "drizzle-orm";
import { audit, id } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { restartEventsTable } from "@/modules/admin/db-schema/restart-events";
import { ct } from "@/modules/platform/content-locale";
import { HttpError } from "@/modules/platform/http-error";
import { requireOpsAdmin } from "@/modules/workspaces/ops-admin";
import type { Identity } from "@/modules/shared/types";
import { claimPreviousRuns, classifyRun, memoryShare, sweepLogFiles, takePreviousRuns, type Heartbeat, type PreviousRun, type RestartReason } from "@/modules/platform/restarts/tracker";

const HOUR = 3_600_000,
  DAY = 24 * HOUR;
export const RESTARTS_KEEP_DAYS = 30;
// Unexpected restarts closer than this belong to one incident.
export const INCIDENT_GAP_MS = HOUR;
// The incident shows on the landing page's tile this long.
export const INCIDENT_SHOWN_MS = DAY;

export type RestartMemory = { rss: number; limit: number | null; workingSet: number | null; heapUsed: number; heapLimit: number; share: number | null };
export type RestartRow = {
  id: string;
  at: number;
  endedAt: number;
  instance: string;
  host: string;
  previousStart: number;
  uptimeMs: number;
  reason: RestartReason;
  signal: string | null;
  code: number | null;
  version: string | null;
  memory: RestartMemory | null;
  // The first line of the error (the whole one in the detail).
  error: string | null;
  lines: number;
  incident: boolean;
};
export type RestartDetail = RestartRow & { errorText: string | null; logLines: string[]; heartbeat: Heartbeat | null };

type Db = {
  id: string;
  at: number;
  ended_at: number;
  instance: string;
  host: string;
  previous_start: number;
  uptime_ms: number;
  reason: RestartReason;
  signal: string | null;
  exit_code: number | null;
  version: string | null;
  heartbeat: string | null;
  error: string | null;
  line_count: number;
  incident: string | null;
};
const r = restartEventsTable;
// Every column of Db.
const COLUMNS = {
  id: r.id,
  at: r.at,
  ended_at: r.ended_at,
  instance: r.instance,
  host: r.host,
  previous_start: r.previous_start,
  uptime_ms: r.uptime_ms,
  reason: sql<RestartReason>`${r.reason}`,
  signal: r.signal,
  exit_code: r.exit_code,
  version: r.version,
  heartbeat: r.heartbeat,
  error: r.error,
  line_count: r.line_count,
  incident: r.incident,
};

const parse = <T>(text: string | null): T | null => {
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
};
function memoryOf(h: Heartbeat | null): RestartMemory | null {
  if (!h) return null;
  const share = memoryShare(h);
  return { rss: h.rss, limit: h.memLimit, workingSet: h.memWorkingSet, heapUsed: h.heapUsed, heapLimit: h.heapLimit, share: share === null ? null : Math.round(share * 1000) / 1000 };
}
function row(r: Db): RestartRow {
  return {
    id: r.id,
    at: Number(r.at),
    endedAt: Number(r.ended_at),
    instance: r.instance,
    host: r.host,
    previousStart: Number(r.previous_start),
    uptimeMs: Number(r.uptime_ms),
    reason: r.reason,
    signal: r.signal,
    code: r.exit_code === null ? null : Number(r.exit_code),
    version: r.version,
    memory: memoryOf(parse<Heartbeat>(r.heartbeat)),
    error: r.error ? r.error.split("\n")[0].slice(0, 300) : null,
    lines: Number(r.line_count || 0),
    incident: !!r.incident,
  };
}

// Stores what the previous runs left (taken by the tracker at the start).
// Returns the rows written.
export async function recordPreviousRuns(runs: PreviousRun[], now = Date.now()) {
  const written: string[] = [];
  for (const prev of runs) {
    const c = classifyRun(prev);
    if (!c) continue;
    const h = prev.heartbeat;
    const unexpected = c.reason !== "clean";
    const rowId = id();
    await orm.insert(r).values({
      id: rowId,
      at: now,
      ended_at: c.endedAt,
      instance: String(h.instance || h.key).slice(0, 120),
      host: String(h.host || "").slice(0, 80),
      previous_start: h.startedAt,
      uptime_ms: c.uptimeMs,
      reason: c.reason,
      signal: c.signal,
      exit_code: c.code,
      version: h.version ? String(h.version).slice(0, 40) : null,
      heartbeat: JSON.stringify(h),
      error: c.error ? c.error.slice(0, 6000) : null,
      line_count: unexpected ? prev.lines.length : 0,
      incident: null,
      log_lines: unexpected && prev.lines.length ? JSON.stringify(prev.lines) : null,
    });
    written.push(rowId);
    if (unexpected)
      console.warn(
        `Restart: the previous run (${h.instance || h.key}, up ${Math.round(c.uptimeMs / 1000)} s) ended unexpectedly – ${c.reason}${c.error ? `: ${c.error.split("\n")[0]}` : ""}. Settings → Instance → Monitoring → Restarts has its last log lines.`,
      );
  }
  if (written.length) await checkRestartIncident(now);
  return written;
}

// The unexpected restarts of the last week, newest first, cut where two
// are an hour or more apart: the current chain.
async function currentChain(now: number) {
  const recent = await orm
    .select({ id: r.id, at: r.at, reason: COLUMNS.reason, incident: r.incident, instance: r.instance, error: r.error })
    .from(r)
    .where(and(ne(r.reason, "clean"), gte(r.at, now - 7 * DAY)))
    .orderBy(desc(r.at))
    .limit(200);
  const chain: typeof recent = [];
  for (const r of recent) {
    if (chain.length && Number(chain[chain.length - 1].at) - Number(r.at) >= INCIDENT_GAP_MS) break;
    chain.push(r);
  }
  return chain;
}

const reasonName = (reason: RestartReason) =>
  ({
    clean: ct("sauber beendet", "clean"),
    crash: ct("Absturz", "crash"),
    oom: ct("vermutlich Speicher voll (OOM)", "likely out of memory (OOM)"),
    killed: ct("ohne Spur beendet", "killed without trace"),
  })[reason];

// Opens the incident when the current chain is one (a crash, or two or
// more within the hour) and it was not opened yet. Returns the key when it
// was opened here.
export async function checkRestartIncident(now = Date.now()) {
  const chain = await currentChain(now);
  if (!chain.length || Number(chain[0].at) < now - INCIDENT_SHOWN_MS) return null;
  if (chain.length < 2 && !chain.some((r) => r.reason === "crash")) return null;
  const first = chain[chain.length - 1];
  const key = `restart:${first.id}`;
  // Claimed on the first row: one process opens it, once.
  const opened = (await changes(orm.update(r).set({ incident: key }).where(and(eq(r.id, first.id), isNull(r.incident))))) > 0;
  await orm.update(r).set({ incident: key }).where(and(isNull(r.incident), inArray(r.id, chain.map((c) => c.id))));
  if (!opened) return null;
  const instances = [...new Set(chain.map((r) => r.instance).filter(Boolean))];
  const crash = chain.find((r) => r.reason === "crash");
  const detail = [
    chain.length === 1
      ? ct("1 unerwarteter Neustart", "1 unexpected restart")
      : ct(`${chain.length} unerwartete Neustarts innerhalb einer Stunde`, `${chain.length} unexpected restarts within an hour`),
    [...new Set(chain.map((r) => reasonName(r.reason)))].join(", "),
    instances.length ? instances.join(", ") : null,
    crash?.error ? crash.error.split("\n")[0].slice(0, 200) : null,
  ]
    .filter(Boolean)
    .join(" · ");
  await audit("", "instance.restart.incident", "instance", JSON.stringify({ restarts: chain.length, reasons: chain.map((r) => r.reason), instances }));
  console.error(`Restart: ${detail} (Settings → Instance → Monitoring → Restarts).`);
  const { sendIncidentAlert } = await import("@/modules/admin/incident-alert");
  await sendIncidentAlert("unexpected_restart", key, detail, now).catch((error) => console.error("Restart alert failed", errorMessage(error) || "Unknown error"));
  return key;
}

// For the health alerts and the landing page (modules/admin/admin-ops.ts activeAlerts):
// an incident whose last restart is less than a day old.
export async function openRestartIncident(now = Date.now()) {
  const [last] = await orm.select({ incident: r.incident, at: r.at }).from(r).where(isNotNull(r.incident)).orderBy(desc(r.at)).limit(1);
  if (!last || last.incident === null || Number(last.at) < now - INCIDENT_SHOWN_MS) return null;
  const n = Number((await orm.select({ n: count() }).from(r).where(eq(r.incident, last.incident)))[0]?.n || 0);
  return { key: last.incident, restarts: n, lastAt: Number(last.at) };
}

export async function sweepRestartEvents(now = Date.now()) {
  await orm.delete(r).where(lt(r.at, now - RESTARTS_KEEP_DAYS * DAY));
  sweepLogFiles(now, RESTARTS_KEEP_DAYS * DAY);
}

/* ---------- Administration ---------- */

// A page of the history, newest first (20 at a time, "Weitere laden"):
// `only: "unexpected"` leaves out the clean ones. `total` counts what the
// filter matches, `counts` both segments of the retention.
export const RESTARTS_PAGE = 20;
export const RESTARTS_PAGE_MAX = 100;
export type RestartFilter = "all" | "unexpected";
export type RestartPage = { offset?: number; limit?: number; only?: RestartFilter };
export type RestartHistory = {
  restarts: RestartRow[];
  offset: number;
  total: number;
  more: boolean;
  counts: { all: number; unexpected: number };
  keepDays: number;
  unexpected24h: number;
  incident: Awaited<ReturnType<typeof openRestartIncident>>;
};
const whole = (n: RestartPage["limit"], fallback: number, max: number) => (n !== undefined && Number.isFinite(n) && n >= 0 ? Math.min(max, Math.floor(n)) : fallback);
export async function restartHistory(now = Date.now(), page: RestartPage = {}): Promise<RestartHistory> {
  const since = now - RESTARTS_KEEP_DAYS * DAY;
  const offset = whole(page.offset, 0, 100_000);
  const limit = Math.max(1, whole(page.limit, RESTARTS_PAGE, RESTARTS_PAGE_MAX));
  const only: RestartFilter = page.only === "unexpected" ? "unexpected" : "all";
  // limit and offset are whole numbers ≥ 0 (whole()), as Drizzle needs them.
  const rows = await orm
    .select(COLUMNS)
    .from(r)
    .where(and(gte(r.at, since), only === "unexpected" ? ne(r.reason, "clean") : undefined))
    .orderBy(desc(r.at), desc(r.id))
    .limit(limit)
    .offset(offset);
  // Portable SQL (SQLite and PostgreSQL): no boolean sums, no "day" alias.
  const [c] = await orm
    .select({
      n: count(),
      unexpected: sql<number>`coalesce(sum(case when ${r.reason} <> 'clean' then 1 else 0 end),0)`,
      last_day: sql<number>`coalesce(sum(case when ${r.reason} <> 'clean' and ${r.at} >= ${now - DAY} then 1 else 0 end),0)`,
    })
    .from(r)
    .where(gte(r.at, since));
  const counts = { all: Number(c?.n || 0), unexpected: Number(c?.unexpected || 0) };
  const total = only === "unexpected" ? counts.unexpected : counts.all;
  return {
    restarts: rows.map(row),
    offset,
    total,
    more: offset + rows.length < total,
    counts,
    keepDays: RESTARTS_KEEP_DAYS,
    unexpected24h: Number(c?.last_day || 0),
    incident: await openRestartIncident(now),
  };
}
export async function restartDetail(restartId: string): Promise<RestartDetail> {
  const [d] = await orm.select({ ...COLUMNS, log_lines: r.log_lines }).from(r).where(eq(r.id, restartId)).limit(1);
  if (!d) throw new HttpError(404, "Dieser Neustart ist nicht (mehr) gespeichert.");
  const lines = parse<unknown[]>(d.log_lines);
  return {
    ...row(d),
    errorText: d.error,
    logLines: Array.isArray(lines) ? lines.map((l) => String(l)) : [],
    heartbeat: parse<Heartbeat>(d.heartbeat),
  };
}
// The route (app/api/admin/monitoring/handler.ts ?view=restarts|restart,
// `&offset=&limit=&only=unexpected` for a page): administrators in the browser only.
export async function restartsForAdmin(user: Identity, restartId?: string | null, page: RestartPage = {}) {
  requireOpsAdmin(user);
  if (restartId != null && z.string().safeParse(restartId).success) {
    if (!restartId) throw new HttpError(400, "Ungültige Eingabe.");
    return await restartDetail(restartId.slice(0, 80));
  }
  return await restartHistory(Date.now(), page);
}

/* ---------- Worker ---------- */

const runtime: typeof globalThis & { flowplanRestartTimer?: ReturnType<typeof setInterval>; flowplanRestartSwept?: number } = globalThis;
async function recordTakenRuns(runs: PreviousRun[]) {
  if (!runs.length) return;
  await recordPreviousRuns(runs).catch((error) => console.error("Restart history failed", errorMessage(error) || "Unknown error"));
}
// instrumentation.ts, once the database is open: the runs the tracker took
// over at the start, then every five minutes runs of other containers on
// the same data folder that went stale since.
export async function startRestartWorker() {
  if (runtime.flowplanRestartTimer) return;
  await recordTakenRuns(takePreviousRuns());
  runtime.flowplanRestartTimer = setInterval(() => {
    recordTakenRuns(claimPreviousRuns()).catch(() => console.error("Restart history failed"));
    // This data folder's old log files (each instance may have its own).
    if (Date.now() - (runtime.flowplanRestartSwept ?? 0) >= DAY) {
      runtime.flowplanRestartSwept = Date.now();
      sweepLogFiles(Date.now(), RESTARTS_KEEP_DAYS * DAY);
    }
  }, 5 * 60_000);
  runtime.flowplanRestartTimer.unref?.();
}
