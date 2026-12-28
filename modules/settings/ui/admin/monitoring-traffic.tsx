import { Info } from "@phosphor-icons/react";
import type { MonitoringUsageTab } from "@/modules/admin-console/admin-monitoring";
import { useT } from "@/modules/i18n/ui/i18n";
import { ChartTable } from "@/modules/ui/ui/charts";
import { EmptyState } from "@/modules/ui/ui/form-primitives";
import { RequestsChart, rangeLabel } from "./live";
import { dateTime, ms, num } from "./monitoring-format";
import { Card } from "./monitoring-parts";

export function Traffic({ d, onPick }: { d: MonitoringUsageTab; onPick: (at: number) => void }) {
  const t = useT();
  const pts = d.requests.points;
  const total = pts.reduce((a, p) => a + (p.requests || 0), 0),
    errors = pts.reduce((a, p) => a + (p.errors || 0), 0);
  const long = d.requests.range === "7d";
  return (
    <Card
      id="traffic"
      className="[&_[data-pickable]]:cursor-pointer"
      wide
      title={t("Anfragen & Fehler", "Requests & errors")}
      description={t(
        `Pro Minute, ${rangeLabel(d.requests.range, t)} · ${num(total)} Anfragen, ${num(errors)} Fehler (5xx) · zuletzt ${d.collecting.enabled ? num(d.kpis.requestsPerMinute) : "–"}/Min. · p50 ${ms(d.kpis.p50)}, p95 ${ms(d.kpis.p95)} in der letzten Stunde`,
        `Per minute, ${rangeLabel(d.requests.range, t)} · ${num(total)} requests, ${num(errors)} errors (5xx) · last ${d.collecting.enabled ? num(d.kpis.requestsPerMinute) : "–"}/min · p50 ${ms(d.kpis.p50)}, p95 ${ms(d.kpis.p95)} in the last hour`,
      )}
    >
      {!d.collecting.since ? (
        <EmptyState icon={<Info size={20} />} title={t("Noch keine Anfragen gezählt.", "No requests counted yet.")}>
          {d.collecting.enabled ? t("Die Zählung beginnt mit dieser Version; die erste Minute erscheint in Kürze.", "Counting starts with this version; the first minute appears shortly.") : t("Die Statistik ist ausgeschaltet.", "Statistics are switched off.")}
        </EmptyState>
      ) : (
        <>
          <RequestsChart requests={d.requests} />
          <h3 className="mx-0 mt-3.5 mb-1 text-secondary-text text-sm-plus font-semibold">{long ? t("Fehler (5xx) je Stunde", "Errors (5xx) per hour") : d.requests.range === "24h" ? t("Fehler (5xx) je 5 Minuten", "Errors (5xx) per 5 minutes") : t("Fehler (5xx) je Minute", "Errors (5xx) per minute")}</h3>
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
