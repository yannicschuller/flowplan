"use client";
// Administration → Überwachung → Übersicht (#settings/instance/monitoring,
// …/overview; /api/admin/monitoring?view=overview): what needs attention
// first – the warnings, the health of each part, five key figures (each
// leads to its tab), the recommendations, the latest events and the quick
// actions. Loaded only while this tab is open (monitoring.tsx).
import { errorMessage } from "@/modules/platform/error-message";
import { monitoringNote, monitoringWarning, noteText } from "./monitoring-note";
import { useState } from "react";
import dynamic from "@/modules/ui/ui/lazy-view";
import {
  ArrowClockwise,
  ArrowCircleUp,
  ArrowRight,
  BellRinging,
  CheckCircle,
  CloudArrowUp,
  Database,
  DownloadSimple,
  EnvelopeSimple,
  FolderSimple,
  Gear,
  Info,
  Megaphone,
  PaperPlaneTilt,
  Sparkle,
  VideoCamera,
  WarningCircle,
} from "@phosphor-icons/react";
import type { MonitoringOverviewTab } from "@/modules/admin-console/admin-monitoring";
import type { SystemOverview } from "@/modules/admin/cluster/system";
import { settingsHash } from "@/modules/settings-kit/settings-sections";
import { ConfirmButton } from "@/modules/ui/ui/confirm-button";
import { useT } from "@/modules/i18n/ui/i18n";
import { api } from "@/modules/ui/ui/ui";
import { EmptyState } from "@/modules/ui/ui/form-primitives";
import { useAdmin } from "../admin-context";
import { HealthTiles, type HealthTile } from "./monitoring-health";
import { useLive } from "./use-live";
import { ago, bytes, dateTime, ms, num, percent, uptime } from "./monitoring-format";
import { pushTile, relayHost } from "./push-format";
import { Kpis } from "./monitoring-kpis";
import { ActiveWarnings } from "./monitoring-warnings";
import { Recommendations } from "./monitoring-advice";
import { useDocs } from "./parts";
import { EventList } from "./monitoring-event-list";
import { Card, Grid, monitoringLabel, TabFrame, TONE_WORD, useOps, workerName, type Ops } from "./monitoring-parts";

export default function OverviewTab() {
  const t = useT();
  const live = useLive<MonitoringOverviewTab>("/api/admin/monitoring?view=overview");
  const ops = useOps(false);
  const { reload } = live;
  return (
    <TabFrame live={live}>
      {(d) => (
        <>
          {!d.collecting.enabled && (
            <p className={monitoringNote}>
              <Info size={16} aria-hidden />
              {t("Die Nutzungsstatistik ist ausgeschaltet – Anfragen, aktive Personen und KI-Tokens werden nicht gezählt.", "Usage statistics are switched off – requests, active people and AI tokens are not counted.")}{" "}
              <a href="#settings/instance/monitoring/metrics">{t("Statistik", "Statistics")}</a>
            </p>
          )}
          <SecondInstanceWarning s={d.system} />
          {litestreamNeedsWarning(d.system) && <LitestreamWarning s={d.system} reload={reload} />}
          {d.warnings.length > 0 && <ActiveWarnings active={d.warnings} />}
          <Health d={d} />
          <Kpis d={d} />
          <Grid>
            <Recommendations data={d.advice} onChange={reload} />
            <RecentEvents d={d} />
            <Actions d={d} ops={ops} reload={reload} />
          </Grid>
        </>
      )}
    </TabFrame>
  );
}

/* ---------- Latest events ---------- */

// The newest events; all of them, with their filter, are under
// Fehler & Sicherheit.
function RecentEvents({ d }: { d: MonitoringOverviewTab }) {
  const t = useT();
  return (
    <Card
      id="recent"
      title={t("Neueste Ereignisse", "Recent events")}
      description={t("Fehler, Warnungen und Wartung – die neuesten zuerst.", "Errors, warnings and maintenance – newest first.")}
      actions={
        <a className="button compact" href="#settings/instance/monitoring/events">
          {t("Alle Ereignisse", "All events")} <ArrowRight size={14} aria-hidden />
        </a>
      }
    >
      {d.events.length ? <EventList events={d.events} /> : <EmptyState icon={<CheckCircle size={20} />} title={t("Keine Ereignisse.", "No events.")} />}
    </Card>
  );
}

/* ---------- Health ---------- */

function Health({ d }: { d: MonitoringOverviewTab }) {
  const t = useT();
  const h = d.health;
  const diskShare = h.uploads.disk ? 1 - h.uploads.disk.free / h.uploads.disk.total : null;
  const aiName = h.ai.provider ? monitoringLabel({ ollama: "Ollama", openai: t("OpenAI-kompatibel", "OpenAI-compatible"), anthropic: "Anthropic", gemini: "Gemini" }, h.ai.provider) || h.ai.provider : "";
  const backupStale = h.backup.lastAt !== null && Date.now() - h.backup.lastAt > (h.backup.hourly ? 3 : 36) * 3_600_000;
  const tiles: HealthTile[] = [
    {
      key: "database",
      title: t("Datenbank", "Database"),
      tone: h.database.ok ? "ok" : "error",
      detail: h.database.ok ? bytes(h.database.bytes) : t("nicht erreichbar", "not reachable"),
      href: settingsHash({ area: "admin", section: "storage" }),
      icon: Database,
    },
    {
      key: "uploads",
      title: t("Dateispeicher", "File storage"),
      tone: !h.uploads.ok ? "error" : diskShare !== null && diskShare >= 0.9 ? "warn" : "ok",
      detail: !h.uploads.ok
        ? t("nicht beschreibbar", "not writable")
        : [bytes(h.uploads.bytes), diskShare !== null ? t(`Datenträger ${percent(diskShare)} belegt`, `disk ${percent(diskShare)} used`) : t(`${num(h.uploads.files)} Dateien`, `${num(h.uploads.files)} files`)].join(" · "),
      href: settingsHash({ area: "admin", section: "storage" }),
      icon: FolderSimple,
    },
    {
      key: "s3",
      title: t("S3-Spiegel", "S3 mirror"),
      tone: !h.s3 ? "off" : h.s3.failing ? "error" : "ok",
      detail: !h.s3 ? t("nicht eingerichtet", "not set up") : h.s3.failing ? t(`meldet Fehler · ${num(h.s3.pending)} ausstehend`, `reports errors · ${num(h.s3.pending)} pending`) : h.s3.pending ? t(`${num(h.s3.pending)} ausstehend`, `${num(h.s3.pending)} pending`) : t("auf dem Stand", "up to date"),
      href: settingsHash({ area: "admin", section: "storage" }),
      icon: CloudArrowUp,
    },
    {
      key: "backup",
      title: t("Sicherung", "Backup"),
      tone: h.backup.error ? "error" : !h.backup.enabled || backupStale ? "warn" : h.backup.lastAt ? "ok" : "info",
      detail: h.backup.error
        ? h.backup.error
        : !h.backup.enabled
          ? t("geplante Sicherung aus", "scheduled backup off")
          : h.backup.lastAt
            ? (h.backup.target === "s3" ? t(`letzte Sicherung ${ago(h.backup.lastAt, t)} · S3`, `last backup ${ago(h.backup.lastAt, t)} · S3`) : t(`letzte Sicherung ${ago(h.backup.lastAt, t)} · lokal`, `last backup ${ago(h.backup.lastAt, t)} · local`))
            : t("noch keine Sicherung", "no backup yet"),
      href: settingsHash({ area: "admin", section: "storage" }),
      icon: ArrowClockwise,
    },
    {
      key: "mail",
      title: t("E-Mail", "E-mail"),
      tone: !h.mail.configured ? "warn" : h.mail.failed ? "error" : "ok",
      detail: !h.mail.configured ? t("kein SMTP eingerichtet", "no SMTP set up") : h.mail.failed ? t(`${num(h.mail.failed)} aufgegeben`, `${num(h.mail.failed)} given up`) : t(`${num(h.mail.pending)} in der Warteschlange`, `${num(h.mail.pending)} queued`),
      href: settingsHash({ area: "admin", section: "mail" }),
      icon: EnvelopeSimple,
    },
    {
      key: "ai",
      title: t("KI-Anbieter", "AI provider"),
      tone: !h.ai.enabled ? "off" : !h.ai.configured ? "warn" : !h.ai.ping ? "info" : h.ai.ping.ok ? "ok" : "error",
      detail: !h.ai.enabled
        ? t("ausgeschaltet", "switched off")
        : !h.ai.configured
          ? t("kein Anbieter der Instanz", "no instance provider")
          : !h.ai.ping
            ? t(`${aiName} · wird geprüft`, `${aiName} · checking`)
            : h.ai.ping.ok
              ? `${aiName} · ${ms(h.ai.ping.ms)}`
              : `${aiName} · ${h.ai.ping.error || t("nicht erreichbar", "not reachable")}`,
      href: settingsHash({ area: "admin", section: "ai" }),
      icon: Sparkle,
    },
    {
      key: "push",
      title: t("Push-Relay", "Push relay"),
      ...(() => {
        const p = pushTile(h.push, t);
        return { tone: p.tone, detail: h.push.enabled ? `${relayHost(h.push.url)} · ${p.badge}` : p.badge };
      })(),
      href: settingsHash({ area: "admin", section: "push" }),
      icon: BellRinging,
    },
    // The media server of calls (#954), once configured.
    ...(h.mediaServer?.configured
      ? [
          {
            key: "media",
            title: t("Medienserver", "Media server"),
            tone: h.mediaServer.reachable ? "ok" : "error",
            detail: h.mediaServer.reachable
              ? [h.mediaServer.host, h.mediaServer.version ? `v${h.mediaServer.version}` : null, t(`${num(h.mediaServer.rooms ?? 0)} Räume`, `${num(h.mediaServer.rooms ?? 0)} rooms`), h.mediaServer.recording ? t("Aufzeichnung an", "recording on") : null].filter(Boolean).join(" · ")
              : `${h.mediaServer.host} · ${h.mediaServer.error || t("nicht erreichbar", "not reachable")}`,
            href: settingsHash({ area: "admin", section: "general" }),
            icon: VideoCamera,
          } satisfies HealthTile,
        ]
      : []),
    {
      key: "workers",
      title: t("Hintergrunddienste", "Background workers"),
      tone: h.workers.failing.length ? "error" : "ok",
      detail: h.workers.failing.length ? h.workers.failing.map((k) => workerName(k, t)).join(", ") : t(`${num(h.workers.active)} aktiv, ohne Fehler`, `${num(h.workers.active)} active, no errors`),
      href: "#settings/instance/monitoring/workers",
      icon: Gear,
    },
    {
      key: "update",
      title: t("Aktualisierung", "Update"),
      tone: h.update.latest ? "info" : "ok",
      detail: h.update.latest ? t(`${h.update.latest} verfügbar · läuft ${h.update.version || "?"}`, `${h.update.latest} available · running ${h.update.version || "?"}`) : (h.update.version ? t(`v${h.update.version} · läuft seit ${uptime(h.uptimeSeconds, t)}`, `v${h.update.version} · running for ${uptime(h.uptimeSeconds, t)}`) : t(`Version · läuft seit ${uptime(h.uptimeSeconds, t)}`, `Version · running for ${uptime(h.uptimeSeconds, t)}`)),
      href: settingsHash({ area: "admin", section: "general" }),
      icon: ArrowCircleUp,
    },
  ];
  return <HealthTiles label={t("Zustand", "Health")} tiles={tiles} word={(tone) => TONE_WORD(tone, t)} />;
}

/* ---------- Quick actions ---------- */

function Actions({ d, ops, reload }: { d: MonitoringOverviewTab; ops: Ops; reload: () => void }) {
  const t = useT();
  const { onError } = useAdmin();
  const [busy, setBusy] = useState("");
  const act = async <Result,>(key: string, fn: () => Promise<Result>) => {
    setBusy(key);
    try {
      await fn();
      return true;
    } catch (e) {
      onError(errorMessage(e) ?? "");
      return false;
    } finally {
      setBusy("");
      reload();
    }
  };
  return (
    <Card id="actions" wide title={t("Schnellzugriff", "Quick actions")} description={t("Häufige Handgriffe bei einer Störung.", "Common steps when something is wrong.")}>
      <div className="mon-actions display-grid grid-cols-2 gap-2 mb-1.5 health-compact:grid-cols-1">
        <ConfirmButton className="button justify-start text-foreground" disabled={!!busy} icon={<ArrowClockwise size={16} aria-hidden />} done={t("Gesichert", "Backed up")} onClick={() => act("backup", () => api("/api/admin/backup-run", {}))}>
          {t("Jetzt sichern", "Back up now")}
        </ConfirmButton>
        {d.health.ai.configured && (
          <ConfirmButton className="button justify-start text-foreground" disabled={!!busy} icon={<Sparkle size={16} aria-hidden />} done={t("Geprüft", "Checked||verified")} onClick={() => act("ai", () => api("/api/admin/monitoring", { action: "ai.ping" }))}>
            {t("KI-Anbieter prüfen", "Check AI provider")}
          </ConfirmButton>
        )}
        {(ops.data ? !!ops.data.alerts.url : d.alertsConfigured) && (
          <>
            <ConfirmButton className="button justify-start text-foreground" disabled={!!busy || ops.busy} icon={<WarningCircle size={16} aria-hidden />} done={t("Geprüft", "Checked||verified")} onClick={() => ops.send({ action: "alerts.check" })}>
              {t("Warnungen prüfen", "Check alerts")}
            </ConfirmButton>
            <ConfirmButton className="button justify-start text-foreground" disabled={!!busy || ops.busy} icon={<PaperPlaneTilt size={16} aria-hidden />} done={t("Gesendet", "Sent")} onClick={() => ops.send({ action: "alerts.test" })}>
              {t("Testwarnung senden", "Send test alert")}
            </ConfirmButton>
          </>
        )}
        <a className="button justify-start text-foreground" href={settingsHash({ area: "admin", section: "maintenance" })}>
          <Megaphone size={16} aria-hidden />
          {t("Wartungshinweis", "Maintenance notice")}
        </a>
        <a className="button justify-start text-foreground" href="/api/admin/operations?export=audit&format=csv" download>
          <DownloadSimple size={16} aria-hidden />
          {t("Protokoll (CSV)", "Log (CSV)")}
        </a>
      </div>
      {ops.note && (
        <p className="muted" role="status">
          {ops.note}
        </p>
      )}
    </Card>
  );
}

/* ---------- Warnings ---------- */

// The stuck Litestream replica's warning (monitoring-litestream.tsx): its
// code loads only while there is something to show – rarely.
const LitestreamWarning = dynamic(() => import("./monitoring-litestream").then((m) => m.LitestreamWarning), { ssr: false });
const litestreamNeedsWarning = (s: SystemOverview) =>
  !!s.litestream?.active && (!!s.litestream.incident || s.litestream.marker === "remote" || (!!s.litestream.memory && s.litestream.memory.verdict !== "normal"));

// PostgreSQL without cluster mode, and another instance on the same
// database (modules/platform/cluster/single-instance.ts): stays until only one runs.
// SQLite: a second container on the same data folder waits for its lock
// (modules/platform/cluster/data-dir-lock.ts) – shown on both containers.
function SecondInstanceWarning({ s }: { s: SystemOverview }) {
  const t = useT();
  const docs = useDocs();
  const waiting = s.waitingContainer;
  if (waiting) {
    const host = waiting.host || "?";
    const since = dateTime(waiting.since);
    return (
      <p className={monitoringWarning} role="alert">
        <WarningCircle size={16} aria-hidden />
        <span className={noteText}>
          {waiting.self
            ? t(
                `Dieser Container (${host}) wartet seit ${since} auf das Datenverzeichnis: Ein anderer K-Note-Container nutzt dieselbe SQLite-Datenbank.`,
                `This container (${host}) has been waiting for the data folder since ${since}: another K-Note container uses the same SQLite database.`,
              )
            : t(
                `Ein zweiter K-Note-Container (${host}) nutzt seit ${since} dasselbe Datenverzeichnis und wartet darauf, dass dieser Container beendet wird.`,
                `A second K-Note container (${host}) has been using the same data folder since ${since} and waits for this container to stop.`,
              )}{" "}
          {waiting.litestream
            ? t(
                "Die Litestream-Replikation des wartenden Containers startet erst, wenn der andere beendet ist.",
                "The waiting container's Litestream replication starts only once the other one has stopped.",
              )
            : t("Die Warnung endet, sobald nur noch ein Container läuft.", "The warning ends once only one container runs.")}{" "}
          {t(
            "Zwei Container auf derselben SQLite-Datenbank dürfen sich nicht überschneiden: Rolle Updates ohne Überlappung aus (erst stoppen, dann starten) und starte nie zwei Container auf demselben Volume.",
            "Two containers on the same SQLite database must not overlap: roll out updates without overlap (stop first, then start) and never run two containers on the same volume.",
          )}{" "}
          <a href={docs("coolify-and-proxy", "sqlite-ohne-ueberlappung-ausrollen", "roll-out-sqlite-without-overlap")} target="_blank" rel="noreferrer">
            {t("Ohne Überlappung ausrollen", "Roll out without overlap")}
          </a>
        </span>
      </p>
    );
  }
  if (!s.secondInstances.length) return null;
  const names = s.secondInstances.map((i) => (i.host && i.host !== i.instance ? `${i.instance} (${i.host})` : i.instance)).join(", ");
  const since = Math.min(...s.secondInstances.map((i) => i.since));
  return (
    <p className={monitoringWarning} role="alert">
      <WarningCircle size={16} aria-hidden />
      <span className={noteText}>
        {t(
          `Eine zweite K-Note-Instanz läuft ohne Cluster-Modus gegen dieselbe Datenbank (${names}, seit ${dateTime(since)}). Geplante Aufgaben wie Erinnerungen, Zusammenfassungen, Sicherungen und Workflows laufen dann doppelt, und Live-Änderungen erreichen die andere Instanz nicht. Schalte auf allen Instanzen den Cluster-Modus ein (FLOWPLAN_CLUSTER=1 mit Redis und S3) oder beende eine der Instanzen. Während eines Neustarts im laufenden Betrieb ist das kurz normal.`,
          `A second K-Note instance is running against the same database without cluster mode (${names}, since ${dateTime(since)}). Timed jobs such as reminders, digests, backups and workflows then run twice, and live changes do not reach the other instance. Switch cluster mode on for every instance (FLOWPLAN_CLUSTER=1 with Redis and S3) or stop one of the instances. During a rolling restart this is normal for a moment.`,
        )}{" "}
        <a href={docs("cluster")} target="_blank" rel="noreferrer">
          {t("Cluster-Modus", "Cluster mode")}
        </a>
      </span>
    </p>
  );
}
