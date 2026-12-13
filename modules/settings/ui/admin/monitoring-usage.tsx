"use client";
// Administration → Überwachung → Nutzung (#settings/instance/monitoring/usage;
// /api/admin/monitoring?view=usage&range=…): requests and errors over the
// range picked at the top, active people, sign-ins, AI usage and storage.
// A time slot picked in the error chart opens Fehler & Sicherheit with
// the errors of that slot (monitoring.tsx).
import { Sparkle } from "@phosphor-icons/react";
import type { MonitoringUsageTab } from "@/modules/admin-console/admin-monitoring";
import { AI_FEATURES } from "@/modules/shared/features";
import { settingsHash } from "@/modules/settings-kit/settings-sections";
import { useT } from "@/modules/i18n/ui/i18n";
import { BarChart, ChartTable, Donut, Legend, LineChart } from "@/modules/ui/ui/charts";
import { EmptyState, UsageMeter } from "@/modules/ui/ui/form-primitives";
import { Traffic } from "./monitoring-traffic";
import { useLive } from "./use-live";
import { bytes, compact, dateTime, longDay, num, shortDay, weekday } from "./monitoring-format";
import { Card, Grid, monitoringLabel, ShareBar, TabFrame, type Range } from "./monitoring-parts";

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

function People({ d }: { d: MonitoringUsageTab }) {
  const t = useT();
  const peak = Math.max(0, ...d.active.map((p) => p.people || 0));
  return (
    <Card id="people" title={t("Aktive Personen", "Active people")} description={t(`Je Stunde, letzte 7 Tage · Spitze ${num(peak)} · aus Sitzungen, ohne Adressen`, `Per hour, last 7 days · peak ${num(peak)} · from sessions, without addresses`)}>
      <LineChart
        title={t("Aktive Personen je Stunde", "Active people per hour")}
        description={t("Angemeldete Personen, die in der Stunde K-Note benutzt haben.", "Signed-in people who used K-Note in that hour.")}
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
          <h3 className="mx-0 mt-3.5 mb-1 text-secondary-text text-sm-plus font-semibold">{t("Nach Funktion", "By feature")}</h3>
          <ul className="m-0 display-grid list-none p-0">
            {d.ai.features.map((f) => (
              <li key={f.feature} className="display-grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-0 py-2 text-md not-first:border-t not-first:border-t-border">
                <span>{featureName(f.feature)}</span>
                <strong className="text-right font-[550] tabular-nums">{t(`${compact(f.tokens)} · ${num(f.requests)} Anfragen`, `${compact(f.tokens)} · ${num(f.requests)} requests`)}</strong>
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
  const names = {
    database: t("Datenbank", "Database"),
    images: t("Bilder", "Images"),
    documents: t("Dokumente", "Documents"),
    video: t("Videos", "Videos"),
    audio: t("Audio", "Audio"),
    other: t("Sonstige Dateien", "Other files"),
  };
  const order = ["database", "images", "documents", "video", "audio", "other"];
  const segments = [...d.storage.byType].sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key)).map((s) => ({ key: s.key, label: monitoringLabel(names, s.key) || s.key, value: s.bytes, color: Math.max(0, order.indexOf(s.key)) }));
  const disk = d.storage.disk;
  return (
    <Card id="storage" title={t("Speicher", "Storage")} description={t(`${bytes(d.storage.total)} · nach Art und größte Arbeitsbereiche`, `${bytes(d.storage.total)} · by kind and largest workspaces`)} actions={<a className="button compact" href={settingsHash({ area: "admin", section: "storage" })}>{t("Details", "Details")}</a>}>
      <div className="display-grid grid-cols-2 [align-items:start] gap-4.5 main-narrow:grid-cols-1">
        <Donut title={t("Speicher nach Art", "Storage by kind")} segments={segments} format={bytes} center={bytes(d.storage.total)} centerLabel={t("gesamt", "total")} />
        <div className="display-grid min-w-0 gap-2.5">
          {disk && <UsageMeter label={t("Datenträger", "Disk")} used={disk.total - disk.free} limit={disk.total} format={bytes} />}
          <h3 className="mx-0 mt-1.5 mb-0 text-secondary-text text-sm-plus font-semibold">{t("Größte Arbeitsbereiche", "Largest workspaces")}</h3>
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
