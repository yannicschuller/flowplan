"use client";
// Administration → Überwachung → Übersicht (#settings/instance/monitoring,
// …/overview; /api/admin/monitoring?view=overview): what needs attention
// first – the warnings, the health of each part, five key figures (each
// leads to its tab), the recommendations, the latest events and the quick
// actions. Loaded only while this tab is open (monitoring.tsx).
import { useState, type ReactNode } from "react";
import { loadView } from "../../load-view";
import dynamic from "next/dynamic";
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
  HardDrives,
  Info,
  Megaphone,
  PaperPlaneTilt,
  Sparkle,
  TrendDown,
  TrendUp,
  Users,
  VideoCamera,
  WarningCircle,
  type Icon,
} from "@phosphor-icons/react";
import type { MonitoringOverviewTab } from "@/lib/admin-monitoring";
import type { SystemOverview } from "@/lib/cluster/system";
import { settingsHash } from "@/lib/settings-sections";
import { ConfirmButton } from "../../confirm-button";
import { useT } from "../../i18n";
import { api } from "../../ui";
import { Sparkline } from "../../sparkline";
import { EmptyState, type Tone } from "../../settings-ui";
import { useAdmin } from "../admin-context";
import { useLive } from "./use-live";
import { ago, bytes, compact, dateTime, dayAt, ms, num, percent, uptime } from "./monitoring-format";
import { pushTile, relayHost } from "./push-format";
import { ActiveWarnings } from "./monitoring-warnings";
import { Recommendations } from "./monitoring-advice";
import { useDocs } from "./parts";
import { backupNow } from "./backup-now";
import { Card, EventList, Grid, ShareBar, sum, TabFrame, TONE_ICON, TONE_WORD, useOps, workerName, type Ops } from "./monitoring-parts";
import { counted } from "@/lib/counted";

export default function OverviewTab() {
  const t = useT();
  const live = useLive<MonitoringOverviewTab>("/api/admin/monitoring?view=overview");
  const ops = useOps(false);
  const reload = () => void live.reload();
  return (
    <TabFrame live={live}>
      {(d) => (
        <>
          {!d.collecting.enabled && (
            <p className="mon-note">
              <Info size={16} aria-hidden />
              <span>
                {t("Die Nutzungsstatistik ist ausgeschaltet – Anfragen, aktive Personen und KI-Tokens werden nicht gezählt.", "Usage statistics are switched off – requests, active people and AI tokens are not counted.")}{" "}
                <a href="#settings/instance/monitoring/metrics">{t("Statistik", "Statistics")}</a>
              </span>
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
  const aiName = h.ai.provider ? ({ ollama: "Ollama", openai: t("OpenAI-kompatibel", "OpenAI-compatible"), anthropic: "Anthropic", gemini: "Gemini" } as Record<string, string>)[h.ai.provider] || h.ai.provider : "";
  const backupStale = h.backup.lastAt !== null && Date.now() - h.backup.lastAt > (h.backup.hourly ? 3 : 36) * 3_600_000;
  const tiles: { key: string; title: string; tone: Tone; detail: string; href: string; icon: Icon }[] = [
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
        : [bytes(h.uploads.bytes), diskShare !== null ? t(`Datenträger ${percent(diskShare)} belegt`, `disk ${percent(diskShare)} used`) : counted(t, "files", h.uploads.files)].join(" · "),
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
            tone: (h.mediaServer.reachable ? "ok" : "error") as Tone,
            detail: h.mediaServer.reachable
              ? [h.mediaServer.host, h.mediaServer.version ? `v${h.mediaServer.version}` : null, h.mediaServer.rooms === 1 ? t("1 Raum", "1 room") : t(`${num(h.mediaServer.rooms ?? 0)} Räume`, `${num(h.mediaServer.rooms ?? 0)} rooms`), h.mediaServer.recording ? t("Aufzeichnung an", "recording on") : null].filter(Boolean).join(" · ")
              : `${h.mediaServer.host} · ${h.mediaServer.error || t("nicht erreichbar", "not reachable")}`,
            href: settingsHash({ area: "admin", section: "general" }),
            icon: VideoCamera,
          },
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
  return (
    <section id="health" className="mon-health" aria-label={t("Zustand", "Health")}>
      <h2 className="sr-only">{t("Zustand", "Health")}</h2>
      <ul>
        {tiles.map((tile) => {
          const ToneIcon = TONE_ICON[tile.tone];
          return (
            <li key={tile.key}>
              <a className={`mon-health-tile ${tile.tone}`} href={tile.href}>
                <span className="mon-health-icon" aria-hidden>
                  {tile.tone === "ok" || tile.tone === "off" ? <tile.icon size={18} /> : <ToneIcon size={18} weight="bold" />}
                </span>
                <span className="mon-health-text">
                  <strong>
                    {tile.title}
                    <span className="sr-only">: {TONE_WORD(tile.tone, t)}</span>
                  </strong>
                  <small>{tile.detail}</small>
                </span>
              </a>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/* ---------- KPIs ---------- */

// Five tiles: the value, a change against the period before where the data
// has one (no comparison is invented: deliveries are kept only 7 days, the
// people of a past day are not stored), and a small trend or meter. Each
// tile links to its card below; the trends are there as a table too.
function Kpis({ d }: { d: MonitoringOverviewTab }) {
  const t = useT();
  const k = d.kpis;
  const on = d.collecting.enabled;
  const since = d.collecting.since;
  const disk = d.storage.disk;
  const diskShare = disk ? 1 - disk.free / disk.total : null;
  const [storageValue, storageUnit] = splitUnit(bytes(d.storage.total));
  const delivered = d.deliveries.days.map((x) => x.webhooks + x.push + x.mail);
  const tokens = d.ai.days.map((x) => x.tokensIn + x.tokensOut);
  const tokensTotal = tokens.reduce((a, n) => a + n, 0);
  // This week against the week before – only when both were counted.
  const tokensDelta = since !== null && d.ai.days.length === 14 && since <= dayAt(d.ai.days[0].day) - 12 * 3_600_000 ? sum(tokens.slice(7)) - sum(tokens.slice(0, 7)) : null;
  const e = d.errorsDay;
  const errorsDelta = e.previous ? e.errors - e.previous.errors : null;
  const sign = (n: number) => (n > 0 ? "+" : n < 0 ? "−" : "±");
  return (
    <div className="mon-kpis-frame">
      <div className="mon-kpis" id="kpis" role="group" aria-label={t("Kennzahlen", "Key figures")}>
        <KpiTile
          href="#settings/instance/monitoring/people"
          icon={Users}
          label={t("Aktiv 24 Std.", "Active 24 h")}
          value={num(k.active24h)}
          unit={k.active24h === 1 ? t("Person", "person") : t("Personen", "people")}
          note={t(`${num(k.activeNow)} gerade aktiv · ${num(k.activeToday)} seit Mitternacht`, `${num(k.activeNow)} active now · ${num(k.activeToday)} since midnight`)}
        >
          <Sparkline values={d.active.slice(-24).map((p) => p.people)} label={t("Aktive Personen je Stunde, 24 Std.", "Active people per hour, 24 h")} height={26} />
        </KpiTile>
        <KpiTile
          href="#settings/instance/monitoring/storage"
          icon={HardDrives}
          label={t("Speicher", "Storage")}
          value={storageValue}
          unit={storageUnit}
          delta={
            d.storage.weekDelta === null ? undefined : (
              <Delta direction={d.storage.weekDelta > 0 ? "up" : d.storage.weekDelta < 0 ? "down" : "same"}>
                {t(`${d.storage.weekDelta >= 0 ? "+" : "−"}${bytes(Math.abs(d.storage.weekDelta))} in 7 Tagen`, `${d.storage.weekDelta >= 0 ? "+" : "−"}${bytes(Math.abs(d.storage.weekDelta))} in 7 days`)}
              </Delta>
            )
          }
          note={diskShare === null ? undefined : <span className={diskShare >= 0.9 ? "mon-kpi-bad" : undefined}>{t(`Datenträger ${percent(diskShare)} belegt`, `disk ${percent(diskShare)} used`)}</span>}
        >
          {diskShare !== null ? (
            <ShareBar share={diskShare} className={`mon-kpi-meter${diskShare >= 0.9 ? " bad" : ""}`} />
          ) : (
            <Sparkline values={d.storage.trend.map((p) => p.bytes)} label={t("Speicher je Tag, 30 Tage", "Storage per day, 30 days")} height={26} />
          )}
        </KpiTile>
        <KpiTile
          href="#settings/instance/monitoring/deliveries"
          icon={PaperPlaneTilt}
          label={t("Zustellungen 7 Tage", "Deliveries 7 days")}
          value={num(sum(delivered))}
          note={<span className={d.deliveries.failed ? "mon-kpi-bad" : undefined}>{t(`${num(d.deliveries.failed)} aufgegeben`, `${num(d.deliveries.failed)} given up`)}</span>}
        >
          <Sparkline values={delivered} label={t("Zustellungen je Tag, 7 Tage", "Deliveries per day, 7 days")} height={26} />
        </KpiTile>
        <KpiTile
          href="#settings/instance/monitoring/ai"
          icon={Sparkle}
          label={t("KI-Tokens 14 Tage", "AI tokens 14 days")}
          value={compact(tokensTotal)}
          delta={
            tokensDelta === null ? undefined : (
              <Delta direction={tokensDelta > 0 ? "up" : tokensDelta < 0 ? "down" : "same"} title={t("Letzte 7 Tage im Vergleich zu den 7 Tagen davor", "Last 7 days compared with the 7 days before")}>
                {t(`${sign(tokensDelta)}${compact(Math.abs(tokensDelta))} zur Vorwoche`, `${sign(tokensDelta)}${compact(Math.abs(tokensDelta))} vs. last week`)}
              </Delta>
            )
          }
          note={!d.health.ai.enabled ? t("KI ausgeschaltet", "AI switched off") : counted(t, "requests", sum(d.ai.days.map((x) => x.requests)))}
        >
          <Sparkline values={tokens} label={t("KI-Tokens je Tag, 14 Tage", "AI tokens per day, 14 days")} height={26} />
        </KpiTile>
        <KpiTile
          href="#settings/instance/monitoring/errors"
          icon={WarningCircle}
          tone={on && e.errors ? "error" : undefined}
          label={t("Fehler 24 Std.", "Errors 24 h")}
          value={on ? num(e.errors) : "–"}
          unit="5xx"
          delta={
            !on || errorsDelta === null ? undefined : (
              <Delta direction={errorsDelta > 0 ? "up" : errorsDelta < 0 ? "down" : "same"} bad={errorsDelta > 0} good={errorsDelta < 0}>
                {errorsDelta ? t(`${sign(errorsDelta)}${num(Math.abs(errorsDelta))} zum Vortag`, `${sign(errorsDelta)}${num(Math.abs(errorsDelta))} vs. the day before`) : t("wie am Vortag", "same as the day before")}
              </Delta>
            )
          }
          note={on ? `${t(`Quote ${percent(e.requests ? e.errors / e.requests : 0)}`, `rate ${percent(e.requests ? e.errors / e.requests : 0)}`)} · ${counted(t, "requests", e.requests)}` : t("Statistik aus", "statistics off")}
        >
          <Sparkline values={e.hourly} label={t("Fehler (5xx) je Stunde, 24 Std.", "Errors (5xx) per hour, 24 h")} tone={2} height={26} />
        </KpiTile>
      </div>
    </div>
  );
}

// "6,6 MB" → ["6,6", "MB"]
const splitUnit = (text: string): [string, string] => {
  const at = text.lastIndexOf(" ");
  return at < 0 ? [text, ""] : [text.slice(0, at), text.slice(at + 1)];
};

function KpiTile({ href, icon: TileIcon, label, value, unit, delta, note, tone, children }: { href: string; icon: Icon; label: string; value: string; unit?: string; delta?: ReactNode; note?: ReactNode; tone?: "error"; children?: ReactNode }) {
  return (
    <a className={`mon-kpi${tone ? ` tone-${tone}` : ""}`} href={href}>
      <span className="mon-kpi-label">
        <TileIcon size={15} aria-hidden />
        {label}
      </span>
      <span className="mon-kpi-value">
        {value}
        {unit && <small> {unit}</small>}
      </span>
      <span className="mon-kpi-foot">
        <span className="mon-kpi-notes">
          {delta}
          {note && <span className="mon-kpi-note">{note}</span>}
        </span>
        {children && (
          <span className="mon-kpi-trend" aria-hidden>
            {children}
          </span>
        )}
      </span>
    </a>
  );
}

function Delta({ direction, bad, good, title, children }: { direction: "up" | "down" | "same"; bad?: boolean; good?: boolean; title?: string; children: ReactNode }) {
  const Arrow = direction === "up" ? TrendUp : direction === "down" ? TrendDown : null;
  return (
    <span className={`mon-delta${bad ? " bad" : good ? " good" : ""}`} title={title}>
      {Arrow && <Arrow size={12} weight="bold" aria-hidden />}
      {children}
    </span>
  );
}

/* ---------- Quick actions ---------- */

function Actions({ d, ops, reload }: { d: MonitoringOverviewTab; ops: Ops; reload: () => void }) {
  const t = useT();
  const { onError } = useAdmin();
  const [busy, setBusy] = useState("");
  const act = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    try {
      await fn();
      return true;
    } catch (e) {
      onError((e as Error).message);
      return false;
    } finally {
      setBusy("");
      reload();
    }
  };
  return (
    <Card id="actions" wide title={t("Schnellzugriff", "Quick actions")} description={t("Häufige Handgriffe bei einer Störung.", "Common steps when something is wrong.")}>
      <div className="mon-actions">
        <ConfirmButton className="button" disabled={!!busy} icon={<ArrowClockwise size={16} aria-hidden />} done={t("Gesichert", "Backed up")} onClick={() => act("backup", () => backupNow(t))}>
          {t("Jetzt sichern", "Back up now")}
        </ConfirmButton>
        {d.health.ai.configured && (
          <ConfirmButton className="button" disabled={!!busy} icon={<Sparkle size={16} aria-hidden />} done={t("Geprüft", "Checked||verified")} onClick={() => act("ai", () => api("/api/admin/monitoring", { action: "ai.ping" }))}>
            {t("KI-Anbieter prüfen", "Check AI provider")}
          </ConfirmButton>
        )}
        {(ops.data ? !!ops.data.alerts.url : d.alertsConfigured) && (
          <>
            <ConfirmButton className="button" disabled={!!busy || ops.busy} icon={<WarningCircle size={16} aria-hidden />} done={t("Geprüft", "Checked||verified")} onClick={() => ops.send({ action: "alerts.check" })}>
              {t("Warnungen prüfen", "Check alerts")}
            </ConfirmButton>
            <ConfirmButton className="button" disabled={!!busy || ops.busy} icon={<PaperPlaneTilt size={16} aria-hidden />} done={t("Gesendet", "Sent")} onClick={() => ops.send({ action: "alerts.test" })}>
              {t("Testwarnung senden", "Send test alert")}
            </ConfirmButton>
          </>
        )}
        <a className="button" href={settingsHash({ area: "admin", section: "maintenance" })}>
          <Megaphone size={16} aria-hidden />
          {t("Wartungshinweis", "Maintenance notice")}
        </a>
        <a className="button" href="/api/admin/operations?export=audit&format=csv" download>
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
const LitestreamWarning = dynamic(() => loadView(() => import("./monitoring-litestream").then((m) => m.LitestreamWarning), { quiet: true }), { ssr: false });
const litestreamNeedsWarning = (s: SystemOverview) =>
  !!s.litestream?.active && (!!s.litestream.incident || s.litestream.marker === "remote" || (!!s.litestream.memory && s.litestream.memory.verdict !== "normal"));

// PostgreSQL without cluster mode, and another instance on the same
// database (lib/cluster/single-instance.ts): stays until only one runs.
// SQLite: a second container on the same data folder waits for its lock
// (lib/cluster/data-dir-lock.ts) – shown on both containers.
function SecondInstanceWarning({ s }: { s: SystemOverview }) {
  const t = useT();
  const docs = useDocs();
  const waiting = s.waitingContainer;
  if (waiting) {
    const host = waiting.host || "?";
    const since = dateTime(waiting.since);
    return (
      <p className="mon-note warn" role="alert">
        <WarningCircle size={16} aria-hidden />
        <span>
          {waiting.self
            ? t(
                `Dieser Container (${host}) wartet seit ${since} auf das Datenverzeichnis: Ein anderer Flowplan-Container nutzt dieselbe SQLite-Datenbank.`,
                `This container (${host}) has been waiting for the data folder since ${since}: another Flowplan container uses the same SQLite database.`,
              )
            : t(
                `Ein zweiter Flowplan-Container (${host}) nutzt seit ${since} dasselbe Datenverzeichnis und wartet darauf, dass dieser Container beendet wird.`,
                `A second Flowplan container (${host}) has been using the same data folder since ${since} and waits for this container to stop.`,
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
    <p className="mon-note warn" role="alert">
      <WarningCircle size={16} aria-hidden />
      <span>
        {t(
          `Eine zweite Flowplan-Instanz läuft ohne Cluster-Modus gegen dieselbe Datenbank (${names}, seit ${dateTime(since)}). Geplante Aufgaben wie Erinnerungen, Zusammenfassungen, Sicherungen und Workflows laufen dann doppelt, und Live-Änderungen erreichen die andere Instanz nicht. Schalte auf allen Instanzen den Cluster-Modus ein (FLOWPLAN_CLUSTER=1 mit Redis und S3) oder beende eine der Instanzen. Während eines Neustarts im laufenden Betrieb ist das kurz normal.`,
          `A second Flowplan instance is running against the same database without cluster mode (${names}, since ${dateTime(since)}). Timed jobs such as reminders, digests, backups and workflows then run twice, and live changes do not reach the other instance. Switch cluster mode on for every instance (FLOWPLAN_CLUSTER=1 with Redis and S3) or stop one of the instances. During a rolling restart this is normal for a moment.`,
        )}{" "}
        <a href={docs("cluster")} target="_blank" rel="noreferrer">
          {t("Cluster-Modus", "Cluster mode")}
        </a>
      </span>
    </p>
  );
}
