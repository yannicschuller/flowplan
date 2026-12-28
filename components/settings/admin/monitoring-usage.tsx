"use client";
// Administration → Überwachung → Nutzung (#settings/instance/monitoring/usage;
// /api/admin/monitoring?view=usage&range=…): requests and errors over the
// range picked at the top, active people, sign-ins, AI usage and storage.
// A time slot picked in the error chart opens Fehler & Sicherheit with
// the errors of that slot (monitoring.tsx).
import { Info, Sparkle } from "@phosphor-icons/react";
import type { MonitoringUsageTab } from "@/lib/admin-monitoring";
import { AI_FEATURES } from "@/lib/ai/features";
import { settingsHash } from "@/lib/settings-sections";
import { useT } from "../../i18n";
import { BarChart, ChartTable, Donut, Legend, LineChart } from "../../charts";
import { EmptyState, UsageMeter } from "../../settings-ui";
import { RequestsChart, rangeLabel } from "./live";
import { useLive } from "./use-live";
import { bytes, compact, dateTime, longDay, ms, num, shortDay, weekday } from "./monitoring-format";
import { Card, Grid, ShareBar, TabFrame, type Range } from "./monitoring-parts";
import { counted } from "@/lib/counted";

export default function UsageTab({ range, onRange, onPickErrors }: { range: Range; onRange: (range: Range) => void; onPickErrors: (from: number, to: number) => void }) {
  const live = useLive<MonitoringUsageTab>(`/api/admin/monitoring?view=usage&range=${range}`);
  return (
    <TabFrame live={live} range={range} onRange={onRange}>
      {(d) => (
        <Grid>
          <Traffic d={d} onPick={(at) => onPickErrors(at, at + d.requests.bucketMs)} />
          <People d={d} />
          <Signins d={d} />
          <AiUsage d={d} />
          <Storage d={d} />
        </Grid>
      )}
    </TabFrame>
  );
}

/* ---------- Charts ---------- */

function Traffic({ d, onPick }: { d: MonitoringUsageTab; onPick: (at: number) => void }) {
  const t = useT();
  const pts = d.requests.points;
  const total = pts.reduce((a, p) => a + (p.requests || 0), 0),
    errors = pts.reduce((a, p) => a + (p.errors || 0), 0);
  const long = d.requests.range === "7d";
  return (
    <Card
      id="traffic"
      wide
      title={t("Anfragen & Fehler", "Requests & errors")}
      description={t(
        `Pro Minute, ${rangeLabel(d.requests.range, t)} · ${counted(t, "requests", total)}, ${counted(t, "errors", errors)} (5xx) · zuletzt ${d.collecting.enabled ? num(d.kpis.requestsPerMinute) : "–"}/Min. · p50 ${ms(d.kpis.p50)}, p95 ${ms(d.kpis.p95)} in der letzten Stunde`,
        `Per minute, ${rangeLabel(d.requests.range, t)} · ${counted(t, "requests", total)}, ${counted(t, "errors", errors)} (5xx) · last ${d.collecting.enabled ? num(d.kpis.requestsPerMinute) : "–"}/min · p50 ${ms(d.kpis.p50)}, p95 ${ms(d.kpis.p95)} in the last hour`,
      )}
    >
      {!d.collecting.since ? (
        <EmptyState icon={<Info size={20} />} title={t("Noch keine Anfragen gezählt.", "No requests counted yet.")}>
          {d.collecting.enabled ? t("Die Zählung beginnt mit dieser Version; die erste Minute erscheint in Kürze.", "Counting starts with this version; the first minute appears shortly.") : t("Die Statistik ist ausgeschaltet.", "Statistics are switched off.")}
        </EmptyState>
      ) : (
        <>
          <RequestsChart requests={d.requests} />
          <h3 className="mon-subhead">{long ? t("Fehler (5xx) je Stunde", "Errors (5xx) per hour") : d.requests.range === "24h" ? t("Fehler (5xx) je 5 Minuten", "Errors (5xx) per 5 minutes") : t("Fehler (5xx) je Minute", "Errors (5xx) per minute")}</h3>
          <RequestsChart
            requests={d.requests}
            kind="errors"
            onPick={onPick}
          />
          <ChartTable
            caption={t("Anfragen und Fehler", "Requests and errors")}
            head={[t("Zeit", "Time||moment"), t("Anfragen", "Requests"), t("Fehler (5xx)", "Errors (5xx)"), "p95"]}
            rows={pts.filter((p) => p.requests !== null).slice(-60).reverse().map((p) => [dateTime(p.at), num(p.requests || 0), num(p.errors || 0), ms(p.p95)])}
          />
        </>
      )}
    </Card>
  );
}

function People({ d }: { d: MonitoringUsageTab }) {
  const t = useT();
  const peak = Math.max(0, ...d.active.map((p) => p.people || 0));
  return (
    <Card id="people" title={t("Aktive Personen", "Active people")} description={t(`Je Stunde, letzte 7 Tage · Spitze ${num(peak)} · aus Sitzungen, ohne Adressen`, `Per hour, last 7 days · peak ${num(peak)} · from sessions, without addresses`)}>
      <LineChart
        title={t("Aktive Personen je Stunde", "Active people per hour")}
        description={t("Angemeldete Personen, die in der Stunde Flowplan benutzt haben.", "Signed-in people who used Flowplan in that hour.")}
        x={d.active.map((p) => p.at)}
        series={[{ key: "people", label: t("Personen", "People"), values: d.active.map((p) => p.people) }]}
        formatX={weekday}
        formatTip={dateTime}
        formatY={(n) => num(n)}
        maxY={4}
      />
      <ChartTable
        caption={t("Aktive Personen je Stunde", "Active people per hour")}
        head={[t("Stunde", "Hour"), t("Personen", "People")]}
        rows={d.active.filter((p) => p.people !== null).slice(-48).reverse().map((p) => [dateTime(p.at), num(p.people || 0)])}
      />
    </Card>
  );
}

function Signins({ d }: { d: MonitoringUsageTab }) {
  const t = useT();
  const ok = d.signins.reduce((a, s) => a + s.ok, 0),
    failed = d.signins.reduce((a, s) => a + s.failed, 0);
  const series = [
    { key: "ok", label: t("erfolgreich", "successful"), values: d.signins.map((s) => s.ok), color: 0 },
    { key: "failed", label: t("fehlgeschlagen", "failed"), values: d.signins.map((s) => s.failed), color: 1 },
  ];
  return (
    <Card id="signins" title={t("Anmeldungen", "Sign-ins")} description={t(
        `Pro Tag, 14 Tage · ${num(ok)} erfolgreich, ${num(failed)} fehlgeschlagen · heute ${num(d.kpis.signinsToday)}, ${num(d.kpis.failedSigninsToday)} fehlgeschlagen`,
        `Per day, 14 days · ${num(ok)} successful, ${num(failed)} failed · today ${num(d.kpis.signinsToday)}, ${num(d.kpis.failedSigninsToday)} failed`,
      )}>
      <Legend items={series.map((s) => ({ label: s.label, color: s.color }))} />
      <BarChart title={t("Anmeldungen je Tag", "Sign-ins per day")} description={t("Erfolgreiche und fehlgeschlagene Anmeldungen der letzten 14 Tage.", "Successful and failed sign-ins of the last 14 days.")} labels={d.signins.map((s) => shortDay(s.day))} tips={d.signins.map((s) => longDay(s.day))} series={series} formatY={(n) => num(n)} />
      <ChartTable caption={t("Anmeldungen je Tag", "Sign-ins per day")} head={[t("Tag", "Day"), series[0].label, series[1].label]} rows={[...d.signins].reverse().map((s) => [longDay(s.day), num(s.ok), num(s.failed)])} />
    </Card>
  );
}

function AiUsage({ d }: { d: MonitoringUsageTab }) {
  const t = useT();
  const total = d.ai.days.reduce((a, x) => a + x.tokensIn + x.tokensOut, 0);
  const featureName = (id: string) => {
    if (id === "embeddings") return t("Suchindex (Embeddings)", "Search index (embeddings)");
    const f = AI_FEATURES.find((x) => x.id === id);
    return f ? t(f.label[0], f.label[1]) : id;
  };
  const series = [
    { key: "in", label: t("Eingabe", "Input"), values: d.ai.days.map((x) => x.tokensIn), color: 0 },
    { key: "out", label: t("Ausgabe", "Output"), values: d.ai.days.map((x) => x.tokensOut), color: 2 },
  ];
  const max = Math.max(1, ...d.ai.features.map((f) => f.tokens));
  return (
    <Card id="ai" title={t("KI-Nutzung", "AI usage")} description={t(`Tokens pro Tag, 14 Tage · ${compact(total)} insgesamt · geschätzt, wo der Anbieter keine Zahl meldet`, `Tokens per day, 14 days · ${compact(total)} in total · estimated where the provider reports none`)}>
      {!total ? (
        <EmptyState icon={<Sparkle size={20} />} title={t("Noch keine KI-Anfragen gezählt.", "No AI requests counted yet.")}>
          {d.aiEnabled ? t("Sobald jemand die KI nutzt, erscheinen hier die Tokens je Tag und Funktion.", "As soon as someone uses AI, tokens per day and feature appear here.") : t("Die KI ist ausgeschaltet.", "AI is switched off.")}
        </EmptyState>
      ) : (
        <>
          <Legend items={series.map((s) => ({ label: s.label, color: s.color }))} />
          <BarChart title={t("KI-Tokens je Tag", "AI tokens per day")} description={t("Eingabe- und Ausgabe-Tokens je Tag.", "Input and output tokens per day.")} labels={d.ai.days.map((x) => shortDay(x.day))} tips={d.ai.days.map((x) => longDay(x.day))} series={series} formatY={(n) => compact(n)} />
          <h3 className="mon-subhead">{t("Nach Funktion", "By feature")}</h3>
          <ul className="mon-bars">
            {d.ai.features.map((f) => (
              <li key={f.feature}>
                <span>{featureName(f.feature)}</span>
                <strong>{`${compact(f.tokens)} · ${counted(t, "requests", f.requests)}`}</strong>
                <ShareBar share={Math.max(0.02, f.tokens / max)} />
              </li>
            ))}
          </ul>
          <ChartTable caption={t("KI-Tokens je Tag", "AI tokens per day")} head={[t("Tag", "Day"), series[0].label, series[1].label, t("Anfragen", "Requests")]} rows={[...d.ai.days].reverse().map((x) => [longDay(x.day), num(x.tokensIn), num(x.tokensOut), num(x.requests)])} />
        </>
      )}
    </Card>
  );
}

function Storage({ d }: { d: Pick<MonitoringUsageTab, "storage"> }) {
  const t = useT();
  const names: Record<string, string> = {
    database: t("Datenbank", "Database"),
    images: t("Bilder", "Images"),
    documents: t("Dokumente", "Documents"),
    video: t("Videos", "Videos"),
    audio: t("Audio", "Audio"),
    other: t("Sonstige Dateien", "Other files"),
  };
  const order = ["database", "images", "documents", "video", "audio", "other"];
  const segments = [...d.storage.byType].sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key)).map((s) => ({ key: s.key, label: names[s.key] || s.key, value: s.bytes, color: Math.max(0, order.indexOf(s.key)) }));
  const disk = d.storage.disk;
  return (
    <Card id="storage" title={t("Speicher", "Storage")} description={t(`${bytes(d.storage.total)} · nach Art und größte Arbeitsbereiche`, `${bytes(d.storage.total)} · by kind and largest workspaces`)} actions={<a className="button compact" href={settingsHash({ area: "admin", section: "storage" })}>{t("Details", "Details")}</a>}>
      <div className="mon-storage">
        <Donut title={t("Speicher nach Art", "Storage by kind")} segments={segments} format={bytes} center={bytes(d.storage.total)} centerLabel={t("gesamt", "total")} />
        <div className="mon-storage-side">
          {disk && <UsageMeter label={t("Datenträger", "Disk")} used={disk.total - disk.free} limit={disk.total} format={bytes} />}
          <h3 className="mon-subhead">{t("Größte Arbeitsbereiche", "Largest workspaces")}</h3>
          {d.storage.workspaces.length ? (
            d.storage.workspaces.map((w) => <UsageMeter key={w.id} label={w.name || w.id.slice(0, 8)} used={w.bytes} limit={w.quotaMb * 1024 * 1024} format={bytes} />)
          ) : (
            <p className="muted">{t("Noch keine Arbeitsbereiche.", "No workspaces yet.")}</p>
          )}
        </div>
      </div>
      <ChartTable caption={t("Speicher nach Art", "Storage by kind")} head={[t("Art", "Kind"), t("Größe", "Size")]} rows={segments.map((s) => [s.label, bytes(s.value)])} />
    </Card>
  );
}
