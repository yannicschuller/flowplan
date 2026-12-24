"use client";
// Administration → Überwachung → Betrieb (#settings/instance/monitoring/operations;
// /api/admin/monitoring?view=operations&range=…, workers and alerts from
// /api/admin/operations): the server over the range picked at the top, how
// the installation runs, the Litestream replica, the queues, background
// workers and deliveries, the instance in numbers, the server's own
// warnings, alerts by webhook and the usage statistics with their danger zone.
import { errorMessage } from "@/modules/platform/error-message";
import { useState, type ReactNode } from "react";
import dynamic from "@/modules/ui/ui/lazy-view";
import type { MonitoringOperationsTab } from "@/modules/admin-console/admin-monitoring";
import type { SystemOverview } from "@/modules/admin/cluster/system";
import type { OpsOverview, WorkerStatus } from "@/modules/admin/admin-ops";
import { cn } from "@/modules/ui/cn";
import { useT } from "@/modules/i18n/ui/i18n";
import { confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { api } from "@/modules/ui/ui/ui";
import { BarChart, ChartTable, Legend } from "@/modules/ui/ui/charts";
import { DangerZone, SettingGroup, SettingRow } from "@/modules/settings-kit/ui/settings-ui";
import { ResponsiveTable, SaveState, StatusBadge, Switch, useSaveState, type Tone } from "@/modules/ui/ui/form-primitives";
import { AdminTableFrame } from "./admin-table-frame";
import { AlertsForm } from "@/modules/admin/ui/admin-operations";
import { useAdmin, useAdminData } from "../admin-context";
import { AdminLoading } from "../shell";
import { useLive } from "./use-live";
import { ago, compact, dateTime, dayAt, longDay, ms, num, uptime, weekday } from "./monitoring-format";
import { ServerCard } from "./monitoring-server";
import { WarningsCard } from "./monitoring-warnings";
import { Card, Grid, TabFrame, useOps, workerName, type Range } from "./monitoring-parts";

export default function OperationsTab({ range, onRange }: { range: Range; onRange: (range: Range) => void }) {
  const live = useLive<MonitoringOperationsTab>(`/api/admin/monitoring?view=operations&range=${range}`);
  const ops = useOps();
  const { reload } = live;
  return (
    <TabFrame live={live} range={range} onRange={onRange}>
      {(d) => (
        <>
          <ServerCard s={d.server} range={range} />
          <Grid>
            <System s={d.system} />
            <Queues d={d} />
            {d.system.litestream?.active && <LitestreamCard s={d.system} reload={reload} />}
            <Workers ops={ops.data} />
            <Deliveries d={d} />
            <InstanceNumbers />
            <WarningsCard data={d.warnings} onChange={reload} />
            {ops.data && <AlertsForm id="alerts" alerts={ops.data.alerts} busy={ops.busy} note={ops.note} send={ops.send} />}
          </Grid>
          <Statistics d={d} onChange={reload} />
        </>
      )}
    </TabFrame>
  );
}

// The Litestream replica of the SQLite database (monitoring-litestream.tsx):
// its warning while it is stuck, else that it replicates.
const LitestreamWarning = dynamic(() => import("./monitoring-litestream").then((m) => m.LitestreamWarning), { ssr: false });
const litestreamNeedsWarning = (s: SystemOverview) =>
  !!s.litestream?.active && (!!s.litestream.incident || s.litestream.marker === "remote" || (!!s.litestream.memory && s.litestream.memory.verdict !== "normal"));
function LitestreamCard({ s, reload }: { s: SystemOverview; reload: () => void }) {
  const t = useT();
  return (
    <Card id="litestream" title={t("Litestream-Replik", "Litestream replica")} description={t("Die laufende Sicherung der SQLite-Datenbank in den Bucket.", "The continuous backup of the SQLite database into the bucket.")}>
      {litestreamNeedsWarning(s) ? <LitestreamWarning s={s} reload={reload} /> : <StatusBadge tone="ok">{t("repliziert ohne Auffälligkeiten", "replicating without issues")}</StatusBadge>}
    </Card>
  );
}

function Queues({ d }: { d: MonitoringOperationsTab }) {
  const t = useT();
  const q = d.queues;
  const rows: { key: string; label: string; value: number | null; text: string; tone?: Tone }[] = [
    { key: "search", label: t("Suchindex", "Search index"), value: q.search, text: q.search ? t(`${num(q.search)} ausstehend`, `${num(q.search)} pending`) : t("aktuell", "up to date") },
    { key: "mail", label: t("E-Mail-Warteschlange", "Mail queue"), value: q.mail, text: q.mail === null ? t("kein SMTP", "no SMTP") : t(`${num(q.mail)} wartend`, `${num(q.mail)} waiting`) },
    { key: "push", label: t("Push-Zustellung", "Push delivery"), value: q.push, text: t(`${num(q.push)} offen`, `${num(q.push)} open`) },
    { key: "aiFields", label: t("KI-Felder", "AI fields"), value: q.aiFields, text: t(`${num(q.aiFields)} Aufträge`, `${num(q.aiFields)} jobs`) },
    { key: "aiIndex", label: t("KI-Suchindex", "AI search index"), value: q.aiIndex, text: t(`${num(q.aiIndex)} Seiten`, `${num(q.aiIndex)} pages`) },
    { key: "s3", label: t("S3-Upload", "S3 upload"), value: q.s3, text: q.s3 === null ? t("nicht eingerichtet", "not set up") : t(`${num(q.s3)} Dateien`, `${num(q.s3)} files`) },
    {
      key: "webhooks",
      label: t("Webhooks in Wiederholung", "Webhooks retrying"),
      value: q.webhooksRetrying,
      text: t(`${num(q.webhooksRetrying)} · ${num(q.webhooksGivenUp)} aufgegeben`, `${num(q.webhooksRetrying)} · ${num(q.webhooksGivenUp)} given up`),
      tone: q.webhooksGivenUp ? "warn" : undefined,
    },
  ];
  // A dot per queue: grey when not set up, amber when something was given up,
  // blue while work waits, green when empty. The text says the same.
  const state = (r: (typeof rows)[number]): Tone => (r.value === null ? "off" : r.tone ? r.tone : r.value ? "info" : "ok");
  return (
    <Card id="queues" title={t("Warteschlangen", "Queues")} description={t("Was gerade auf Bearbeitung wartet.", "What is waiting to be processed right now.")}>
      <ul className="display-grid m-0 list-none p-0">
        {rows.map((r) => (
          <li key={r.key} className={cn("group/queue display-grid min-h-8.5 grid-cols-[0.5rem_minmax(0,1fr)_auto] items-center gap-2.5 border-t border-t-border px-0 py-1 text-md first:[border-top:0]", state(r))}>
            <i aria-hidden className="size-2 rounded-[50%] bg-queue-ok bg-position-[initial] group-[.info]/queue:bg-chart-1 group-[.warn]/queue:bg-queue-warn group-[.error]/queue:bg-figures-alert group-[.off]/queue:bg-queue-off" />
            <span className="group-[.off]/queue:text-muted-foreground">{r.label}</span>
            <strong className="text-end font-[550] tabular-nums group-[.off]/queue:text-muted-foreground group-[.warn]/queue:text-instance-warn-text dark:group-[.warn]/queue:text-push-problem-dark">{r.text}</strong>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Deliveries({ d }: { d: MonitoringOperationsTab }) {
  const t = useT();
  const days = d.deliveries.days;
  const series = [
    { key: "webhooks", label: t("Webhooks", "Webhooks"), values: days.map((x) => x.webhooks), color: 0 },
    { key: "push", label: t("Push", "Push"), values: days.map((x) => x.push), color: 2 },
    { key: "mail", label: t("E-Mail", "E-mail"), values: days.map((x) => x.mail), color: 3 },
  ];
  const total = days.reduce((a, x) => a + x.webhooks + x.push + x.mail, 0);
  return (
    <Card id="deliveries" title={t("Zustellungen", "Deliveries")} description={t(`Erfolgreich pro Tag, 7 Tage · ${num(total)} zugestellt · ${num(d.deliveries.failed)} aufgegeben`, `Successful per day, 7 days · ${num(total)} delivered · ${num(d.deliveries.failed)} given up`)}>
      <Legend items={series.map((s) => ({ label: s.label, color: s.color }))} />
      <BarChart title={t("Zustellungen je Tag", "Deliveries per day")} description={t("Zugestellte Webhooks, Push-Nachrichten und E-Mails je Tag.", "Delivered webhooks, push messages and e-mails per day.")} labels={days.map((x) => weekday(dayAt(x.day)))} tips={days.map((x) => longDay(x.day))} series={series} formatY={(n) => compact(n)} />
      <ChartTable caption={t("Zustellungen je Tag", "Deliveries per day")} head={[t("Tag", "Day"), ...series.map((s) => s.label)]} rows={[...days].reverse().map((x) => [longDay(x.day), num(x.webhooks), num(x.push), num(x.mail)])} />
    </Card>
  );
}

function Workers({ ops }: { ops: OpsOverview | null }) {
  const t = useT();
  const when = (at: number | null) => (at ? dateTime(at) : "–");
  return (
    <SettingGroup id="workers" title={t("Hintergrunddienste", "Background workers")} description={t("Letzter Lauf und letzter Fehler je Dienst.", "Last run and last error per worker.")}>
      {!ops ? (
        <AdminLoading />
      ) : (
        <AdminTableFrame>
          <ResponsiveTable<WorkerStatus>
            label={t("Hintergrunddienste", "Background workers")}
            rows={ops.workers}
            rowKey={(w) => w.key}
            columns={[
              { key: "name", header: t("Dienst", "Worker"), primary: true, render: (w) => workerName(w.key, t) },
              {
                key: "state",
                header: t("Status", "Status"),
                render: (w) => <StatusBadge tone={!w.active ? "off" : w.error ? "error" : "ok"}>{!w.active ? t("aus", "off") : w.error ? t("Fehler", "Error") : t("in Ordnung", "fine")}</StatusBadge>,
              },
              { key: "run", header: t("Letzter Lauf", "Last run"), render: (w) => when(w.lastRun) },
              { key: "error", header: t("Fehler", "Error"), render: (w) => (w.error ? <small className="selectable wrap-anywhere text-danger" title={when(w.errorAt)}>{w.error}</small> : "–") },
            ]}
          />
          {!!ops.webhooks.recent.length && (
            <div className="mon-sent border-t border-t-border px-5.5 pt-3 pb-4 main-narrow:px-4 main-narrow:pb-3">
              <h3 className="m-0 mb-2 text-sm font-semibold text-secondary-text">{t("Fehlgeschlagene Webhooks", "Failing webhooks")}</h3>
              <ul className="display-grid m-0 list-none gap-2 p-0">
                {ops.webhooks.recent.map((w, i) => (
                  <li key={i} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-md">
                    <StatusBadge tone={w.attempts >= 6 ? "error" : "warn"}>{t(`${w.attempts} Versuche`, `${w.attempts} attempts`)}</StatusBadge>
                    <span>
                      <strong>{w.host}</strong> · {w.workspace}
                    </span>
                    <small className="muted wrap-anywhere">
                      {when(w.at)}
                      {w.error ? ` · ${w.error}` : ""}
                    </small>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </AdminTableFrame>
      )}
    </SettingGroup>
  );
}

// How the installation runs (modules/admin/cluster/system.ts): mode, database, Redis,
// object storage, the instances alive and the leader, the shared queues.
function System({ s }: { s: SystemOverview }) {
  const t = useT();
  const state = (check: { ok: boolean; ms: number; error?: string } | null, off: string) =>
    !check ? (
      <StatusBadge tone="off">{off}</StatusBadge>
    ) : check.ok ? (
      <StatusBadge tone="ok">{t(`erreichbar · ${ms(check.ms)}`, `reachable · ${ms(check.ms)}`)}</StatusBadge>
    ) : (
      <StatusBadge tone="error" title={check.error}>
        {t("nicht erreichbar", "not reachable")}
      </StatusBadge>
    );
  const db = s.database;
  const pool = db.pool;
  const q = s.queues;
  const rows: [string, ReactNode][] = [
    [
      t("Betriebsart", "Mode"),
      s.mode === "cluster"
        ? t(`Cluster · ${num(s.instances.length)} Instanzen`, `Cluster · ${num(s.instances.length)} instances`)
        : t("Einzelner Container", "Single container"),
    ],
    [
      t("Datenbank", "Database"),
      <>
        {db.kind === "postgres" ? "PostgreSQL" : "SQLite"}
        {db.version ? ` ${db.version}` : ""} {state(db.check, "")}
      </>,
    ],
  ];
  if (pool)
    rows.push([
      t("Verbindungen dieser Instanz", "Connections of this instance"),
      t(
        `${num(pool.total)} von ${num(pool.size)} offen · ${num(pool.idle)} frei · ${num(pool.waiting)} wartend`,
        `${num(pool.total)} of ${num(pool.size)} open · ${num(pool.idle)} idle · ${num(pool.waiting)} waiting`,
      ),
    ]);
  if (db.timeouts)
    rows.push([
      t("Zeitlimits", "Timeouts"),
      t(
        `Anweisung ${ms(db.timeouts.statementMs)} · Sperre ${ms(db.timeouts.lockMs)} · offene Transaktion ${ms(db.timeouts.idleInTransactionMs)}`,
        `statement ${ms(db.timeouts.statementMs)} · lock ${ms(db.timeouts.lockMs)} · idle transaction ${ms(db.timeouts.idleInTransactionMs)}`,
      ),
    ]);
  rows.push([
    "Redis",
    s.redis ? (
      <>
        {s.redis.host}
        {s.redis.version ? ` · ${s.redis.version}` : ""} {state(s.redis.check, "")}
        <small className="muted">
          {" "}
          {t(`${num(s.redis.published)} gesendet · ${num(s.redis.received)} empfangen`, `${num(s.redis.published)} sent · ${num(s.redis.received)} received`)}
          {s.redis.failed ? t(` · ${num(s.redis.failed)} fehlgeschlagen`, ` · ${num(s.redis.failed)} failed`) : ""}
        </small>
      </>
    ) : (
      <StatusBadge tone="off">{t("nicht verwendet", "not used")}</StatusBadge>
    ),
  ]);
  rows.push([
    t("Objektspeicher", "Object storage"),
    s.objectStorage.configured ? (
      <>
        {s.objectStorage.host} · {s.objectStorage.bucket} {s.objectStorage.check && state(s.objectStorage.check, "")}
        {s.objectStorage.retrying && <StatusBadge tone="warn">{t("Wiederholung", "retrying")}</StatusBadge>}
      </>
    ) : (
      <StatusBadge tone="off">{t("nicht eingerichtet", "not set up")}</StatusBadge>
    ),
  ]);
  rows.push([
    t("Leitende Instanz", "Leader"),
    s.mode === "single" ? (
      t("diese (einzige) Instanz", "this (only) instance")
    ) : s.leader.id ? (
      <>
        {s.leader.id} {s.leader.self && <StatusBadge tone="ok">{t("diese Instanz", "this instance")}</StatusBadge>}
        {s.leader.since ? <small className="muted"> {t(`seit ${dateTime(s.leader.since)}`, `since ${dateTime(s.leader.since)}`)}</small> : null}
      </>
    ) : (
      <StatusBadge tone="warn" title={s.leader.error || undefined}>
        {t("wird gewählt", "being elected")}
      </StatusBadge>
    ),
  ]);
  rows.push([
    t("Gemeinsame Warteschlangen", "Shared queues"),
    // Wraps, so that the label keeps its room.
    <span key="queues" className="inline-block max-w-56">
      {t(
        `Dateien ${num(q.storageDue)} fällig, ${num(q.storageInFlight)} in Arbeit · E-Mail ${num(q.mailDue)} · Push ${num(q.pushDue)} · Webhooks ${num(q.webhooksDue)} · Chat-Apps ${num(q.messengersDue)}`,
        `files ${num(q.storageDue)} due, ${num(q.storageInFlight)} in progress · mail ${num(q.mailDue)} · push ${num(q.pushDue)} · webhooks ${num(q.webhooksDue)} · chat apps ${num(q.messengersDue)}`,
      )}
    </span>,
  ]);
  return (
    <SettingGroup
      id="system"
      title={t("System", "System")}
      description={t(
        "Wie diese Installation läuft: ein Container oder mehrere Instanzen (Cluster) mit gemeinsamer Datenbank, Redis und Objektspeicher.",
        "How this installation runs: one container, or several instances (cluster) sharing the database, Redis and object storage.",
      )}
    >
      {rows.map(([label, value]) => (
        <SettingRow key={label} label={label}>
          <span className="text-monitoring-value text-right tabular-nums admin-table-narrow:text-left">{value}</span>
        </SettingRow>
      ))}
      {s.mode === "cluster" && (
        <AdminTableFrame>
          {s.instancesError && <p className="selectable wrap-anywhere text-danger">{s.instancesError}</p>}
          <ResponsiveTable<SystemOverview["instances"][number]>
            label={t("Instanzen", "Instances")}
            rows={s.instances}
            rowKey={(i) => i.id}
            columns={[
              { key: "id", header: t("Instanz", "Instance"), primary: true, render: (i) => (i.id === s.instance ? t(`${i.id} (diese)`, `${i.id} (this one)`) : i.id) },
              {
                key: "state",
                header: t("Status", "Status"),
                render: (i) => (
                  <StatusBadge tone={i.ready ? "ok" : "warn"}>
                    {i.leader ? t("leitend", "leader") : i.ready ? t("bereit", "ready") : t("fährt herunter", "stopping")}
                  </StatusBadge>
                ),
              },
              {
                key: "pool",
                header: t("Verbindungen", "Connections"),
                render: (i) => (i.pool ? t(`${num(i.pool.total - i.pool.idle)} belegt · ${num(i.pool.waiting)} wartend`, `${num(i.pool.total - i.pool.idle)} busy · ${num(i.pool.waiting)} waiting`) : "–"),
              },
              { key: "memory", header: t("Speicher", "Memory"), hideOnPhone: true, render: (i) => (i.rssMb ? `${num(i.rssMb)} MB` : "–") },
              { key: "seen", header: t("Zuletzt gemeldet", "Last heartbeat"), render: (i) => ago(i.seenAt, t) },
            ]}
          />
        </AdminTableFrame>
      )}
    </SettingGroup>
  );
}

// The rest of the former "Betriebsmetriken": contents and settings that
// no chart shows (sizes and health are above).
function InstanceNumbers() {
  const t = useT();
  const { data } = useAdminData();
  if (!data) return null;
  const m = data.metrics;
  const rows: [string, string][] = [
    [
      t("Seiten", "Pages"),
      m.journalDays
        ? t(
            `${num(m.pages - m.journalDays)} Seiten · ${num(m.journalDays)} Journaltage aktiv · ${num(m.trashedPages)} im Papierkorb`,
            `${num(m.pages - m.journalDays)} pages · ${num(m.journalDays)} journal days active · ${num(m.trashedPages)} in trash`,
          )
        : t(`${num(m.pages)} aktiv · ${num(m.trashedPages)} im Papierkorb`, `${num(m.pages)} active · ${num(m.trashedPages)} in trash`),
    ],
    [t("Datensätze", "Records"), num(m.rows)],
    [t("Versionen", "Versions"), (m.retentionDays ? t(`${num(m.snapshots)} · Aufbewahrung ${m.retentionDays} Tage`, `${num(m.snapshots)} · kept ${m.retentionDays} days`) : t(`${num(m.snapshots)} · Aufbewahrung unbegrenzt`, `${num(m.snapshots)} · kept forever`))],
    [t("Erinnerungen", "Reminders"), num(m.reminders)],
    [
      t("Demos", "Demos"),
      t(`${num(m.demosActive)} laufen · ${num(m.demosStarted)} insgesamt gestartet`, `${num(m.demosActive)} running · ${num(m.demosStarted)} started in total`) + (data.settings.publicDemo ? "" : t(" · ausgeschaltet", " · switched off")),
    ],
    [t("Standardkontingent", "Default quota"), m.defaultQuotaMb ? t(`${num(m.defaultQuotaMb)} MB je Arbeitsbereich`, `${num(m.defaultQuotaMb)} MB per workspace`) : t("unbegrenzt", "unlimited")],
    [t("Laufzeit", "Uptime"), `${uptime(m.uptimeSeconds, t)} · Node ${m.node}`],
  ];
  return (
    <SettingGroup id="instance" title={t("Instanz in Zahlen", "Instance in numbers")}>
      {rows.map(([label, value]) => (
        <SettingRow key={label} label={label}>
          <span className="text-monitoring-value text-right tabular-nums admin-table-narrow:text-left">{value}</span>
        </SettingRow>
      ))}
    </SettingGroup>
  );
}

function Statistics({ d, onChange }: { d: MonitoringOperationsTab; onChange: () => void }) {
  const t = useT();
  const { onError } = useAdmin();
  const [status, run] = useSaveState();
  const [enabled, setEnabled] = useState(d.collecting.enabled);
  const [previous, setPrevious] = useState(d.collecting.enabled);
  if (previous !== d.collecting.enabled) {
    setPrevious(d.collecting.enabled);
    setEnabled(d.collecting.enabled);
  }
  return (
    <>
      <SettingGroup
        id="metrics"
        title={t("Statistik", "Statistics")}
        description={t(
          `K-Note zählt Anfragen, Fehler und Antwortzeiten je Minute, aktive Personen je Stunde, Speicher je Tag und KI-Tokens je Funktion – nur Zahlen, keine Adressen, Pfade oder Namen. Minuten bleiben ${d.keep.minuteHours} Stunden, Stunden ${d.keep.hourDays} Tage, Tage ${d.keep.days} Tage.`,
          `K-Note counts requests, errors and response times per minute, active people per hour, storage per day and AI tokens per feature – numbers only, no addresses, paths or names. Minutes are kept ${d.keep.minuteHours} hours, hours ${d.keep.hourDays} days, days ${d.keep.days} days.`,
        )}
      >
        <SettingRow
          label={t("Nutzungsstatistik erfassen", "Collect usage statistics")}
          description={
            d.collecting.locked
              ? t("Mit FLOWPLAN_METRICS=off in der Umgebung ausgeschaltet.", "Switched off with FLOWPLAN_METRICS=off in the environment.")
              : d.collecting.since
                ? t(`Erfasst seit ${dateTime(d.collecting.since)}.`, `Collected since ${dateTime(d.collecting.since)}.`)
                : t("Noch nichts erfasst.", "Nothing collected yet.")
          }
        >
          <SaveState status={status} />
          <Switch
            checked={enabled}
            disabled={d.collecting.locked}
            label={t("Nutzungsstatistik erfassen", "Collect usage statistics")}
            onChange={(on) => {
              setEnabled(on);
              return run(async () => {
                try {
                  await api("/api/admin/monitoring", { action: "metrics.save", enabled: on });
                  onChange();
                } catch (e) {
                  setEnabled(!on);
                  throw e;
                }
              });
            }}
          />
        </SettingRow>
      </SettingGroup>
      <DangerZone id="metrics-clear" title={t("Statistik löschen", "Delete statistics")} description={t("Entfernt alle gezählten Anfragen, aktiven Personen, Speicherstände, KI-Tokens und erfolgreichen Anmeldungen. Abgewiesene Anfragen bleiben.", "Removes all counted requests, active people, storage history, AI tokens and successful sign-ins. Refused requests stay.")}>
        <SettingRow label={t("Gesammelte Statistik", "Collected statistics")} description={t("Lässt sich nicht rückgängig machen.", "Cannot be undone.")}>
          <button
            type="button"
            className="button danger"
            onClick={async () => {
              if (!(await confirmDanger(t("Die gesamte Statistik löschen?", "Delete all statistics?"), t("Löschen", "Delete")))) return;
              try {
                await api("/api/admin/monitoring", { action: "metrics.clear" });
                onChange();
              } catch (e) {
                onError(errorMessage(e) ?? "");
              }
            }}
          >
            {t("Statistik löschen", "Delete statistics")}
          </button>
        </SettingRow>
      </DangerZone>
    </>
  );
}
