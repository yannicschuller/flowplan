import { buildInfo } from "@/modules/platform/build-info";
import { storageStatus, uploadsInFlightCount } from "@/modules/platform/storage";
import { statSync } from "node:fs";
import { resolve } from "node:path";
import { and, count as countRows, eq, gt, gte, isNotNull, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { databaseBytes } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { chatChannelsTable } from "@/modules/platform/db-schema/chat-channels";
import { dateRemindersTable } from "@/modules/platform/db-schema/date-reminders";
import { fileVersionsTable } from "@/modules/platform/db-schema/file-versions";
import { filesTable } from "@/modules/platform/db-schema/files";
import { notebookStickersTable } from "@/modules/platform/db-schema/notebook-stickers";
import { notebookTemplatesTable } from "@/modules/platform/db-schema/notebook-templates";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { pushDeliveriesTable } from "@/modules/platform/db-schema/push-deliveries";
import { rowSnapshotsTable } from "@/modules/platform/db-schema/row-snapshots";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { searchDirtyTable } from "@/modules/platform/db-schema/search-dirty";
import { securityBlocksTable } from "@/modules/platform/db-schema/security-blocks";
import { securityIncidentsTable } from "@/modules/platform/db-schema/security-incidents";
import { snapshotsTable } from "@/modules/platform/db-schema/snapshots";
import { templateFilesTable } from "@/modules/platform/db-schema/template-files";
import { templatesTable } from "@/modules/platform/db-schema/templates";
import { workspaceFontsTable } from "@/modules/platform/db-schema/workspace-fonts";
import { workspacesTable } from "@/modules/platform/db-schema/workspaces";
import { HttpError } from "@/modules/platform/http-error";
import { retentionDays } from "@/modules/instance/snapshot-retention";
import { defaultQuotaMb, figure } from "@/modules/instance/workspace-quota";
import { demoCounts } from "@/modules/auth/demo";
import { securityCounters } from "@/modules/auth/security-events";
import { runtimeMetricLines, runtimeMetricsOn } from "@/modules/platform/runtime-metrics";
import { clusterMode, instanceId } from "@/modules/platform/cluster/config";
import { isLeader, skippedDuties } from "@/modules/platform/cluster/leader";
import { liveStreamCount } from "@/modules/platform/cluster/runtime";
import { multiProcess, processIndex, processTable } from "@/modules/platform/cluster/processes";
import { poolStats } from "@/modules/platform/db-driver";
import { workerPoolState } from "@/modules/platform/worker-pool";

// What the earlier versions of files take (#1659, modules/file-versions/file-versions.ts).
export async function fileVersionUsage() {
  const [row] = await orm.select({ n: countRows(), b: sql`sum(${fileVersionsTable.size})` }).from(fileVersionsTable);
  return { files: Number(row?.n || 0), bytes: Number(row?.b || 0) };
}
// The uploads' bytes: files with their versions and the files kept with templates.
export async function uploadBytes() {
  return (
    (await figure(orm.select({ n: sql`sum(${filesTable.size})` }).from(filesTable))) +
    (await fileVersionUsage()).bytes +
    (await figure(orm.select({ n: sql`sum(length(${templateFilesTable.data}))` }).from(templateFilesTable)))
  );
}
// shared=false (the metrics of a cluster pod that does not lead): only what
// belongs to this process, no counts from the database.
export async function instanceMetrics(options: { shared?: boolean } = {}) {
  const shared = options.shared ?? true;
  // Not run at all when not shared.
  const count = async (table: PgTable, where?: SQL) => (shared ? await figure(orm.select({ n: countRows() }).from(table).where(where)) : 0);
  const f = filesTable,
    p = pagesTable,
    pd = pushDeliveriesTable;
  const demos = await demoCounts();
  return {
    databaseBytes: shared ? await databaseBytes() : 0,
    uploadBytes: shared ? await uploadBytes() : 0,
    files: await count(f),
    pages: await count(p, isNull(p.deleted_at)),
    // Of those, days of journals (shown apart: "120 Seiten · 340 Journaltage").
    journalDays: await count(p, and(isNull(p.deleted_at), isNotNull(p.journal_date))),
    trashedPages: await count(p, isNotNull(p.deleted_at)),
    rows: await count(rowsTable),
    snapshots: (await count(snapshotsTable)) + (await count(rowSnapshotsTable)),
    pushPending: await count(pd, and(isNull(pd.delivered_at), lt(pd.attempts, 5))),
    pushFailed: await count(pd, and(isNull(pd.delivered_at), gte(pd.attempts, 5))),
    searchBacklog: await count(searchDirtyTable),
    reminders: await count(dateRemindersTable),
    demosActive: demos.active,
    demosStarted: demos.started,
    retentionDays: await retentionDays(),
    defaultQuotaMb: await defaultQuotaMb(),
    uptimeSeconds: Math.round(process.uptime()),
    node: process.version,
  };
}
// The stored bytes of every workspace, as workspaceBytes() counts them,
// with one grouped query per kind of file instead of six per workspace
// (#1055): files has no index on page_id, so the per-workspace join read
// the whole table once for every workspace.
export async function workspaceUsage() {
  const workspaces = await orm.select({ id: workspacesTable.id, quota_mb: workspacesTable.quota_mb }).from(workspacesTable);
  const bytes = new Map<string, number>();
  const add = async (query: PromiseLike<{ w: string | null; n: unknown }[]>) => {
    for (const r of await query) if (r.w) bytes.set(r.w, (bytes.get(r.w) || 0) + Number(r.n || 0));
  };
  const f = filesTable,
    fv = fileVersionsTable,
    p = pagesTable,
    tf = templateFilesTable,
    t = templatesTable,
    ns = notebookStickersTable,
    nt = notebookTemplatesTable,
    wf = workspaceFontsTable,
    c = chatChannelsTable;
  await add(orm.select({ w: p.workspace_id, n: sql`sum(${f.size})` }).from(f).innerJoin(p, eq(p.id, f.page_id)).groupBy(p.workspace_id));
  await add(
    orm
      .select({ w: p.workspace_id, n: sql`sum(${fv.size})` })
      .from(fv)
      .innerJoin(f, eq(f.id, fv.file_id))
      .innerJoin(p, eq(p.id, f.page_id))
      .groupBy(p.workspace_id),
  );
  await add(orm.select({ w: t.workspace_id, n: sql`sum(length(${tf.data}))` }).from(tf).innerJoin(t, eq(t.id, tf.template_id)).groupBy(t.workspace_id));
  await add(orm.select({ w: ns.workspace_id, n: sql`sum(coalesce(length(${ns.data}),0))` }).from(ns).groupBy(ns.workspace_id));
  await add(orm.select({ w: nt.workspace_id, n: sql`sum(length(${nt.data}))` }).from(nt).groupBy(nt.workspace_id));
  await add(orm.select({ w: wf.workspace_id, n: sql`sum(length(${wf.data}))` }).from(wf).groupBy(wf.workspace_id));
  await add(orm.select({ w: c.workspace_id, n: sql`sum(${f.size})` }).from(f).innerJoin(c, eq(c.id, f.chat_channel_id)).where(isNull(f.page_id)).groupBy(c.workspace_id));
  const fallback = await defaultQuotaMb();
  return workspaces.map((w) => ({ id: w.id, bytes: bytes.get(w.id) || 0, quotaMb: w.quota_mb, effectiveQuotaMb: w.quota_mb ?? fallback }));
}
export async function setWorkspaceQuota(workspaceId: string, quotaMb: number | null) {
  if (!(await changes(orm.update(workspacesTable).set({ quota_mb: quotaMb }).where(eq(workspacesTable.id, workspaceId)))))
    throw new HttpError(404, "Arbeitsbereich nicht gefunden.");
}

// Prometheus text exposition of the instance metrics and per-workspace
// storage. Workspace IDs only, never names or content.
//
// Cluster mode: every pod is scraped (the Helm chart's ServiceMonitor).
// What belongs to the process – uptime, version, memory and CPU, its
// database connections, open live streams, security events counted in
// memory – each pod reports with its instance_id. The installation's
// figures read from the database (pages, files, queues, workspaces …) only
// the leader reports, so that a sum over the pods counts them once
// (flowplan_metrics_shared says which pod it is).
export async function prometheusMetrics() {
  const cluster = clusterMode();
  const shared = !cluster || isLeader();
  // Several processes on one host (FLOWPLAN_PROCESSES): a scrape reaches one
  // of them; what is its own carries its number, the installation's figures
  // are the same from each, and the supervisor's table (flowplan_host_*)
  // covers all processes in every scrape.
  const own = { ...(cluster && { instance_id: instanceId() }), ...(multiProcess() && { process: String(processIndex()) }) };
  const m = await instanceMetrics({ shared }),
    lines: string[] = [];
  const metric = (
    name: string,
    help: string,
    type: "gauge" | "counter",
    values: [Record<string, string>, number][],
    perProcess = false,
  ) => {
    lines.push(
      `# HELP flowplan_${name} ${help}`,
      `# TYPE flowplan_${name} ${type}`,
    );
    for (const [labels, value] of values) {
      const text = Object.entries(perProcess ? { ...own, ...labels } : labels)
        .map(([k, v]) => `${k}="${v.replace(/["\\\n]/g, "")}"`)
        .join(",");
      lines.push(`flowplan_${name}${text ? `{${text}}` : ""} ${value}`);
    }
  };
  const gauge = (name: string, help: string, value: number) =>
    metric(name, help, "gauge", [[{}, value]]);
  const processGauge = (name: string, help: string, value: number) =>
    metric(name, help, "gauge", [[{}, value]], true);
  if (cluster) {
    processGauge("metrics_shared", "1 on the pod that reports the installation's figures (the leader), else 0.", shared ? 1 : 0);
    processGauge("leader", "1 while this pod leads (runs the singleton jobs).", isLeader() ? 1 : 0);
  }
  if (shared) {
    gauge(
      "database_bytes",
      "SQLite database and WAL size in bytes.",
      m.databaseBytes,
    );
    gauge(
      "upload_bytes",
      "Stored uploads and template files in bytes.",
      m.uploadBytes,
    );
    gauge("files", "Stored files.", m.files);
    const mirror = await storageStatus();
    if (mirror.enabled)
      gauge(
        "object_storage_pending",
        "Files waiting to be uploaded to or deleted from object storage.",
        mirror.pending,
      );
    gauge("pages", "Pages outside the trash.", m.pages);
    gauge("trashed_pages", "Pages in the trash.", m.trashedPages);
    gauge("rows", "Database records.", m.rows);
    gauge("snapshots", "Saved page and record versions.", m.snapshots);
    gauge("push_pending", "Push deliveries waiting for retry.", m.pushPending);
    gauge("push_failed", "Push deliveries given up after retries.", m.pushFailed);
    gauge(
      "search_backlog",
      "Search index entries waiting for indexing.",
      m.searchBacklog,
    );
    gauge("date_reminders", "Scheduled date reminders.", m.reminders);
    gauge("demos_active", "Public demo sessions currently running.", m.demosActive);
  }
  metric("demos_started_total", "Public demos started on this instance.", "counter", [[{}, m.demosStarted]], true);
  processGauge("uptime_seconds", "Process uptime in seconds.", m.uptimeSeconds);
  const build = buildInfo();
  // One family (Prometheus refuses a second HELP/TYPE of the same name).
  metric("build_info", "The running version, commit and Node.js runtime (always 1).", "gauge", [[{ version: build.version, commit: build.commit.slice(0, 12), node: m.node }, 1]], true);
  if (shared) {
    const usage = await workspaceUsage();
    metric(
      "workspace_bytes",
      "Stored bytes per workspace.",
      "gauge",
      usage.map((w) => [{ workspace: w.id }, w.bytes]),
    );
    metric(
      "workspace_quota_bytes",
      "Effective storage quota per workspace in bytes (0 = unlimited).",
      "gauge",
      usage.map((w) => [{ workspace: w.id }, w.effectiveQuotaMb * 1024 * 1024]),
    );
  }
  // Security observability (modules/auth/security-events.ts, modules/auth/security-detect.ts).
  metric(
    "security_events_total",
    "Security events since the process started, by event and severity.",
    "counter",
    securityCounters().map((c) => [{ event: c.kind, severity: c.severity }, c.value]),
    true,
  );
  if (shared) {
    metric(
      "security_incidents_open",
      "Open security incidents by rule and severity.",
      "gauge",
      (
        await orm
          .select({ rule: securityIncidentsTable.rule, severity: securityIncidentsTable.severity, n: countRows() })
          .from(securityIncidentsTable)
          .where(isNull(securityIncidentsTable.resolved_at))
          .groupBy(securityIncidentsTable.rule, securityIncidentsTable.severity)
      ).map((r) => [{ rule: r.rule, severity: r.severity }, r.n]),
    );
    gauge(
      "security_blocks",
      "Blocked addresses and networks.",
      await figure(orm.select({ n: countRows() }).from(securityBlocksTable).where(or(isNull(securityBlocksTable.until), gt(securityBlocksTable.until, Date.now())))),
    );
  }
  if (cluster) {
    // The process, always in cluster mode (FLOWPLAN_METRICS_LOOP adds the
    // event loop and the same figures below for a single container).
    if (!runtimeMetricsOn) {
      const mem = process.memoryUsage(),
        cpu = process.cpuUsage();
      metric("process_cpu_seconds_total", "User and system CPU time of the process.", "counter", [[{}, (cpu.user + cpu.system) / 1e6]], true);
      processGauge("process_resident_memory_bytes", "Resident memory of the process.", mem.rss);
      processGauge("process_heap_used_bytes", "V8 heap in use.", mem.heapUsed);
    }
    const pool = poolStats();
    if (pool)
      metric(
        "db_pool_connections",
        "PostgreSQL connections of this pod's pool by state (total, idle, waiting requests).",
        "gauge",
        [
          [{ state: "total" }, pool.total],
          [{ state: "idle" }, pool.idle],
          [{ state: "waiting" }, pool.waiting],
        ],
        true,
      );
    processGauge("live_streams", "Open server-sent event streams (live editing, cursors) on this pod.", liveStreamCount());
    processGauge("storage_uploads_in_flight", "Files being written to the bucket right now.", uploadsInFlightCount());
    metric("leader_skipped_rounds_total", "Leader rounds left out (another round of the duty still running, or a newer term).", "counter", [[{}, skippedDuties()]], true);
  }
  const table = await processTable();
  if (table) {
    const rows = table.filter((p) => p.role !== "supervisor");
    gauge("host_processes", "Flowplan processes the supervisor runs on this host (FLOWPLAN_PROCESSES).", rows.length);
    gauge("host_processes_running", "Of them running now.", rows.filter((p) => p.running).length);
    const of = (p: (typeof table)[number]) => ({ process: String(p.index), role: p.role });
    metric("host_process_resident_memory_bytes", "Resident memory of each process of the host (0: the supervisor).", "gauge", table.filter((p) => p.rss !== null).map((p) => [of(p), p.rss!]));
    metric("host_process_cpu_seconds_total", "CPU time of each process of the host since it started.", "counter", table.filter((p) => p.cpuSeconds !== null).map((p) => [of(p), p.cpuSeconds!]));
    metric("host_process_restarts_total", "How often the supervisor started each process again.", "counter", rows.map((p) => [of(p), p.restarts]));
  }
  // Chat and calls (modules/admin/comms-stats.ts): what runs now and today's counts.
  if (shared)
    try {
      for (const f of await (await import("./comms-stats")).commsPrometheus()) metric(f.name, f.help, "gauge", f.values);
    } catch {}
  // Worker threads of this process (modules/platform/worker-pool.ts, FLOWPLAN_WORKERS).
  const workers = workerPoolState();
  processGauge("worker_threads", "Worker threads running now (exports, reading imports).", workers.threads);
  processGauge("worker_threads_max", "Worker threads this process may start (FLOWPLAN_WORKERS).", workers.size);
  processGauge("worker_jobs_running", "Jobs running in worker threads now.", workers.busy);
  processGauge("worker_jobs_queued", "Jobs waiting for a worker thread.", workers.queued);
  metric("worker_jobs_total", "Jobs worker threads have finished.", "counter", [[{}, workers.completed]], true);
  // Event loop, SQLite time and process (FLOWPLAN_METRICS_LOOP=1, modules/platform/runtime-metrics.ts).
  lines.push(...runtimeMetricLines(walBytes(), own));
  return lines.join("\n") + "\n";
}
function walBytes() {
  try {
    return statSync(resolve(/* turbopackIgnore: true */ process.env.FLOWPLAN_DATA_DIR || "./data", "flowplan.sqlite-wal")).size;
  } catch {
    return 0;
  }
}
// The metrics endpoint is off unless FLOWPLAN_METRICS_TOKEN is set
// (modules/instance/metrics-token.ts); re-exported for its callers.
export { metricsAuthorized } from "@/modules/instance/metrics-token";
