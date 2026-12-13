import type { ReactNode } from "react";
import { HardDrives, PaperPlaneTilt, Sparkle, TrendDown, TrendUp, Users, WarningCircle, type Icon } from "@phosphor-icons/react";
import type { MonitoringOverviewTab } from "@/modules/admin-console/admin-monitoring";
import { useT } from "@/modules/i18n/ui/i18n";
import { Sparkline } from "@/modules/ui/ui/sparkline";
import { cn } from "@/modules/ui/cn";
import { bytes, compact, dayAt, num, percent } from "./monitoring-format";
import { ShareBar, sum } from "./monitoring-parts";

// Five tiles: the value, a change against the period before where the data
// has one (no comparison is invented: deliveries are kept only 7 days, the
// people of a past day are not stored), and a small trend or meter. Each
// tile links to its card below; the trends are there as a table too.
export function Kpis({ d }: { d: MonitoringOverviewTab }) {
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
    // The settings sidebar takes space inside main. Measure the row itself.
    <div className="@container/mon-kpis m-0 mb-3.5">
      <div
        className="display-grid grid-cols-5 gap-2.5 [@container_mon-kpis_(38.75rem<width<=65rem)]:grid-cols-6 [@container_mon-kpis_(21.25rem<width<=38.75rem)]:grid-cols-2 [@container_mon-kpis_(width<=21.25rem)]:grid-cols-1"
        id="kpis"
        role="group"
        aria-label={t("Kennzahlen", "Key figures")}
      >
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
          note={diskShare === null ? undefined : <span className={diskShare >= 0.9 ? "text-danger" : undefined}>{t(`Datenträger ${percent(diskShare)} belegt`, `disk ${percent(diskShare)} used`)}</span>}
        >
          {diskShare !== null ? (
            <ShareBar share={diskShare} className="mb-1 [@container_mon-kpi_(width<=15.625rem)]:mb-0.5" alert={diskShare >= 0.9} />
          ) : (
            <Sparkline values={d.storage.trend.map((p) => p.bytes)} label={t("Speicher je Tag, 30 Tage", "Storage per day, 30 days")} height={26} />
          )}
        </KpiTile>
        <KpiTile
          href="#settings/instance/monitoring/deliveries"
          icon={PaperPlaneTilt}
          label={t("Zustellungen 7 Tage", "Deliveries 7 days")}
          value={num(sum(delivered))}
          note={<span className={d.deliveries.failed ? "text-danger" : undefined}>{t(`${num(d.deliveries.failed)} aufgegeben`, `${num(d.deliveries.failed)} given up`)}</span>}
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
          note={!d.health.ai.enabled ? t("KI ausgeschaltet", "AI switched off") : t(`${num(sum(d.ai.days.map((x) => x.requests)))} Anfragen`, `${num(sum(d.ai.days.map((x) => x.requests)))} requests`)}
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
          note={on ? t(`Quote ${percent(e.requests ? e.errors / e.requests : 0)} · ${num(e.requests)} Anfragen`, `rate ${percent(e.requests ? e.errors / e.requests : 0)} · ${num(e.requests)} requests`) : t("Statistik aus", "statistics off")}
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
    <a
      className={cn(
        "mon-kpi @container/mon-kpi display-grid grid-rows-[auto_auto_1fr] gap-0.5 min-w-0 pt-3 px-3.5 pb-[0.6875rem] border rounded-[0.75rem] bg-background bg-position-[initial] text-foreground no-underline",
        "[@container_mon-kpis_(38.75rem<width<=65rem)]:[grid-column:span_2] [@container_mon-kpis_(38.75rem<width<=65rem)]:nth-[n+4]:[grid-column:span_3] [@container_mon-kpis_(width<=38.75rem)]:last:col-span-full",
        tone ? "border-figures-error" : "border-border hover-any:border-tile-edge-strong",
      )}
      href={href}
    >
      <span className="flex items-center gap-1.5 min-w-0 text-secondary-text text-sm-plus font-medium">
        <TileIcon className={cn("flex-none", tone ? "text-danger" : "text-muted-foreground")} size={15} aria-hidden />
        {label}
      </span>
      <span className="text-[1.5rem] font-[620] tracking-[-0.02em] leading-[1.2] tabular-nums truncate inbox-narrow:text-[1.3125rem]">
        {value}
        {unit && <small className="text-md font-medium tracking-normal text-muted-foreground"> {unit}</small>}
      </span>
      <span className="flex items-end justify-between gap-2 min-w-0 mt-0.5 [@container_mon-kpi_(width<=15.625rem)]:flex-col [@container_mon-kpi_(width<=15.625rem)]:items-stretch [@container_mon-kpi_(width<=15.625rem)]:gap-1.5">
        <span className="display-grid gap-[0.0625rem] min-w-0">
          {delta}
          {note && <span className="text-muted-foreground text-sm leading-[1.35]">{note}</span>}
        </span>
        {children && (
          <span className="flex-none w-16 pb-0.5 [@container_mon-kpi_(width<=15.625rem)]:w-auto" aria-hidden>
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
    <span className={cn("block text-sm leading-[1.35] tabular-nums", bad ? "text-danger" : good ? "text-ok" : "text-secondary-text")} title={title}>
      {Arrow && <Arrow className="inline-block align-[-0.0625rem] me-0.75 [[dir=rtl]_&]:[transform:scaleX(-1)]" size={12} weight="bold" aria-hidden />}
      {children}
    </span>
  );
}
