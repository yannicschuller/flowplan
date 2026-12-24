// Server metrics for the monitoring (Administration → Überwachung → Server
// and the live strip): CPU and memory of the Flowplan process against the
// limits of its container, the disk, and what uses the most of it.
//
// Always on, with or without the usage statistics (modules/platform/metrics.ts): these
// are numbers of the process, nothing about people – except `active` (the
// people of the last five minutes), which is only there while the usage
// statistics are on.
//
// Overhead, by design tiny:
// - Once a minute (the metrics worker, modules/admin/metrics-worker.ts) one sample:
//   process.cpuUsage(), process.memoryUsage(), the event-loop utilisation
//   (counters Node keeps anyway), statfs of the data directory and the
//   sizes of the live hub's maps – a few microseconds – and one row
//   written. The cgroup files are read every ten minutes, database and
//   upload sizes (a SUM over the files table) every fifteen.
// - CPU per area: every tracked span (an HTTP request, a live-sync command,
//   an AI call, a search-index batch, a workflow step, a background job)
//   reads process.cpuUsage() when it starts and ends (one getrusage call,
//   about a microsecond) and charges the CPU time since the previous
//   reading to the areas running at that moment, split by how many spans
//   of each run. Exact for work that does not overlap, an estimate under
//   load (an AI call waiting for its provider gets a share of what ran
//   meanwhile). CPU while nothing tracked runs (runtime internals, timers,
//   garbage collection) is "other". Event streams are not spans: they wait
//   most of their life.
// - Memory: a row is about 300 bytes; 7 days of minutes ≈ 10 000 rows per
//   instance (≈ 3 MB). In memory: one counter per area.
// - Several processes on one host (FLOWPLAN_PROCESSES): each writes its own
//   row (instance "…-p2", modules/platform/cluster/config.ts) with its own RSS and heaps,
//   and the key of its host (`host`, the same for all of them). The
//   container's memory (cgroup memory.current – the whole container, not
//   the process) is the same figure in each row of a host: the sums take it
//   once per host (perMinute), and the processes' RSS apart.
import { z } from "zod";
import { readMetricFile, type ReadMetricFile } from "./linux-metrics-files";
import { availableParallelism, hostname, totalmem } from "node:os";
import { performance, type EventLoopUtilization } from "node:perf_hooks";
import { asc, desc, eq, gte, lt, sql } from "drizzle-orm";
import { sqliteCacheBytes } from "./db";
import { orm } from "./orm";
import { metricsServerTable } from "./db-schema/metrics-server";
import { activeRecently, diskUsage } from "@/modules/platform/metrics";
import { liveHubCounts, workspaceLiveCount } from "./live-counts";
import { instanceId } from "./cluster/config";
import { hostMemory } from "./restarts/tracker";
import { hasPeers, multiProcess, processIndex, processTable, type ProcessRow } from "./cluster/processes";

const MINUTE = 60_000,
  HOUR = 3_600_000,
  DAY = 86_400_000;
export const SERVER_KEEP_MS = 7 * DAY;
// A rough figure per open live connection (socket and stream buffers, the
// listener and its keepalive timer) for "what uses the memory" – not
// measured per connection.
export const CONNECTION_BYTES_ESTIMATE = 48 * 1024;

export const CPU_AREAS = ["api", "pages", "live", "ai", "workflows", "search", "jobs"] as const;
export type CpuArea = (typeof CPU_AREAS)[number];
type Charged = Record<CpuArea | "other", number>;
const chargedAreas = [...CPU_AREAS, "other"] as const;
const zeroCharged = () => ({ api: 0, pages: 0, live: 0, ai: 0, workflows: 0, search: 0, jobs: 0, other: 0 }) satisfies Charged;

type Limits = { cpu: number; cpuLimited: boolean; memory: number; memoryLimited: boolean; at: number };
type State = {
  mark: NodeJS.CpuUsage;
  active: Record<CpuArea, number>;
  charged: Charged;
  // Open event streams (modules/admin/request-metrics.ts).
  streams: number;
  last?: { at: number; cpu: NodeJS.CpuUsage; elu: EventLoopUtilization };
  limits?: Limits;
  sizes?: { at: number; database: number | null; uploads: number | null };
  // The worker threads' heaps, refreshed before each sample (async).
  workerHeap?: { used: number; total: number; threads: number };
};
const holder: typeof globalThis & { flowplanServerMetrics?: State } = globalThis;
function state(): State {
  return (holder.flowplanServerMetrics ??= {
    mark: process.cpuUsage(),
    active: { api: 0, pages: 0, live: 0, ai: 0, workflows: 0, search: 0, jobs: 0 },
    charged: zeroCharged(),
    streams: 0,
  });
}

/* ---------- CPU per area ---------- */

// Charges the CPU time since the last reading to what ran meanwhile.
function checkpoint(s: State) {
  const now = process.cpuUsage();
  const delta = now.user - s.mark.user + (now.system - s.mark.system);
  s.mark = now;
  if (!(delta > 0)) return;
  let total = 0;
  for (const area of CPU_AREAS) total += s.active[area];
  if (!total) {
    s.charged.other += delta;
    return;
  }
  for (const area of CPU_AREAS) if (s.active[area]) s.charged[area] += (delta * s.active[area]) / total;
}
// A span of work of an area starts; the returned function ends it (once).
export function enterArea(area: CpuArea): () => void {
  const s = state();
  checkpoint(s);
  s.active[area]++;
  let open = true;
  return () => {
    if (!open) return;
    open = false;
    checkpoint(s);
    s.active[area] = Math.max(0, s.active[area] - 1);
  };
}
// Work of a request that belongs to another area (a live-sync command, an
// AI answer): one running span moves from `from` to `to` until the returned
// function is called. Without a span of `from` it is a span of its own.
export function shiftArea(from: CpuArea, to: CpuArea): () => void {
  const s = state();
  if (!s.active[from]) return enterArea(to);
  checkpoint(s);
  s.active[from]--;
  s.active[to]++;
  let open = true;
  return () => {
    if (!open) return;
    open = false;
    checkpoint(s);
    s.active[to] = Math.max(0, s.active[to] - 1);
    s.active[from]++;
  };
}
export async function inArea<T>(area: CpuArea, work: () => Promise<T> | T): Promise<T> {
  const done = enterArea(area);
  try {
    return await work();
  } finally {
    done();
  }
}
// The CPU per area (µs) since the last call, and starts anew.
export function takeCharged(): Charged {
  const s = state();
  checkpoint(s);
  const out = s.charged;
  s.charged = zeroCharged();
  return out;
}
export function noteStream(delta: 1 | -1) {
  const s = state();
  s.streams = Math.max(0, s.streams + delta);
}

/* ---------- Limits ---------- */

// Limits of the container from cgroup v2 (memory.max, cpu.max) or v1
// (memory.limit_in_bytes, cpu.cfs_quota_us/cfs_period_us); null where none
// is set. `cores` falls back to the cores of the host.
export function cgroupLimits(read: ReadMetricFile = readMetricFile) {
  let memory: number | null = null,
    cpu: number | null = null,
    memoryUsed: number | null = null;
  const v2mem = read("/sys/fs/cgroup/memory.max");
  if (v2mem !== null) {
    if (/^\d+$/.test(v2mem)) memory = Number(v2mem);
    const used = read("/sys/fs/cgroup/memory.current");
    if (used && /^\d+$/.test(used)) memoryUsed = Number(used);
  } else {
    const v1 = read("/sys/fs/cgroup/memory/memory.limit_in_bytes");
    // "No limit" is a huge number (2^63 rounded down to the page size).
    if (v1 && /^\d+$/.test(v1) && Number(v1) < 2 ** 60) memory = Number(v1);
    const used = read("/sys/fs/cgroup/memory/memory.usage_in_bytes");
    if (used && /^\d+$/.test(used)) memoryUsed = Number(used);
  }
  const v2cpu = read("/sys/fs/cgroup/cpu.max");
  if (v2cpu !== null) {
    const [quota, period] = v2cpu.split(/\s+/);
    if (/^\d+$/.test(quota) && Number(period) > 0) cpu = Number(quota) / Number(period);
  } else {
    const quota = Number(read("/sys/fs/cgroup/cpu/cpu.cfs_quota_us") ?? -1),
      period = Number(read("/sys/fs/cgroup/cpu/cpu.cfs_period_us") ?? 0);
    if (quota > 0 && period > 0) cpu = quota / period;
  }
  return { memory: memory && memory > 0 ? memory : null, cpu: cpu && cpu > 0 ? cpu : null, memoryUsed };
}
// The container's memory now (cgroup v2 memory.current and memory.stat, or
// v1 usage_in_bytes and memory.stat with a limit set): all of its processes
// together, split into anonymous memory (heaps, buffers, stacks) and the
// file cache (pages of files read or written, given back under pressure).
// Without a cgroup of its own (no container) nulls: v2's memory.current
// only exists in a cgroup namespace, and v1's root is the whole machine.
export function cgroupMemory(read: ReadMetricFile = readMetricFile) {
  const num = (v: string | null | undefined) => (v && /^\d+$/.test(v) ? Number(v) : null);
  const stat = (text: string | null, keys: string[]) => {
    for (const key of keys) {
      const m = text ? new RegExp(`^${key} (\\d+)$`, "m").exec(text) : null;
      if (m) return Number(m[1]);
    }
    return null;
  };
  const v2 = num(read("/sys/fs/cgroup/memory.current"));
  if (v2 !== null) {
    const text = read("/sys/fs/cgroup/memory.stat");
    return { used: v2, anon: stat(text, ["anon"]), file: stat(text, ["file"]) };
  }
  const limit = num(read("/sys/fs/cgroup/memory/memory.limit_in_bytes"));
  if (limit === null || limit >= 2 ** 60) return { used: null, anon: null, file: null };
  const used = num(read("/sys/fs/cgroup/memory/memory.usage_in_bytes"));
  const text = used === null ? null : read("/sys/fs/cgroup/memory/memory.stat");
  return { used, anon: stat(text, ["total_rss", "rss"]), file: stat(text, ["total_cache", "cache"]) };
}
function limits(s: State, now: number): Limits {
  if (s.limits && now - s.limits.at < 10 * MINUTE) return s.limits;
  const c = cgroupLimits();
  const cores = availableParallelism();
  const host = totalmem();
  s.limits = {
    cpu: c.cpu ? Math.min(c.cpu, cores) : cores,
    cpuLimited: !!c.cpu && c.cpu < cores,
    memory: c.memory ? Math.min(c.memory, host) : host,
    memoryLimited: !!c.memory && c.memory < host,
    at: now,
  };
  return s.limits;
}

/* ---------- Sampling ---------- */

export type ServerSample = {
  at: number;
  // The host (container) this process runs on, its number (0 alone) and pid.
  host: string;
  processIndex: number;
  pid: number;
  uptimeS: number;
  wallMs: number;
  cpuUs: number;
  cpuLimit: number;
  cpuLimited: boolean;
  rss: number;
  memLimit: number;
  memLimited: boolean;
  // The whole container (all processes), with anonymous memory and file cache.
  cgroupMem: number | null;
  cgroupAnon: number | null;
  cgroupFile: number | null;
  // What the whole host has left (/proc/meminfo MemAvailable).
  hostAvailable: number | null;
  heapUsed: number;
  heapTotal: number;
  external: number;
  arrayBuffers: number;
  // The worker threads' V8 heaps (null: not measured yet).
  workerHeapUsed: number | null;
  workerHeapTotal: number | null;
  documents: number;
  connections: number;
  streams: number;
  elu: number;
  diskTotal: number | null;
  diskFree: number | null;
  databaseBytes: number | null;
  uploadBytes: number | null;
  active: number | null;
  areas: Charged;
};

// The numbers of now: the CPU since the previous sample (or since the
// process started), memory, the live hub, the disk.
export function sampleNow(now = Date.now(), take = true): ServerSample {
  const s = state();
  const cpu = process.cpuUsage();
  const elu = performance.eventLoopUtilization();
  const prev = s.last ?? { at: now - Math.max(1, Math.round(process.uptime() * 1000)), cpu: { user: 0, system: 0 }, elu: { idle: 0, active: 0, utilization: 0 } };
  const mem = process.memoryUsage();
  const lim = limits(s, now);
  const hub = liveHubCounts();
  const disk = diskUsage();
  const usage = performance.eventLoopUtilization(elu, prev.elu);
  const container = cgroupMemory();
  const sample: ServerSample = {
    at: now,
    host: hostKey(),
    processIndex: processIndex(),
    pid: process.pid,
    uptimeS: Math.round(process.uptime()),
    wallMs: Math.max(1, now - prev.at),
    cpuUs: Math.max(0, cpu.user - prev.cpu.user + (cpu.system - prev.cpu.system)),
    cpuLimit: lim.cpu,
    cpuLimited: lim.cpuLimited,
    rss: mem.rss,
    memLimit: lim.memory,
    memLimited: lim.memoryLimited,
    cgroupMem: container.used,
    cgroupAnon: container.anon,
    cgroupFile: container.file,
    hostAvailable: hostMemory().available,
    heapUsed: mem.heapUsed,
    heapTotal: mem.heapTotal,
    external: mem.external,
    arrayBuffers: mem.arrayBuffers,
    workerHeapUsed: s.workerHeap?.used ?? null,
    workerHeapTotal: s.workerHeap?.total ?? null,
    documents: hub.documents,
    // Editors, guests and the workspace signal streams (modules/workspaces/workspace-live.ts).
    connections: hub.connections + workspaceLiveCount(),
    streams: s.streams,
    elu: Number.isFinite(usage.utilization) ? usage.utilization : 0,
    diskTotal: disk?.total ?? null,
    diskFree: disk?.free ?? null,
    databaseBytes: s.sizes?.database ?? null,
    uploadBytes: s.sizes?.uploads ?? null,
    active: activeRecently(now),
    areas: take ? takeCharged() : { ...s.charged },
  };
  if (take) s.last = { at: now, cpu, elu };
  return sample;
}

// Database and upload sizes, at most every 15 minutes (`measure`:
// modules/admin/instance-ops.ts instanceMetrics).
export async function refreshSizes(measure: () => Promise<{ databaseBytes: number; uploadBytes: number }>, now = Date.now()) {
  const s = state();
  if (s.sizes && now - s.sizes.at < 15 * MINUTE) return;
  try {
    const m = await measure();
    s.sizes = { at: now, database: m.databaseBytes, uploads: m.uploadBytes };
  } catch {
    s.sizes = { at: now, database: null, uploads: null };
  }
}

const instanceKey = () => (hasPeers() ? instanceId() : "");
// The host a row belongs to: '' for a single process, the instance in
// cluster mode, and for several processes of one host (FLOWPLAN_PROCESSES)
// the same key for all of them – the host's name (or FLOWPLAN_INSTANCE_ID)
// and the supervisor's pid, their parent. Each row of a host carries the
// container's limits and memory; the sums take them once per host.
// (Rows written before 0.12.3 have no host: there only process 1's row had
// the container's figures, the others 0 – the same sums.)
export function hostKey(): string {
  if (!multiProcess()) return instanceKey();
  const base = (process.env.FLOWPLAN_INSTANCE_ID?.trim() || hostname()).slice(0, 40);
  return `${base}:${process.ppid}`.replace(/[^A-Za-z0-9_.:-]/g, "_");
}
const MINUTE_FLOOR = (ms: number) => Math.floor(ms / MINUTE) * MINUTE;

// The worker threads' heaps for the next sample (a few hundred µs per
// thread, asked once a minute; modules/platform/worker-pool.ts).
async function refreshWorkerHeaps() {
  try {
    const { workerHeaps } = await import("./worker-pool");
    state().workerHeap = await workerHeaps();
  } catch {
    state().workerHeap = undefined;
  }
}

// Takes and writes one sample (the metrics worker, once a minute), and
// removes rows older than a week once an hour.
export async function recordServerSample(now = Date.now()) {
  await refreshWorkerHeaps();
  const x = sampleNow(now);
  const m = metricsServerTable;
  await orm
    .insert(m)
    .values({
      at: MINUTE_FLOOR(now),
      instance: instanceKey(),
      wall_ms: Math.round(x.wallMs),
      cpu_us: Math.round(x.cpuUs),
      cpu_limit: Math.round(x.cpuLimit * 1000),
      cpu_limited: x.cpuLimited ? 1 : 0,
      rss: x.rss,
      mem_limit: x.memLimit,
      mem_limited: x.memLimited ? 1 : 0,
      cgroup_mem: x.cgroupMem,
      heap_used: x.heapUsed,
      heap_total: x.heapTotal,
      external_mem: x.external,
      array_buffers: x.arrayBuffers,
      documents: x.documents,
      connections: x.connections,
      streams: x.streams,
      elu: Math.round(x.elu * 1000),
      disk_total: x.diskTotal,
      disk_free: x.diskFree,
      database_bytes: x.databaseBytes,
      upload_bytes: x.uploadBytes,
      active: x.active,
      areas: JSON.stringify(Object.fromEntries(Object.entries(x.areas).map(([k, v]) => [k, Math.round(v)]))),
      host: x.host,
      process_index: x.processIndex,
      pid: x.pid,
      uptime_s: x.uptimeS,
      worker_heap_used: x.workerHeapUsed,
      worker_heap_total: x.workerHeapTotal,
      cgroup_anon: x.cgroupAnon,
      cgroup_file: x.cgroupFile,
      host_available: x.hostAvailable,
    })
    .onConflictDoUpdate({
      target: [m.at, m.instance],
      set: Object.fromEntries(
        ["wall_ms", "cpu_us", "rss", "heap_used", "heap_total", "areas", "cgroup_mem", "cgroup_anon", "cgroup_file", "host_available", "uptime_s", "worker_heap_used", "worker_heap_total"].map((c) => [c, sql.raw(`excluded.${c}`)]),
      ),
    });
  if (now % HOUR < MINUTE) await orm.delete(m).where(lt(m.at, now - SERVER_KEEP_MS));
}

/* ---------- Reading ---------- */

export type Row = {
  at: number;
  instance: string;
  host: string;
  process_index: number;
  wall_ms: number;
  cpu_us: number;
  cpu_limit: number;
  rss: number;
  mem_limit: number;
  cgroup_mem: number | null;
  cgroup_file: number | null;
  heap_used: number;
  documents: number;
  connections: number;
  disk_total: number | null;
  disk_free: number | null;
  active: number | null;
  areas: string;
};
// The columns of Row.
const ROW_COLUMNS = {
  at: metricsServerTable.at,
  instance: metricsServerTable.instance,
  host: metricsServerTable.host,
  process_index: metricsServerTable.process_index,
  wall_ms: metricsServerTable.wall_ms,
  cpu_us: metricsServerTable.cpu_us,
  cpu_limit: metricsServerTable.cpu_limit,
  rss: metricsServerTable.rss,
  mem_limit: metricsServerTable.mem_limit,
  cgroup_mem: metricsServerTable.cgroup_mem,
  cgroup_file: metricsServerTable.cgroup_file,
  heap_used: metricsServerTable.heap_used,
  documents: metricsServerTable.documents,
  connections: metricsServerTable.connections,
  disk_total: metricsServerTable.disk_total,
  disk_free: metricsServerTable.disk_free,
  active: metricsServerTable.active,
  areas: metricsServerTable.areas,
};
export type ServerRange = "1h" | "24h" | "7d";
export type ServerPoint = {
  at: number;
  // Share of the limit (0..1), null: no sample in the bucket.
  cpu: number | null;
  memory: number | null;
  disk: number | null;
  // Cores used and bytes, for the tooltip. `rss` is the memory the share is
  // of: the container's (cgroup, all its processes) where known, else the
  // processes' RSS added up – once per host.
  cores: number | null;
  rss: number | null;
  active: number | null;
  connections: number | null;
  // The processes' RSS added up, the containers' file cache (part of `rss`,
  // null: not known), how many processes and hosts wrote, and whether `rss`
  // is the container's figure.
  processRss: number | null;
  fileCache: number | null;
  processes: number | null;
  hosts: number | null;
  container: boolean | null;
};
const parseAreas = (text: string): Partial<Charged> => {
  try {
    const v: Partial<Charged> = JSON.parse(text || "{}");
    return z.util.isObject(v) || Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
};

export type Minute = {
  cpuUs: number;
  wallMs: number;
  limit: number;
  // Memory against the limit: per host the container's (cgroup) or its
  // processes' RSS, added up over the hosts.
  rss: number;
  processRss: number;
  fileCache: number | null;
  container: boolean;
  memLimit: number;
  diskTotal: number | null;
  diskFree: number | null;
  active: number | null;
  connections: number;
  documents: number;
  heap: number;
  processes: number;
  hosts: number;
};
type HostMinute = { rss: number; container: number | null; file: number | null; memLimit: number; cpuLimit: number };
// The key a row's host is counted under: its `host` ('' for a single
// process) – or, rows from before 0.12.3 (no process number), its instance:
// there only process 1's row had the container's figures and the others 0.
export const hostOf = (r: Pick<Row, "host" | "instance" | "process_index">) => (r.host || Number(r.process_index) > 0 ? r.host : r.instance);

// One value per minute across instances: CPU added up (against the added
// limits); memory once per host – the container's (the same figure in each
// row of its processes) or else the processes' RSS – added up over the
// hosts, against the hosts' limits; the disk of the first, people as counted.
export function perMinute(rows: Row[]): Map<number, Minute> {
  const by = new Map<number, Minute>();
  const hosts = new Map<number, Map<string, HostMinute>>();
  for (const r of rows) {
    const m = by.get(r.at) || { cpuUs: 0, wallMs: 0, limit: 0, rss: 0, processRss: 0, fileCache: null, container: false, memLimit: 0, diskTotal: null, diskFree: null, active: null, connections: 0, documents: 0, heap: 0, processes: 0, hosts: 0 };
    // CPU as cores: the share of a minute each instance used, added up.
    m.cpuUs += r.wall_ms > 0 ? (r.cpu_us / r.wall_ms) * MINUTE : 0;
    m.wallMs = MINUTE;
    m.diskTotal ??= r.disk_total;
    m.diskFree ??= r.disk_free;
    if (r.active !== null) m.active = Math.max(m.active ?? 0, r.active);
    m.connections += r.connections;
    m.documents += r.documents;
    m.heap += r.heap_used;
    m.processes++;
    by.set(r.at, m);
    let minute = hosts.get(r.at);
    if (!minute) hosts.set(r.at, (minute = new Map()));
    const key = hostOf(r);
    const h = minute.get(key) || { rss: 0, container: null, file: null, memLimit: 0, cpuLimit: 0 };
    h.rss += r.rss;
    if (r.cgroup_mem !== null) h.container = Math.max(h.container ?? 0, r.cgroup_mem);
    if (r.cgroup_file !== null && r.cgroup_file !== undefined) h.file = Math.max(h.file ?? 0, r.cgroup_file);
    h.memLimit = Math.max(h.memLimit, r.mem_limit);
    h.cpuLimit = Math.max(h.cpuLimit, r.cpu_limit / 1000);
    minute.set(key, h);
  }
  for (const [at, minute] of hosts) {
    const m = by.get(at)!;
    for (const h of minute.values()) {
      m.processRss += h.rss;
      m.limit += h.cpuLimit;
      m.memLimit += h.memLimit;
      // 0: an older row of another process of a host whose process 1
      // counted the container – nothing more to add.
      if (h.container === 0) continue;
      m.hosts++;
      if (h.container !== null) {
        m.rss += h.container;
        m.container = true;
        if (h.file !== null) m.fileCache = (m.fileCache ?? 0) + h.file;
      } else m.rss += h.rss;
    }
  }
  return by;
}

export async function serverSeries(range: ServerRange = "24h", now = Date.now()) {
  const bucketMs = range === "1h" ? MINUTE : range === "24h" ? 5 * MINUTE : HOUR;
  const count = range === "1h" ? 60 : range === "24h" ? 288 : 168;
  const end = Math.floor(now / bucketMs) * bucketMs;
  const start = end - (count - 1) * bucketMs;
  const rows: Row[] = await orm.select(ROW_COLUMNS).from(metricsServerTable).where(gte(metricsServerTable.at, start));
  const minutes = perMinute(rows);
  type Bucket = { cpu: number; memory: number; cores: number; rss: number; processRss: number; fileCache: number; nFile: number; connections: number; disk: number | null; active: number | null; processes: number; hosts: number; container: boolean; n: number; nActive: number };
  const buckets = new Map<number, Bucket>();
  for (const [at, m] of minutes) {
    const key = Math.floor(at / bucketMs) * bucketMs;
    const b = buckets.get(key) || { cpu: 0, memory: 0, cores: 0, rss: 0, processRss: 0, fileCache: 0, nFile: 0, connections: 0, disk: null, active: null, processes: 0, hosts: 0, container: false, n: 0, nActive: 0 };
    const cores = m.cpuUs / 1000 / MINUTE;
    b.cores += cores;
    b.cpu += m.limit ? cores / m.limit : 0;
    b.rss += m.rss;
    b.processRss += m.processRss;
    if (m.fileCache !== null) {
      b.fileCache += m.fileCache;
      b.nFile++;
    }
    b.memory += m.memLimit ? m.rss / m.memLimit : 0;
    b.connections += m.connections;
    b.processes = Math.max(b.processes, m.processes);
    b.hosts = Math.max(b.hosts, m.hosts);
    b.container ||= m.container;
    if (m.diskTotal) b.disk = 1 - (m.diskFree ?? 0) / m.diskTotal;
    if (m.active !== null) {
      b.active = (b.active ?? 0) + m.active;
      b.nActive++;
    }
    b.n++;
    buckets.set(key, b);
  }
  const points: ServerPoint[] = [];
  for (let at = start; at <= end; at += bucketMs) {
    const b = buckets.get(at);
    points.push(
      b
        ? {
            at,
            cpu: b.cpu / b.n,
            memory: b.memory / b.n,
            disk: b.disk,
            cores: b.cores / b.n,
            rss: Math.round(b.rss / b.n),
            active: b.nActive ? Math.round((b.active! / b.nActive) * 10) / 10 : null,
            connections: Math.round(b.connections / b.n),
            processRss: Math.round(b.processRss / b.n),
            fileCache: b.nFile ? Math.round(b.fileCache / b.nFile) : null,
            processes: b.processes,
            hosts: b.hosts,
            container: b.container,
          }
        : { at, cpu: null, memory: null, disk: null, cores: null, rss: null, active: null, connections: null, processRss: null, fileCache: null, processes: null, hosts: null, container: null },
    );
  }
  return { range, bucketMs, points };
}
export type ServerSeries = Awaited<ReturnType<typeof serverSeries>>;

// CPU per area over the range (µs), from the rows and what was charged
// since the last one.
export async function cpuByArea(since: number): Promise<Charged> {
  const out = zeroCharged();
  for (const r of await orm.select({ areas: metricsServerTable.areas }).from(metricsServerTable).where(gte(metricsServerTable.at, since))) {
    const a = parseAreas(r.areas);
    for (const k of chargedAreas) out[k] += Number(a[k]) || 0;
  }
  const s = state();
  checkpoint(s);
  for (const k of chargedAreas) out[k] += s.charged[k];
  return out;
}

/* ---------- Now: this process, the processes of its host, the hosts ---------- */

// A process's memory in the detail view. `native`: what its RSS holds
// beyond the V8 heaps (its own and its worker threads') and the buffers
// V8 knows of – Node.js and native libraries, the code, thread stacks,
// memory freed but kept by the allocator. A rough figure: the parts are
// read at slightly different moments.
export type ProcessMemory = {
  instance: string;
  host: string;
  index: number;
  role: "primary" | "worker" | "supervisor";
  pid: number | null;
  running: boolean;
  // The process that answered this request.
  self: boolean;
  // When its figures were taken (its last row; now for this process).
  at: number | null;
  rss: number | null;
  heapUsed: number | null;
  heapTotal: number | null;
  external: number | null;
  arrayBuffers: number | null;
  workerHeapUsed: number | null;
  workerHeapTotal: number | null;
  native: number | null;
  uptime: number | null;
  connections: number | null;
  documents: number | null;
  cores: number | null;
  restarts: number;
  lastExit: string | null;
};
// A host's memory: its container (cgroup) where known – counted once, all
// its processes together – and its processes' RSS added up.
export type HostMemory = {
  host: string;
  self: boolean;
  processes: number;
  processRss: number;
  container: number | null;
  containerAnon: number | null;
  containerFile: number | null;
  limit: number;
  limited: boolean;
};
export const nativeBytes = (p: { rss: number; heapTotal: number; external: number; workerHeapTotal: number | null }) => Math.max(0, p.rss - p.heapTotal - p.external - (p.workerHeapTotal ?? 0));

export type NowRow = Row & {
  heap_total: number;
  external_mem: number;
  array_buffers: number;
  worker_heap_used: number | null;
  worker_heap_total: number | null;
  pid: number | null;
  uptime_s: number | null;
  cgroup_anon: number | null;
  mem_limited: number;
};
// Rows of the last three minutes count as running now (one a minute).
const NOW_WINDOW = 3 * MINUTE;
const roleOf = (index: number): ProcessMemory["role"] => (index > 1 ? "worker" : "primary");
function fromRow(r: NowRow): ProcessMemory {
  return {
    instance: r.instance,
    host: hostOf(r),
    index: Number(r.process_index) || 0,
    role: roleOf(Number(r.process_index) || 0),
    pid: r.pid ?? null,
    running: true,
    self: false,
    at: r.at,
    rss: r.rss,
    heapUsed: r.heap_used,
    heapTotal: r.heap_total,
    external: r.external_mem,
    arrayBuffers: r.array_buffers,
    workerHeapUsed: r.worker_heap_used ?? null,
    workerHeapTotal: r.worker_heap_total ?? null,
    native: nativeBytes({ rss: r.rss, heapTotal: r.heap_total, external: r.external_mem, workerHeapTotal: r.worker_heap_total ?? null }),
    uptime: r.uptime_s ?? null,
    connections: r.connections,
    documents: r.documents,
    cores: r.wall_ms ? r.cpu_us / 1000 / r.wall_ms : null,
    restarts: 0,
    lastExit: null,
  };
}

// The processes of this host: the latest row of each (its own row for the
// others, live figures for this one) and, with several processes, the
// supervisor's table (pid, running, restarts – and the supervisor itself).
export function hostProcesses(rows: NowRow[], self: ProcessMemory, table: ProcessRow[] | null, now: number): ProcessMemory[] {
  const latest = new Map<string, NowRow>();
  for (const r of rows) if (r.host === self.host && now - r.at < NOW_WINDOW && (latest.get(r.instance)?.at ?? -1) < r.at) latest.set(r.instance, r);
  const list = [...latest.values()].filter((r) => r.instance !== self.instance).map(fromRow);
  // One per process number: a process started again writes under a new
  // instance – the newer row counts.
  const byIndex = new Map<number, ProcessMemory>();
  for (const p of list.sort((a, b) => (a.at ?? 0) - (b.at ?? 0))) byIndex.set(p.index > 0 ? p.index : -byIndex.size - 1, p);
  if (self.index > 0) byIndex.set(self.index, self);
  else byIndex.set(0, self);
  for (const t of table ?? []) {
    if (t.role === "supervisor") {
      byIndex.set(-1000, {
        ...emptyProcess(self.host, t.index, "supervisor"),
        pid: t.pid,
        rss: t.rss,
        uptime: t.startedAt ? Math.round((now - t.startedAt) / 1000) : null,
        cores: t.cpuSeconds !== null && t.startedAt ? t.cpuSeconds / Math.max(1, (now - t.startedAt) / 1000) : null,
      });
      continue;
    }
    const p = byIndex.get(t.index) ?? emptyProcess(self.host, t.index, t.role);
    byIndex.set(t.index, {
      ...p,
      role: t.role,
      pid: t.pid ?? p.pid,
      running: t.running,
      rss: p.rss ?? t.rss,
      uptime: p.self ? p.uptime : t.startedAt && t.running ? Math.round((now - t.startedAt) / 1000) : p.uptime,
      cores: p.cores ?? (t.cpuSeconds !== null && t.startedAt ? t.cpuSeconds / Math.max(1, (now - t.startedAt) / 1000) : null),
      restarts: t.restarts,
      lastExit: t.lastExit,
    });
  }
  const order = (p: ProcessMemory) => (p.role === "supervisor" ? -1 : p.index);
  return [...byIndex.values()].sort((a, b) => order(a) - order(b) || a.instance.localeCompare(b.instance));
}
function emptyProcess(host: string, index: number, role: ProcessMemory["role"]): ProcessMemory {
  return {
    instance: "",
    host,
    index,
    role,
    pid: null,
    running: false,
    self: false,
    at: null,
    rss: null,
    heapUsed: null,
    heapTotal: null,
    external: null,
    arrayBuffers: null,
    workerHeapUsed: null,
    workerHeapTotal: null,
    native: null,
    uptime: null,
    connections: null,
    documents: null,
    cores: null,
    restarts: 0,
    lastExit: null,
  };
}

// The hosts' memory now: this host from its processes and this process's
// cgroup reading, the others from their latest rows (container once, RSS
// added up).
export function hostTotals(rows: NowRow[], mine: { host: string; processes: ProcessMemory[]; container: number | null; anon: number | null; file: number | null; limit: number; limited: boolean }, now: number): HostMemory[] {
  const latest = new Map<string, NowRow>();
  for (const r of rows) if (now - r.at < NOW_WINDOW && (latest.get(r.instance)?.at ?? -1) < r.at) latest.set(r.instance, r);
  const out = new Map<string, HostMemory>();
  out.set(mine.host, {
    host: mine.host,
    self: true,
    processes: mine.processes.filter((p) => p.role !== "supervisor" && p.running).length,
    processRss: mine.processes.reduce((a, p) => a + (p.rss ?? 0), 0),
    container: mine.container,
    containerAnon: mine.anon,
    containerFile: mine.file,
    limit: mine.limit,
    limited: mine.limited,
  });
  for (const r of latest.values()) {
    const key = hostOf(r);
    // Processes of this host, and older rows (before 0.12.3) of the other
    // processes of a host – without the host's figures, counted with process 1.
    if (r.host === mine.host || key === mine.host || (!r.host && !r.mem_limit)) continue;
    const h = out.get(key) || { host: key, self: false, processes: 0, processRss: 0, container: null, containerAnon: null, containerFile: null, limit: 0, limited: false };
    h.processes++;
    h.processRss += r.rss;
    if (r.cgroup_mem !== null && r.cgroup_mem > 0 && r.cgroup_mem >= (h.container ?? 0)) {
      h.container = r.cgroup_mem;
      h.containerAnon = r.cgroup_anon ?? null;
      h.containerFile = r.cgroup_file ?? null;
    }
    h.limit = Math.max(h.limit, r.mem_limit);
    h.limited ||= !!r.mem_limited;
    out.set(key, h);
  }
  return [...out.values()];
}

// What the detail view shows: this process's memory by part, limits, live
// hub, SQLite's cache; every process of this host with its memory, the
// hosts' totals (the container once each) and the other instances' latest
// rows.
export async function serverNow(now = Date.now()) {
  const x = sampleNow(now, false);
  const cache = await sqliteCacheBytes();
  // Live connections are event streams too: the larger count, not the sum.
  const live = Math.max(x.connections, x.streams);
  const m = metricsServerTable;
  const rows: NowRow[] = await orm
    .select({
      ...ROW_COLUMNS,
      heap_total: m.heap_total,
      external_mem: m.external_mem,
      array_buffers: m.array_buffers,
      worker_heap_used: m.worker_heap_used,
      worker_heap_total: m.worker_heap_total,
      pid: m.pid,
      uptime_s: m.uptime_s,
      cgroup_anon: m.cgroup_anon,
      mem_limited: m.mem_limited,
    })
    .from(m)
    .where(gte(m.at, now - 5 * MINUTE))
    .orderBy(asc(m.at));
  const latestOf = new Map<string, NowRow>();
  for (const r of rows) latestOf.set(r.instance, r);
  const instances = hasPeers() ? [...latestOf.values()] : [];
  const [latest] = await orm.select({ cpu_us: m.cpu_us, wall_ms: m.wall_ms }).from(m).where(eq(m.instance, instanceKey())).orderBy(desc(m.at)).limit(1);
  const native = nativeBytes(x);
  const self: ProcessMemory = {
    instance: instanceKey(),
    host: x.host,
    index: x.processIndex,
    role: roleOf(x.processIndex),
    pid: x.pid,
    running: true,
    self: true,
    at: now,
    rss: x.rss,
    heapUsed: x.heapUsed,
    heapTotal: x.heapTotal,
    external: x.external,
    arrayBuffers: x.arrayBuffers,
    workerHeapUsed: x.workerHeapUsed,
    workerHeapTotal: x.workerHeapTotal,
    native,
    uptime: x.uptimeS,
    connections: live,
    documents: x.documents,
    cores: latest ? latest.cpu_us / 1000 / Math.max(1, latest.wall_ms) : null,
    restarts: 0,
    lastExit: null,
  };
  const processes = hostProcesses(rows, self, await processTable(), now);
  const hosts = hostTotals(rows, { host: x.host, processes, container: x.cgroupMem, anon: x.cgroupAnon, file: x.cgroupFile, limit: x.memLimit, limited: x.memLimited }, now);
  return {
    at: now,
    cpu: {
      // Cores used in the last sampled minute (else since the start).
      cores: latest ? latest.cpu_us / 1000 / Math.max(1, latest.wall_ms) : x.cpuUs / 1000 / x.wallMs,
      limit: x.cpuLimit,
      limited: x.cpuLimited,
      loop: x.elu,
    },
    // This process (the one that answered).
    memory: {
      rss: x.rss,
      limit: x.memLimit,
      limited: x.memLimited,
      // The whole container – all its processes – with its file cache.
      container: x.cgroupMem,
      containerAnon: x.cgroupAnon,
      containerFile: x.cgroupFile,
      // This host's processes' RSS added up.
      processesRss: hosts.find((h) => h.self)?.processRss ?? x.rss,
      heapUsed: x.heapUsed,
      heapTotal: x.heapTotal,
      external: x.external,
      arrayBuffers: x.arrayBuffers,
      workerHeapUsed: x.workerHeapUsed,
      workerHeapTotal: x.workerHeapTotal,
      sqliteCache: cache,
      // Outside the V8 heaps and the buffers V8 knows of: Node.js and native
      // libraries, code, thread stacks, memory the allocator keeps.
      rest: native,
    },
    live: { documents: x.documents, connections: x.connections, streams: x.streams, estimatedBytes: live * CONNECTION_BYTES_ESTIMATE },
    disk: { total: x.diskTotal, free: x.diskFree, database: x.databaseBytes, uploads: x.uploadBytes },
    instances: instances.map((i) => ({
      id: i.instance,
      host: hostOf(i),
      at: i.at,
      rss: i.rss,
      memLimit: i.mem_limit,
      container: i.cgroup_mem,
      heapUsed: i.heap_used,
      cores: i.wall_ms ? i.cpu_us / 1000 / i.wall_ms : 0,
      cpuLimit: i.cpu_limit / 1000,
      connections: i.connections,
      documents: i.documents,
    })),
    // The processes of this host – one for a single process; with several
    // (FLOWPLAN_PROCESSES) each with its memory, and the supervisor.
    processes,
    // Per host its container (once) and its processes' RSS.
    hosts,
  };
}
export type ServerNow = Awaited<ReturnType<typeof serverNow>>;

// Daily figures of the last `days` for the recommendations
// (modules/admin/recommendations.ts): per day the CPU and memory share at the busiest
// hour (p95 of the minutes), the mean, people at peak, the processes'
// memory (RSS, all processes added up – not the container's, whose file
// cache grows with the data read) at the start and end, and restarts (a
// fall of the uptime is not stored – a new instance key or a gap of more
// than 5 minutes counts).
export type ServerDay = { day: number; cpuPeak: number; cpuMean: number; memPeak: number; memMean: number; activePeak: number | null; rssFirst: number; rssLast: number; minutes: number; gaps: number; diskUsed: number | null; diskTotal: number | null };
export async function serverDays(now = Date.now(), days = 7): Promise<ServerDay[]> {
  const start = Math.floor(now / DAY) * DAY - (days - 1) * DAY;
  const rows: Row[] = await orm.select(ROW_COLUMNS).from(metricsServerTable).where(gte(metricsServerTable.at, start)).orderBy(asc(metricsServerTable.at));
  const minutes = [...perMinute(rows)].sort((a, b) => a[0] - b[0]);
  const out: ServerDay[] = [];
  for (let day = start; day < start + days * DAY; day += DAY) {
    const ms = minutes.filter(([at]) => at >= day && at < day + DAY);
    if (!ms.length) continue;
    const cpu = ms.map(([, m]) => (m.limit ? m.cpuUs / 1000 / MINUTE / m.limit : 0)).sort((a, b) => a - b);
    const mem = ms.map(([, m]) => (m.memLimit ? m.rss / m.memLimit : 0)).sort((a, b) => a - b);
    const p95 = (v: number[]) => v[Math.min(v.length - 1, Math.floor(v.length * 0.95))];
    const actives = ms.map(([, m]) => m.active).filter((v): v is number => v !== null);
    let gaps = 0;
    for (let i = 1; i < ms.length; i++) if (ms[i][0] - ms[i - 1][0] > 5 * MINUTE) gaps++;
    const last = ms[ms.length - 1][1];
    out.push({
      day,
      cpuPeak: p95(cpu),
      cpuMean: cpu.reduce((a, b) => a + b, 0) / cpu.length,
      memPeak: p95(mem),
      memMean: mem.reduce((a, b) => a + b, 0) / mem.length,
      activePeak: actives.length ? Math.max(...actives) : null,
      rssFirst: ms[0][1].processRss,
      rssLast: last.processRss,
      minutes: ms.length,
      gaps,
      diskUsed: last.diskTotal ? last.diskTotal - (last.diskFree ?? 0) : null,
      diskTotal: last.diskTotal,
    });
  }
  return out;
}
