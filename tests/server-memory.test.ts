// Memory of several processes (FLOWPLAN_PROCESSES) and hosts in the server
// metrics (modules/platform/server-metrics.ts): the container's memory counted once per
// host, the processes' RSS apart, each process with its own breakdown.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-server-memory-"));
delete process.env.FLOWPLAN_METRICS;
const { run } = await import("../modules/platform/db");
const server = await import("../modules/platform/server-metrics");
type Row = import("../modules/platform/server-metrics").NowRow;

const MINUTE = 60_000,
  MB = 1024 * 1024,
  GB = 1024 * MB;
const CONT = Math.round(4.9 * GB),
  FILE = Math.round(0.3 * GB),
  ANON = Math.round(4.6 * GB);
const AT = Math.floor(Date.now() / MINUTE) * MINUTE - MINUTE;

// A row as a process writes it: its own RSS and heaps, the container's
// figures (the same in every row of a host).
function row(instance: string, host: string, index: number, rss: number, extra: Partial<Row> = {}): Row {
  return {
    at: AT,
    instance,
    host,
    process_index: index,
    wall_ms: MINUTE,
    cpu_us: 6_000_000,
    cpu_limit: 4000,
    rss,
    mem_limit: 8 * GB,
    cgroup_mem: CONT,
    cgroup_file: FILE,
    cgroup_anon: ANON,
    heap_used: 300 * MB,
    heap_total: 360 * MB,
    external_mem: 40 * MB,
    array_buffers: 20 * MB,
    worker_heap_used: 10 * MB,
    worker_heap_total: 20 * MB,
    pid: 100 + index,
    uptime_s: 3600,
    mem_limited: 1,
    documents: 1,
    connections: 2,
    disk_total: null,
    disk_free: null,
    active: null,
    areas: "{}",
    ...extra,
  };
}
const RSS = [1497, 1260, 1007, 775].map((n) => n * MB);
const fourProcesses = (host = "box:1", prefix = "box") => RSS.map((rss, i) => row(`${prefix}-p${i + 1}`, host, i + 1, rss));

test("4 processes in one container: the container's memory once, the processes' RSS apart", () => {
  const m = server.perMinute(fourProcesses()).get(AT)!;
  assert.equal(m.rss, CONT);
  assert.equal(m.processRss, RSS.reduce((a, b) => a + b, 0));
  assert.equal(m.memLimit, 8 * GB);
  assert.equal(m.limit, 4);
  assert.equal(m.fileCache, FILE);
  assert.equal(m.container, true);
  assert.equal(m.processes, 4);
  assert.equal(m.hosts, 1);
  // The share of the limit is the container's, not four times it.
  assert.ok(m.rss / m.memLimit < 0.62);
});

test("two hosts: each container once, added up; without a cgroup the processes' RSS", () => {
  const a = fourProcesses("a:1", "a");
  const b = [row("b-p1", "b:1", 1, 900 * MB, { cgroup_mem: 2 * GB, cgroup_file: 0.1 * GB }), row("b-p2", "b:1", 2, 700 * MB, { cgroup_mem: 2 * GB, cgroup_file: 0.1 * GB })];
  const m = server.perMinute([...a, ...b]).get(AT)!;
  assert.equal(m.rss, CONT + 2 * GB);
  assert.equal(m.memLimit, 16 * GB);
  assert.equal(m.limit, 8);
  assert.equal(m.hosts, 2);
  assert.equal(m.processes, 6);
  assert.ok(Math.abs(m.fileCache! - 0.4 * GB) < 1);
  // No container figure (bare machine): the processes' RSS added up.
  const bare = server.perMinute(RSS.map((rss, i) => row(`x-p${i + 1}`, "x:1", i + 1, rss, { cgroup_mem: null, cgroup_file: null }))).get(AT)!;
  assert.equal(bare.rss, RSS.reduce((x, y) => x + y, 0));
  assert.equal(bare.memLimit, 8 * GB);
  assert.equal(bare.container, false);
  // Cluster mode, one process per host: each its own host.
  const cluster = server.perMinute([row("n1", "n1", 0, GB), row("n2", "n2", 0, GB)]).get(AT)!;
  assert.equal(cluster.rss, 2 * CONT);
  assert.equal(cluster.hosts, 2);
});

test("rows from before 0.12.3: process 1 carried the container, the others 0 – the same sums", () => {
  const old = [
    row("box-p1-aa", "", 0, RSS[0], { cgroup_file: null }),
    ...RSS.slice(1).map((rss, i) => row(`box-p${i + 2}-bb`, "", 0, rss, { cgroup_mem: 0, cgroup_file: null, mem_limit: 0, cpu_limit: 0 })),
  ];
  const m = server.perMinute(old).get(AT)!;
  assert.equal(m.rss, CONT);
  assert.equal(m.memLimit, 8 * GB);
  assert.equal(m.limit, 4);
  assert.equal(m.hosts, 1);
  assert.equal(m.processRss, RSS.reduce((a, b) => a + b, 0));
});

test("per process: this one live, the others from their rows, the supervisor's table merged", () => {
  const now = AT + 30_000;
  const self: import("../modules/platform/server-metrics").ProcessMemory = {
    instance: "box-p2",
    host: "box:1",
    index: 2,
    role: "worker",
    pid: 102,
    running: true,
    self: true,
    at: now,
    rss: 1260 * MB,
    heapUsed: 322 * MB,
    heapTotal: 361 * MB,
    external: 60 * MB,
    arrayBuffers: 30 * MB,
    workerHeapUsed: null,
    workerHeapTotal: null,
    native: 839 * MB,
    uptime: 60,
    connections: 3,
    documents: 1,
    cores: 0.1,
    restarts: 0,
    lastExit: null,
  };
  const rows = [...fourProcesses(), row("other-p1", "other:1", 1, GB), row("box-p3-old", "box:1", 3, 5 * GB, { at: AT - 2 * MINUTE })];
  const table = [
    { index: 0, pid: 99, role: "supervisor" as const, running: true, startedAt: now - 7200_000, restarts: 0, lastExit: null, rss: 50 * MB, cpuSeconds: 10 },
    ...[1, 2, 3, 4].map((index) => ({ index, pid: 100 + index, role: index === 1 ? ("primary" as const) : ("worker" as const), running: true, startedAt: now - 3600_000, restarts: index === 4 ? 1 : 0, lastExit: index === 4 ? "SIGKILL" : null, rss: null, cpuSeconds: 36 })),
  ];
  const list = server.hostProcesses(rows, self, table, now);
  assert.deepEqual(
    list.map((p) => [p.role, p.index, p.self]),
    [
      ["supervisor", 0, false],
      ["primary", 1, false],
      ["worker", 2, true],
      ["worker", 3, false],
      ["worker", 4, false],
    ],
  );
  // The other host's process is not one of this host's; the older row of
  // process 3 gave way to its newer one.
  assert.equal(list.find((p) => p.index === 3)!.rss, RSS[2]);
  assert.equal(list.find((p) => p.self)!.rss, 1260 * MB);
  const p1 = list.find((p) => p.index === 1)!;
  // Outside the heaps: RSS − own heap − worker heaps − buffers.
  assert.equal(p1.native, RSS[0] - 360 * MB - 40 * MB - 20 * MB);
  assert.equal(p1.pid, 101);
  assert.equal(list.find((p) => p.index === 4)!.restarts, 1);
  assert.equal(list[0].rss, 50 * MB);
  // The hosts: this one from its processes (and the container read now),
  // the other from its row.
  const hosts = server.hostTotals(rows, { host: "box:1", processes: list, container: CONT, anon: ANON, file: FILE, limit: 8 * GB, limited: true }, now);
  assert.equal(hosts.length, 2);
  const mine = hosts.find((h) => h.self)!;
  assert.equal(mine.processes, 4);
  assert.equal(mine.processRss, 50 * MB + RSS[0] + 1260 * MB + RSS[2] + RSS[3]);
  assert.equal(mine.container, CONT);
  assert.deepEqual(
    (({ host, processes, processRss, container }) => ({ host, processes, processRss, container }))(hosts.find((h) => !h.self)!),
    { host: "other:1", processes: 1, processRss: GB, container: CONT },
  );
});

test("cgroup memory: v2 with memory.stat, v1 only with a limit, nothing outside a container", () => {
  const files = (map: Record<string, string>) => (path: string) => map[path] ?? null;
  assert.deepEqual(server.cgroupMemory(files({ "/sys/fs/cgroup/memory.current": "5000", "/sys/fs/cgroup/memory.stat": "anon 4000\nfile 900\nkernel 100" })), { used: 5000, anon: 4000, file: 900 });
  assert.deepEqual(server.cgroupMemory(files({ "/sys/fs/cgroup/memory.current": "5000" })), { used: 5000, anon: null, file: null });
  assert.deepEqual(
    server.cgroupMemory(
      files({ "/sys/fs/cgroup/memory/memory.limit_in_bytes": "1073741824", "/sys/fs/cgroup/memory/memory.usage_in_bytes": "700", "/sys/fs/cgroup/memory/memory.stat": "cache 200\nrss 450\ntotal_cache 210\ntotal_rss 460" }),
    ),
    { used: 700, anon: 460, file: 210 },
  );
  assert.deepEqual(server.cgroupMemory(files({ "/sys/fs/cgroup/memory/memory.limit_in_bytes": "9223372036854771712", "/sys/fs/cgroup/memory/memory.usage_in_bytes": "700" })), { used: null, anon: null, file: null });
  assert.deepEqual(server.cgroupMemory(files({})), { used: null, anon: null, file: null });
});

test("series, days and now from the table: the container once, the processes' RSS for the recommendations", async () => {
  await run("DELETE FROM metrics_server");
  const insert = (r: Row) => {
    const cols = Object.keys(r);
    return run(`INSERT INTO metrics_server(${cols.join(",")}) VALUES(${cols.map(() => "?").join(",")})`, ...Object.values(r));
  };
  // A single process ('' host) next to three others of the same host –
  // as the browser test seeds them.
  for (const r of fourProcesses("box:1")) await insert(r);
  const series = await server.serverSeries("1h", AT + 30_000);
  const point = series.points.find((p) => p.at === AT)!;
  assert.equal(point.rss, CONT);
  assert.ok(Math.abs(point.memory! - 4.9 / 8) < 1e-9);
  assert.equal(point.processRss, RSS.reduce((a, b) => a + b, 0));
  assert.equal(point.processes, 4);
  assert.equal(point.hosts, 1);
  assert.equal(point.container, true);
  const days = await server.serverDays(AT + 30_000, 1);
  assert.equal(days[0].rssLast, RSS.reduce((a, b) => a + b, 0));
  // This test process is a single one (host ''): rows of other processes
  // of host '' are shown next to it.
  await run("DELETE FROM metrics_server");
  for (const r of [row("e2e-p2", "", 2, RSS[1]), row("e2e-p3", "", 3, RSS[2])]) await insert(r);
  const now = await server.serverNow(AT + 30_000);
  assert.deepEqual(
    now.processes.map((p) => [p.index, p.self]),
    [
      [0, true],
      [2, false],
      [3, false],
    ],
  );
  assert.equal(now.processes[1].heapTotal, 360 * MB);
  assert.equal(now.hosts.length, 1);
  assert.equal(now.memory.processesRss, now.memory.rss + RSS[1] + RSS[2]);
  assert.equal(now.memory.rest, server.nativeBytes(now.memory));
});
