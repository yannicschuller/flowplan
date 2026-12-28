"use client";
// Administration → Überwachung → Server (#settings/instance/monitoring/server): CPU,
// memory and disk of Flowplan over the chosen range, and for debugging what
// uses the most – the container (all processes, counted once) and every
// process with its memory, the memory of the process that answered by part
// (V8 heap, buffers, live documents and connections, SQLite's cache, native
// memory), CPU time by area, the routes that take the most time – with a
// sentence that names the biggest part – and the background work that grew
// native memory most in the last day (#1054).
// Data: modules/platform/server-metrics.ts and modules/platform/metrics.ts routeStats (with the
// dashboard's answer, /api/admin/monitoring).
import { monitoringLabel } from "./monitoring-parts";
import { monitoringCardBody } from "./monitoring-card-body";
import type { MonitoringServer } from "@/modules/admin-console/admin-monitoring";
import type { CpuArea, ProcessMemory } from "@/modules/platform/server-metrics";
import type { NativeGrowth } from "@/modules/platform/native-memory";
import { useT } from "@/modules/i18n/ui/i18n";
import { ChartTable, Legend, LineChart } from "@/modules/ui/ui/charts";
import { ResponsiveTable } from "@/modules/ui/ui/form-primitives";
import { AdminTableFrame } from "./admin-table-frame";
import { ShareBar } from "./monitoring-share-bar";
import { rangeLabel } from "./live";
import { bytes, clock, dateTime, ms, num, percent, uptime, weekday } from "./monitoring-format";

type T = (de: string, en: string) => string;
type Area = CpuArea | "other";
const MB = 1024 * 1024;

// A readable name for the code of a measured task (modules/platform/native-memory.ts).
export function growthKindName(kind: string, t: T): string {
  if (kind === "duty.file-text") return t("Texte aus Dateien (PDF, Texterkennung)", "Text from files (PDF, text recognition)");
  if (kind === "duty.scheduled-backup") return t("Geplante Sicherung", "Scheduled backup");
  if (kind === "duty.search-index") return t("Suchindex", "Search index");
  if (kind === "job.import.zip") return t("ZIP-Import", "ZIP import");
  if (kind === "job.archive.import") return t("Archiv-Import", "Archive import");
  if (kind.startsWith("job.import")) return t("Import", "Import||section");
  if (kind.startsWith("job.export") || kind.startsWith("thread.export")) return t("Export", "Export||section");
  if (kind.startsWith("job.archive")) return t("Archiv", "Archive||job");
  if (kind.startsWith("job.git")) return t("Git-Export", "Git export");
  if (kind.startsWith("thread.import")) return t("Import lesen", "Reading an import");
  if (kind.startsWith("duty.")) return t("Geplante Aufgabe", "Scheduled task");
  if (kind.startsWith("thread.")) return t("Worker-Thread", "Worker thread");
  return t("Aufgabe", "Task");
}

export const areaName = (area: string, t: T) =>
  monitoringLabel({
    api: t("API-Anfragen", "API requests"),
    pages: t("Seitenaufrufe", "Page loads"),
    live: t("Live-Synchronisation", "Live sync"),
    ai: t("KI", "AI"),
    workflows: t("Workflows", "Workflows"),
    search: t("Suchindex", "Search index"),
    jobs: t("Hintergrundaufträge", "Background jobs"),
    other: t("Sonstiges (TanStack Start, Timer, Speicherbereinigung)", "Other (TanStack Start, timers, garbage collection)"),
  } satisfies Record<Area, string>, area);

function Shares({ label, items }: { label: string; items: { key: string; label: string; value: string; share: number; note?: string }[] }) {
  return (
    <ul className="m-0 display-grid list-none gap-2 p-0" aria-label={label}>
      {items.map((i) => (
        <li key={i.key} className="display-grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-0.75 text-md">
          <span className="display-grid min-w-0">
            {i.label}
            {i.note && <small className="text-muted-foreground text-sm">{i.note}</small>}
          </span>
          <strong className="text-right font-semibold tabular-nums">{i.value}</strong>
          <ShareBar share={i.share} />
        </li>
      ))}
    </ul>
  );
}

// A process's name in the table and the sentences.
export const processName = (p: Pick<ProcessMemory, "index" | "role">, t: T) =>
  p.role === "supervisor" ? t("Steuerung", "Supervisor") : p.index > 0 ? t(`Nr. ${p.index}`, `No. ${p.index}`) : t("K-Note", "K-Note");

// What uses the most of a process's memory, in words.
function biggestPart(m: MonitoringServer["now"]["memory"], liveBytes: number, t: T) {
  const parts = [
    { key: "heap", bytes: m.heapUsed },
    { key: "workers", bytes: m.workerHeapUsed ?? 0 },
    { key: "external", bytes: m.external },
    { key: "live", bytes: liveBytes },
    { key: "native", bytes: m.rest },
  ].sort((a, b) => b.bytes - a.bytes);
  const top = parts[0];
  return top.key === "heap"
    ? t(`am meisten belegt der JavaScript-Speicher (V8-Heap, ${bytes(m.heapUsed)})`, `most of it is JavaScript memory (V8 heap, ${bytes(m.heapUsed)})`)
    : top.key === "workers"
      ? t(`am meisten belegen die Worker-Threads (ihr V8-Heap, ${bytes(top.bytes)})`, `most of it is the worker threads (their V8 heap, ${bytes(top.bytes)})`)
      : top.key === "external"
        ? t(`am meisten belegen Puffer außerhalb des Heaps (${bytes(m.external)}, z. B. Uploads, Bilder, Datenbank-Ergebnisse)`, `most of it is buffers outside the heap (${bytes(m.external)}, e.g. uploads, images, database results)`)
        : top.key === "live"
          ? t(`am meisten belegen Live-Verbindungen (≈ ${bytes(liveBytes)})`, `most of it is live connections (≈ ${bytes(liveBytes)})`)
          : t(
              `am meisten liegt außerhalb des JavaScript-Heaps (${bytes(m.rest)} nativer Speicher: Node.js und native Bibliotheken, Thread-Stacks, freigegebener, aber noch nicht zurückgegebener Speicher)`,
              `most of it is outside the JavaScript heap (${bytes(m.rest)} of native memory: Node.js and native libraries, thread stacks, memory freed but not yet given back)`,
            );
}

// The sentence that says where memory and CPU go (the debug use case):
// the container (all processes, once) or the processes together first,
// then the process that answered.
export function serverFinding(s: MonitoringServer, t: T): string[] {
  const m = s.now.memory,
    live = s.now.live;
  const out: string[] = [];
  const procs = s.now.processes.filter((p) => p.role !== "supervisor");
  const several = procs.length > 1;
  const self = s.now.processes.find((p) => p.self);
  const what = biggestPart(m, live.estimatedBytes, t);
  const largest = several ? [...procs].sort((a, b) => (b.rss ?? 0) - (a.rss ?? 0))[0] : null;
  const together = several
    ? t(
        `die ${num(procs.length)} Prozesse belegen zusammen ${bytes(m.processesRss)} (am meisten ${processName(largest!, t)} mit ${bytes(largest!.rss ?? 0)})`,
        `the ${num(procs.length)} processes use ${bytes(m.processesRss)} together (the most: ${processName(largest!, t)} with ${bytes(largest!.rss ?? 0)})`,
      )
    : "";
  if (m.container !== null) {
    const file = m.containerFile !== null ? t(`, davon ${bytes(m.containerFile)} Datei-Cache`, `, of which ${bytes(m.containerFile)} file cache`) : "";
    out.push(
      t(
        `RAM: der Container belegt ${bytes(m.container)} von ${bytes(m.limit)} (${percent(m.limit ? m.container / m.limit : 0)})${file}${several ? ` – ${together}` : ""}.`,
        `RAM: the container uses ${bytes(m.container)} of ${bytes(m.limit)} (${percent(m.limit ? m.container / m.limit : 0)})${file}${several ? ` – ${together}` : ""}.`,
      ),
    );
  } else if (several)
    out.push(
      t(
        `RAM: ${bytes(m.processesRss)} von ${bytes(m.limit)} (${percent(m.limit ? m.processesRss / m.limit : 0)}) – ${together}.`,
        `RAM: ${bytes(m.processesRss)} of ${bytes(m.limit)} (${percent(m.limit ? m.processesRss / m.limit : 0)}) – ${together}.`,
      ),
    );
  out.push(
    several || m.container !== null
      ? several && self
        ? t(`Dieser Prozess (${processName(self, t)}): ${bytes(m.rss)} – ${what}.`, `This process (${processName(self, t)}): ${bytes(m.rss)} – ${what}.`)
        : t(`Der K-Note-Prozess: ${bytes(m.rss)} – ${what}.`, `The K-Note process: ${bytes(m.rss)} – ${what}.`)
      : t(`RAM: ${bytes(m.rss)} von ${bytes(m.limit)} (${percent(m.limit ? m.rss / m.limit : 0)}) – ${what}.`, `RAM: ${bytes(m.rss)} of ${bytes(m.limit)} (${percent(m.limit ? m.rss / m.limit : 0)}) – ${what}.`),
  );
  if (live.documents || live.connections)
    out.push(
      `${live.documents === 1 ? t("1 Dokument ist", "1 document is") : t(`${num(live.documents)} Dokumente sind`, `${num(live.documents)} documents are`)} ${t("live geöffnet, mit", "open live, with")} ${live.connections === 1 ? t("1 Live-Verbindung", "1 live connection") : t(`${num(live.connections)} Live-Verbindungen`, `${num(live.connections)} live connections`)} (${t(`${num(live.streams)} offene Streams insgesamt`, `${num(live.streams)} open streams in total`)}, ≈ ${bytes(live.estimatedBytes)}).`,
    );
  const total = Object.values(s.areas).reduce((a, b) => a + b, 0);
  const busiest = Object.entries(s.areas).filter(([k]) => k !== "other").sort((a, b) => b[1] - a[1])[0];
  out.push(
    busiest && total && busiest[1]
      ? t(
          `CPU: ${num(s.now.cpu.cores, 2)} von ${num(s.now.cpu.limit, 1)} Kernen in der letzten Minute – die meiste Rechenzeit ging an ${areaName(busiest[0], t)} (${percent(busiest[1] / total)}).`,
          `CPU: ${num(s.now.cpu.cores, 2)} of ${num(s.now.cpu.limit, 1)} cores in the last minute – most CPU time went to ${areaName(busiest[0], t)} (${percent(busiest[1] / total)}).`,
        )
      : t(`CPU: ${num(s.now.cpu.cores, 2)} von ${num(s.now.cpu.limit, 1)} Kernen in der letzten Minute.`, `CPU: ${num(s.now.cpu.cores, 2)} of ${num(s.now.cpu.limit, 1)} cores in the last minute.`),
  );
  return out;
}

export function ServerCard({ s, range }: { s: MonitoringServer; range: "1h" | "24h" | "7d" }) {
  const t = useT();
  const p = s.series.points;
  const m = s.now.memory;
  const long = range === "7d";
  const series = [
    { key: "cpu", label: "CPU", values: p.map((x) => x.cpu), color: 1 },
    { key: "ram", label: "RAM", values: p.map((x) => x.memory), color: 2 },
    { key: "disk", label: t("Speicherplatz", "Disk"), values: p.map((x) => x.disk), color: 3 },
  ];
  const limits = [
    t(`${num(s.now.cpu.limit, 1)} Kerne`, `${num(s.now.cpu.limit, 1)} cores`) + (s.now.cpu.limited ? t(" (Container-Limit)", " (container limit)") : t(" (Rechner)", " (machine)")),
    `${bytes(m.limit)}` + (m.limited ? t(" RAM (Container-Limit)", " RAM (container limit)") : t(" RAM (Rechner)", " RAM (machine)")),
  ].join(" · ");
  const procs = s.now.processes;
  const several = procs.filter((p) => p.role !== "supervisor").length > 1;
  const self = procs.find((p) => p.self);
  const hosts = s.now.hosts;
  const memParts = [
    { key: "heap", label: t("V8-Heap (belegt)", "V8 heap (used)"), bytes: m.heapUsed, note: t(`von ${bytes(m.heapTotal)} reserviert`, `of ${bytes(m.heapTotal)} reserved`) },
    ...(m.workerHeapTotal
      ? [
          {
            key: "workers",
            label: t("Worker-Threads (V8-Heap)", "Worker threads (V8 heap)"),
            bytes: m.workerHeapUsed ?? 0,
            note: t(`von ${bytes(m.workerHeapTotal)} reserviert`, `of ${bytes(m.workerHeapTotal)} reserved`),
          },
        ]
      : []),
    { key: "external", label: t("Puffer außerhalb des Heaps", "Buffers outside the heap"), bytes: m.external, note: t(`davon ArrayBuffer ${bytes(m.arrayBuffers)}`, `of which ArrayBuffers ${bytes(m.arrayBuffers)}`) },
    {
      key: "live",
      label: t("Live-Verbindungen (geschätzt)", "Live connections (estimated)"),
      bytes: s.now.live.estimatedBytes,
      note: t(`${num(s.now.live.documents)} Dokumente, ${num(s.now.live.connections)} Verbindungen`, `${num(s.now.live.documents)} documents, ${num(s.now.live.connections)} connections`),
    },
    ...(m.sqliteCache !== null
      ? [{ key: "sqlite", label: t("SQLite-Seitencache (höchstens)", "SQLite page cache (at most)"), bytes: m.sqliteCache, note: t("Teil des nativen Speichers", "part of the native memory") }]
      : []),
    {
      key: "native",
      label: t("Nativ/Laufzeit (außerhalb der Heaps)", "Native/runtime (outside the heaps)"),
      bytes: m.rest,
      note: t(
        "Node.js und native Bibliotheken, Programmcode, Thread-Stacks, freigegebener, aber noch nicht zurückgegebener Speicher – ungefähr",
        "Node.js and native libraries, program code, thread stacks, memory freed but not yet given back – roughly",
      ),
    },
  ];
  const containerLine =
    m.container !== null
      ? [
          t(`Container (alle Prozesse, einmal gezählt): ${bytes(m.container)} von ${bytes(m.limit)}`, `Container (all processes, counted once): ${bytes(m.container)} of ${bytes(m.limit)}`),
          m.containerAnon !== null ? t(`Anwendungsspeicher ${bytes(m.containerAnon)}`, `application memory ${bytes(m.containerAnon)}`) : "",
          m.containerFile !== null ? t(`davon Datei-Cache ${bytes(m.containerFile)} (gibt das System bei Bedarf frei)`, `of which file cache ${bytes(m.containerFile)} (freed by the system when needed)`) : "",
        ]
          .filter(Boolean)
          .join(" · ")
      : null;
  const areaTotal = Object.values(s.areas).reduce((a, b) => a + b, 0) || 1;
  const areas = Object.entries(s.areas).sort((a, b) => b[1] - a[1]);
  const disk = s.now.disk;
  return (
    <section className="setting-group mon-card" id="server" aria-labelledby="server-title">
      <header>
        <div>
          <h2 id="server-title">{t("Server", "Server")}</h2>
          <p>{t(`CPU, Arbeitsspeicher und Speicherplatz von K-Note, ${rangeLabel(range, t)} · ${limits}`, `CPU, memory and disk of K-Note, ${rangeLabel(range, t)} · ${limits}`)}</p>
        </div>
      </header>
      <div className={monitoringCardBody}>
        <div className="mon-finding mb-3 display-grid gap-1 rounded-md bg-surface bg-position-[initial] px-3 py-2.5 text-md-plus" role="note">
          {serverFinding(s, t).map((line) => (
            <p key={line} className="m-0">{line}</p>
          ))}
        </div>
        <Legend items={series.map((x) => ({ label: x.label, color: x.color, line: true }))} />
        <LineChart
          title={t("Server: CPU, RAM, Speicherplatz", "Server: CPU, RAM, disk")}
          description={long ? t("Anteil am Limit, je Stunde.", "Share of the limit, per hour.") : range === "24h" ? t("Anteil am Limit, je 5 Minuten.", "Share of the limit, per 5 minutes.") : t("Anteil am Limit, je Minute.", "Share of the limit, per minute.")}
          x={p.map((x) => x.at)}
          series={series}
          area={false}
          maxY={1}
          formatX={long ? weekday : clock}
          formatTip={dateTime}
          formatY={(n) => percent(n)}
          height={180}
        />
        <div className="display-grid grid-cols-2 gap-x-7 gap-y-2 main-narrow:grid-cols-1">
          <div>
            <h3 className="mx-0 mt-3.5 mb-1 text-secondary-text text-sm-plus font-semibold">
              {several && self
                ? t(`Was den Arbeitsspeicher dieses Prozesses belegt (${processName(self, t)})`, `What uses the memory of this process (${processName(self, t)})`)
                : t("Was den Arbeitsspeicher belegt", "What uses the memory")}
            </h3>
            <Shares
              label={t("Arbeitsspeicher nach Teil", "Memory by part")}
              items={memParts.map((x) => ({ key: x.key, label: x.label, value: bytes(x.bytes), share: m.rss ? x.bytes / m.rss : 0, note: x.note }))}
            />
            {containerLine && <p className="mx-0 mt-2 mb-0 text-sm-plus">{containerLine}</p>}
            <p className="muted mx-0 mt-2 mb-0 text-sm-plus">
              {several && self ? t(`Dieser Prozess: ${bytes(m.rss)}`, `This process: ${bytes(m.rss)}`) : t(`Prozess: ${bytes(m.rss)}`, `Process: ${bytes(m.rss)}`)}
              {several && t(` · alle Prozesse zusammen (RSS): ${bytes(m.processesRss)}`, ` · all processes together (RSS): ${bytes(m.processesRss)}`)}
              {disk.total !== null &&
                t(
                  ` · Speicherplatz: ${bytes(disk.total - (disk.free ?? 0))} von ${bytes(disk.total)} belegt (Datenbank ${disk.database === null ? "–" : bytes(disk.database)}, Uploads ${disk.uploads === null ? "–" : bytes(disk.uploads)})`,
                  ` · disk: ${bytes(disk.total - (disk.free ?? 0))} of ${bytes(disk.total)} used (database ${disk.database === null ? "–" : bytes(disk.database)}, uploads ${disk.uploads === null ? "–" : bytes(disk.uploads)})`,
                )}
            </p>
          </div>
          <div>
            <h3 className="mx-0 mt-3.5 mb-1 text-secondary-text text-sm-plus font-semibold">{t(`Wo die Rechenzeit hingeht (${rangeLabel(range, t)})`, `Where CPU time goes (${rangeLabel(range, t)})`)}</h3>
            <Shares label={t("Rechenzeit nach Bereich", "CPU time by area")} items={areas.map(([k, v]) => ({ key: k, label: areaName(k, t), value: percent(v / areaTotal), share: v / areaTotal }))} />
            <p className="muted mx-0 mt-2 mb-0 text-sm-plus">
              {t(
                "Gemessen beim Start und Ende jeder Anfrage und Aufgabe; was gleichzeitig läuft, teilt sich die Zeit (eine Schätzung unter Last).",
                "Measured when each request and task starts and ends; what runs at the same time shares the time (an estimate under load).",
              )}
            </p>
          </div>
        </div>
        <h3 className="mx-0 mt-3.5 mb-1 text-secondary-text text-sm-plus font-semibold">{t("Endpunkte mit der meisten Zeit", "Endpoints taking the most time")}</h3>
        <AdminTableFrame>
          <ResponsiveTable
            label={t("Endpunkte mit der meisten Zeit", "Endpoints taking the most time")}
            rows={s.routes}
            rowKey={(r) => r.route}
            empty={<p className="muted mx-0 mt-2 mb-0 text-sm-plus">{t("Noch keine Anfragen gemessen (die Statistik zählt sie).", "No requests measured yet (the statistics count them).")}</p>}
            columns={[
              { key: "route", header: t("Endpunkt", "Endpoint"), primary: true, render: (r) => <code className="text-sm break-all">{r.route}</code> },
              { key: "n", header: t("Anfragen", "Requests"), align: "end", render: (r) => num(r.requests) },
              { key: "total", header: t("Zeit gesamt", "Total time"), align: "end", render: (r) => ms(r.totalMs) },
              { key: "avg", header: t("Mittel", "Average"), align: "end", hideOnPhone: true, render: (r) => ms(r.avgMs) },
              { key: "p95", header: "p95", align: "end", render: (r) => ms(r.p95) },
              { key: "err", header: "5xx", align: "end", hideOnPhone: true, render: (r) => num(r.errors) },
            ]}
          />
        </AdminTableFrame>
        <h3 className="mx-0 mt-3.5 mb-1 text-secondary-text text-sm-plus font-semibold">{t("Was den nativen Speicher hat wachsen lassen", "What grew native memory")}</h3>
        <AdminTableFrame>
          <ResponsiveTable
            label={t("Was den nativen Speicher hat wachsen lassen", "What grew native memory")}
            rows={s.nativeGrowth}
            rowKey={(g) => `${g.process}-${g.kind}-${g.at}`}
            empty={
              <p className="muted mx-0 mt-2 mb-0 text-sm-plus">
                {t("In den letzten 24 Stunden hat keine Aufgabe den nativen Speicher merklich wachsen lassen.", "No task grew native memory noticeably in the last 24 hours.")}
              </p>
            }
            columns={[
              {
                key: "kind",
                header: t("Aufgabe", "Task"),
                primary: true,
                render: (g) => (
                  <>
                    {growthKindName(g.kind, t)} <code className="mon-route text-sm break-all">{g.kind}</code>
                    {g.overlapped ? ` · ${t("lief gleichzeitig mit anderem", "ran alongside other work")}` : ""}
                  </>
                ),
              },
              ...(several ? [{ key: "process", header: t("Prozess", "Process"), render: (g: NativeGrowth) => (g.process > 0 ? t(`Nr. ${g.process}`, `No. ${g.process}`) : "–") }] : []),
              { key: "at", header: t("Zeit", "Time||moment"), render: (g) => dateTime(g.at) },
              { key: "ms", header: t("Dauer", "Duration"), align: "end", hideOnPhone: true, render: (g) => ms(g.ms) },
              { key: "growth", header: t("Zuwachs", "Growth"), align: "end", render: (g) => `+${num(g.growth / MB)} MB` },
              {
                key: "kept",
                header: t("Nach 1 Minute", "After 1 minute"),
                align: "end",
                render: (g) => (g.kept === null ? "–" : `${g.kept >= 0 ? "+" : "−"}${num(Math.abs(g.kept) / MB)} MB`),
              },
            ]}
          />
        </AdminTableFrame>
        <p className="muted mx-0 mt-2 mb-0 text-sm-plus">
          {t(
            "Nativer Speicher eines Prozesses vor und nach jeder Hintergrundaufgabe; hier die zehn größten Zuwächse der letzten 24 Stunden aller Prozesse. „Nach 1 Minute“: was davon eine Minute später noch belegt war – was dort bleibt, gibt der Prozess nicht mehr zurück.",
            "A process's native memory before and after each background task; here the ten largest growths of the last 24 hours across all processes. “After 1 minute”: how much of it was still held a minute later – what stays there, the process does not give back.",
          )}
        </p>
        {several && (
          <>
            <h3 className="mx-0 mt-3.5 mb-1 text-secondary-text text-sm-plus font-semibold">{t("Prozesse und ihr Arbeitsspeicher", "Processes and their memory")}</h3>
            <AdminTableFrame>
              <ResponsiveTable
                label={t("Prozesse und ihr Arbeitsspeicher", "Processes and their memory")}
                rows={procs}
                rowKey={(p) => `${p.role}-${p.index}-${p.instance}`}
                columns={[
                  {
                    key: "name",
                    header: t("Prozess", "Process"),
                    primary: true,
                    render: (p) =>
                      [processName(p, t), p.role === "primary" ? t("Hauptprozess", "primary") : p.role === "worker" ? t("weiterer", "other") : "", p.self ? t("dieser", "this one") : "", p.running ? "" : t("beendet", "stopped")]
                        .filter(Boolean)
                        .join(" · "),
                  },
                  { key: "pid", header: "PID", align: "end", render: (p) => (p.pid === null ? "–" : String(p.pid)) },
                  { key: "rss", header: "RSS", align: "end", render: (p) => (p.rss === null ? "–" : bytes(p.rss)) },
                  {
                    key: "heap",
                    header: t("Heap belegt / reserviert", "Heap used / reserved"),
                    align: "end",
                    render: (p) =>
                      p.heapUsed === null || p.heapTotal === null
                        ? "–"
                        : `${bytes(p.heapUsed)} / ${bytes(p.heapTotal)}` + (p.workerHeapTotal ? t(` (+ Worker ${bytes(p.workerHeapTotal)})`, ` (+ workers ${bytes(p.workerHeapTotal)})`) : ""),
                  },
                  { key: "native", header: t("Nativ/Laufzeit", "Native/runtime"), align: "end", render: (p) => (p.native === null ? "–" : bytes(p.native)) },
                  { key: "uptime", header: t("Läuft seit", "Up for"), align: "end", hideOnPhone: true, render: (p) => (p.uptime === null ? "–" : uptime(p.uptime, t)) },
                  { key: "live", header: t("Live-Verbindungen", "Live connections"), align: "end", hideOnPhone: true, render: (p) => (p.connections === null ? "–" : num(p.connections)) },
                  { key: "cpu", header: "CPU", align: "end", hideOnPhone: true, render: (p) => (p.cores === null ? "–" : num(p.cores, 2)) },
                  {
                    key: "restarts",
                    header: t("Neustarts", "Restarts"),
                    align: "end",
                    hideOnPhone: true,
                    render: (p) => (p.lastExit && p.restarts ? `${num(p.restarts)} (${p.lastExit})` : num(p.restarts)),
                  },
                ]}
              />
            </AdminTableFrame>
            <p className="muted mx-0 mt-2 mb-0 text-sm-plus">
              {t(
                "RSS: was ein Prozess im Arbeitsspeicher hält; Speicher, den sich die Prozesse teilen (Programmcode), zählt bei jedem mit. Nativ/Laufzeit: RSS ohne die V8-Heaps und die Puffer, die V8 kennt – ungefähr. Die Zahlen der anderen Prozesse sind höchstens eine Minute alt.",
                "RSS: what a process holds in memory; memory the processes share (program code) counts with each. Native/runtime: RSS without the V8 heaps and the buffers V8 knows of – roughly. The other processes' figures are at most a minute old.",
              )}
            </p>
          </>
        )}
        {hosts.length > 1 && (
          <ChartTable
            caption={t("Hosts", "Hosts")}
            head={[t("Host", "Host"), t("Container", "Container"), t("Prozesse (RSS)", "Processes (RSS)"), t("Prozesse", "Processes")]}
            rows={hosts.map((h) => [
              h.self ? t(`${h.host} (dieser)`, `${h.host} (this one)`) : h.host,
              h.container === null ? "–" : h.limit ? `${bytes(h.container)} / ${bytes(h.limit)}` : bytes(h.container),
              bytes(h.processRss),
              num(h.processes),
            ])}
          />
        )}
        {hosts.length > 1 && s.now.instances.length > 1 && (
          <ChartTable
            caption={t("Instanzen", "Instances")}
            head={[t("Instanz", "Instance"), "CPU", "RAM", t("Verbindungen", "Connections")]}
            rows={s.now.instances.map((i) => [i.id, i.cpuLimit ? `${num(i.cores, 2)} / ${num(i.cpuLimit, 1)}` : num(i.cores, 2), bytes(i.rss), num(i.connections)])}
          />
        )}
      </div>
    </section>
  );
}
