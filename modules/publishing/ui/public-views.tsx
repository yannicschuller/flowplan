import { z } from "zod";
import type { PublicReader } from "@/modules/publishing/public-value";
import { requestClockHours, requestLocale, serverT } from "@/modules/auth/i18n-server";
import { localeTag } from "@/modules/i18n/i18n";
import { Temporal } from "@/modules/shared/date-values";
import { calendarWeekStart, weekdayLabels } from "@/modules/database-model/database-calendar";
import { PublicCalendarGrid } from "./public-calendar-grid";
import { cellText } from "@/modules/database-model/database";
import {
  measureLabel,
  chartConfigError,
  chartFlowUnit,
  chartFlows,
  chartPalettes,
  chartPoints,
  chartDateField,
  chartDateLabel,
  chartNumberText,
  drawnPoints,
  chartSeries,
  defaultChart,
} from "@/modules/database-model/database-chart";
import { dateDay, scheduleFields } from "@/modules/database-model/database-timeline";
import { flowSvg } from "@/modules/document-model/flow-diagram";
import { publicTimelineData } from "@/modules/publishing/public-timeline";
import { PublicTimelineGrid } from "./public-timeline-lazy";
import {
  occurrenceDates,
  parseRecurrence,
  shiftDateValue,
} from "@/modules/shared/recurrence";
import { publicField, publicFieldIds } from "@/modules/record-access/public-fields";
import { publicStudyMapping } from "@/modules/publishing/shared-study";
import type { StudySettings } from "@/modules/shared/study-schema";
import type { DatabaseSettings } from "@/modules/database-model/database-settings-schema";
import { checklistConfig, checklistGroupField, checklistRule, checklistSections } from "@/modules/database-model/checklist-view";
import type { ReactNode } from "react";
import type { Field, Row, View } from "@/modules/shared/types";

// Read-only, server-rendered calendar, timeline and chart views for
// publications. They only use properties that are public anyway.

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
export function publicMonth(value: string | undefined) {
  return value && MONTH.test(value)
    ? value
    : Temporal.Now.plainDateISO("UTC").toString().slice(0, 7);
}
const shiftMonth = (month: string, by: number) =>
  Temporal.PlainYearMonth.from(month).add({ months: by }).toString();
const monthLabel = (month: string, tag: string) =>
  new Date(`${month}-01T00:00:00Z`).toLocaleDateString(tag, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

// Whether a view can be published without revealing hidden properties. A
// study view: when the card mapping reads only public properties
// (modules/publishing/shared-study.ts).
export function publicLayout(view: View, fields: Field[], study?: StudySettings, settings?: DatabaseSettings) {
  if (view.type === "study") return publicStudyMapping(study, fields);
  const publicIds = publicFieldIds(fields);
  // A checklist (#1050): when its done property is public.
  if (view.type === "checklist") {
    const rule = checklistRule(fields, settings);
    return !!rule && publicIds.has(rule.field.id);
  }
  const visible = (id?: string) => !!id && publicIds.has(id);
  if (view.type === "calendar" || view.type === "timeline") {
    const { start, end, invalidEnd } = scheduleFields(fields, view);
    return (
      !!start && !invalidEnd && publicField(start) && (!end || publicField(end))
    );
  }
  if (view.type === "chart") {
    const config = view.chart || defaultChart(fields);
    return (
      !chartConfigError(config, fields) &&
      (!config.xField || visible(config.xField)) &&
      (config.aggregate === "count" || visible(config.yField)) &&
      (!config.seriesField || visible(config.seriesField)) &&
      (config.measures || []).every((m) => visible(m.field))
    );
  }
  return ["table", "board", "gallery", "list", "feed"].includes(view.type);
}

const calendarDate = z.string().regex(/^\d{4}-\d{2}-\d{2}/);
type Span = { row: Row; start: string; end: string; occurrence: boolean };
// Records and repeating occurrences whose dates touch [from, to].
function spans(
  rows: Row[],
  fields: Field[],
  view: View,
  from: string,
  to: string,
) {
  const { start, end } = scheduleFields(fields, view);
  if (!start) return [];
  const result: Span[] = [];
  for (const row of rows) {
    const first = calendarDate.safeParse(row.cells[start.id]).data;
    if (!first) continue;
    const last = end ? calendarDate.safeParse(row.cells[end.id]).data : undefined;
    const a = first.slice(0, 10), b = last?.slice(0, 10) ?? a;
    if (b < a) continue;
    const length = Temporal.PlainDate.from(a).until(
      Temporal.PlainDate.from(b),
    ).days;
    const add = (s: string, occurrence: boolean) => {
      const e = Temporal.PlainDate.from(s).add({ days: length }).toString();
      if (e >= from && s <= to)
        result.push({ row, start: s, end: e, occurrence });
    };
    add(a, false);
    const rule = parseRecurrence(row.recurrence);
    if (rule)
      for (const date of occurrenceDates(
        first,
        rule,
        Temporal.PlainDate.from(from).subtract({ days: length }).toString(),
        to,
        200,
      ))
        add(
          shiftDateValue(
            a,
            Temporal.PlainDate.from(a).until(Temporal.PlainDate.from(date))
              .days,
          ),
          true,
        );
  }
  return result.sort(
    (x, y) => x.start.localeCompare(y.start) || x.end.localeCompare(y.end),
  );
}

async function MonthNav({
  month,
  link,
}: {
  month: string;
  link: (month: string) => string;
}) {
  const t = await serverT();
  return (
    <nav className="public-month flex items-center gap-fixed-12" aria-label={t("Zeitraum", "Period")}>
      <a href={link(shiftMonth(month, -1))} aria-label={t("Vorheriger Monat", "Previous month")}>
        ←
      </a>
      <strong>{monthLabel(month, localeTag(await requestLocale()))}</strong>
      <a href={link(shiftMonth(month, 1))} aria-label={t("Nächster Monat", "Next month")}>
        →
      </a>
    </nav>
  );
}
const title = (row: Row, fields: Field[], untitled: string) =>
  cellText(row.cells[fields[0]?.id]) || untitled;

export async function PublicCalendar({
  records,
  fields,
  view,
  month,
  monthLink,
  recordLink,
  editable = false,
  token = "",
  pageId = "",
}: {
  records: Row[];
  fields: Field[];
  view: View;
  month: string;
  monthLink: (month: string) => string;
  recordLink: (row: Row) => string;
  // Edit links may move entries; the date fields must be writable.
  editable?: boolean;
  token?: string;
  pageId?: string;
}) {
  const t = await serverT();
  const schedule = scheduleFields(fields, view);
  const first = Temporal.PlainDate.from(`${month}-01`);
  const config = view.calendar || { mode: "month", timeZone: "UTC" };
  const locale = await requestLocale();
  const sunday = calendarWeekStart(config, locale) === "sunday",
    weekends = config.showWeekends !== false;
  const offset = (d: Temporal.PlainDate) =>
    sunday ? d.dayOfWeek % 7 : d.dayOfWeek - 1;
  const gridStart = first.subtract({ days: offset(first) });
  const lastDay = first.add({ months: 1 }).subtract({ days: 1 });
  const gridEnd = lastDay.add({ days: 6 - offset(lastDay) });
  const days: string[] = [];
  for (
    let d = gridStart;
    Temporal.PlainDate.compare(d, gridEnd) <= 0;
    d = d.add({ days: 1 })
  )
    if (weekends || d.dayOfWeek < 6) days.push(d.toString());
  const entries = spans(records, fields, view, days[0], days[days.length - 1]);
  return (
    <section className="public-calendar" aria-label={t("Kalender", "Calendar")}>
      {await MonthNav({ month, link: monthLink })}
      <PublicCalendarGrid
        days={days}
        month={month}
        labels={weekdayLabels(config, locale)}
        weekends={weekends}
        editable={editable}
        token={token}
        pageId={pageId}
        startField={schedule.start?.id || ""}
        endField={schedule.end?.id}
        entries={entries.map((e) => ({
          rowId: e.row.id,
          title: title(e.row, fields, t("Ohne Titel", "Untitled")),
          href: recordLink(e.row),
          start: e.start,
          end: e.end,
          occurrence: e.occurrence,
        }))}
      />
    </section>
  );
}

// The app's timeline, read-only (#390): the window and zoom the view
// stores, its sorting, dependency arrows and critical path when the
// dependency property is public. Records without a bar in the window stay
// as empty rows.
// A checklist, read-only (#1050): the records ticked or not, grouped by
// the select property when it is public, the done ones folded into
// "Erledigt (n)" (a <details>, no script) – the small properties only when
// public.
export async function PublicChecklist({
  records,
  fields,
  view,
  settings,
  value,
  recordLink,
}: {
  records: Row[];
  fields: Field[];
  view: View;
  settings?: DatabaseSettings;
  value: (field: Field, row: Row) => ReactNode;
  recordLink: (row: Row) => string;
}) {
  const t = await serverT();
  const rule = checklistRule(fields, settings);
  if (!rule) return null;
  const publicIds = publicFieldIds(fields);
  const grouping = checklistGroupField(fields, view);
  const shownView = grouping && !publicIds.has(grouping.id) ? { ...view, groupBy: undefined } : view;
  const { sections, done, grouped } = checklistSections(records, fields, shownView, rule, { t });
  const meta = checklistConfig(view)
    .meta.map((id) => fields.find((f) => f.id === id))
    .filter((f): f is Field => !!f && f.id !== fields[0]?.id && publicIds.has(f.id));
  const untitled = t("Ohne Titel", "Untitled");
  const item = (row: Row, ticked: boolean) => (
    <li key={row.id} className={`checklist-item flex items-center gap-fixed-2 min-h-fixed-48 [border-bottom:theme(--spacing-fixed-1)_solid_color-mix(in_srgb,_var(--border)_60%,_transparent)]${ticked ? " checklist-item-done" : ""}`}>
      <span className="checklist-check m-0 inline-flex flex-none items-center justify-center w-fixed-48 h-fixed-48">
        <input type="checkbox" checked={ticked} disabled readOnly aria-label={ticked ? t("Erledigt", "Completed") : t("Offen", "Open||task status")} />
      </span>
      <a className="checklist-title flex items-start justify-center min-w-[0] min-h-fixed-48 p-[theme(--spacing-fixed-4)_theme(--spacing-fixed-6)] text-start" href={recordLink(row)}>
        <span className="checklist-title-text wrap-anywhere">{title(row, fields, untitled)}</span>
        {meta.some((f) => cellText(row.cells[f.id])) && (
          <span className="checklist-meta flex flex-wrap gap-[theme(--spacing-fixed-2)_theme(--spacing-fixed-10)] text-muted-foreground [font-size:var(--text-sm)]">
            {meta
              .filter((f) => cellText(row.cells[f.id]))
              .map((f) => (
                <span key={f.id} className="checklist-meta-value inline-flex max-w-full overflow-hidden whitespace-nowrap text-ellipsis" title={f.name}>
                  {value(f, row)}
                </span>
              ))}
          </span>
        )}
      </a>
    </li>
  );
  const doneList = (list: Row[]) =>
    list.length > 0 && (
      <details className="checklist-done mt-fixed-2">
        <summary className="checklist-done-toggle items-center gap-fixed-6 min-h-fixed-40 p-[theme(--spacing-fixed-4)_theme(--spacing-fixed-6)]">
          {t("Erledigt", "Completed")} ({list.length})
        </summary>
        <ul className="checklist-items m-[0] p-[0] [list-style:none]">{list.map((r) => item(r, true))}</ul>
      </details>
    );
  return (
    <section className="database-checklist public-checklist" aria-label={t("Checkliste", "Checklist")}>
      {sections
        .filter((section) => section.open.length + section.done.length > 0)
        .map((section) => (
          <div key={section.key} className="checklist-group">
            {grouped && <h2 className="checklist-group-header public-checklist-group p-[theme(--spacing-fixed-8)_theme(--spacing-fixed-6)] [border-bottom:theme(--spacing-fixed-1)_solid_var(--border)] [font-weight:600]">{section.label}</h2>}
            {section.open.length > 0 && <ul className="checklist-items m-[0] p-[0] [list-style:none]">{section.open.map((r) => item(r, false))}</ul>}
            {doneList(section.done)}
          </div>
        ))}
      {doneList(done)}
      {!records.length && <p className="muted">{t("Nichts auf der Liste.", "Nothing on the list.")}</p>}
    </section>
  );
}

export async function PublicTimeline({
  pageId,
  records,
  fields,
  view,
  recordLink,
  sprints,
}: {
  pageId: string;
  records: Row[];
  fields: Field[];
  view: View;
  sprints?: PublicReader["sprints"];
  recordLink: (row: Row) => string;
}) {
  const t = await serverT();
  const locale = await requestLocale();
  const tag = localeTag(locale);
  const { rows, ...data } = publicTimelineData(pageId, records, fields, view, t, await requestClockHours(locale), tag, sprints);
  return (
    <section className="public-timeline timeline-view" aria-label={t("Timeline", "Timeline")}>
      <PublicTimelineGrid
        id={view.id}
        entries={rows.map(({ row, ...range }) => ({
          id: row.id,
          title: title(row, fields, t("Ohne Titel", "Untitled")),
          href: recordLink(row),
          ...range,
        }))}
        {...data}
        today={dateDay(Temporal.Now.plainDateISO("UTC").toString())!}
        tag={tag}
      />
    </section>
  );
}

export async function PublicChart({
  records,
  fields,
  view,
  sprints,
}: {
  records: Row[];
  fields: Field[];
  view: View;
  sprints?: PublicReader["sprints"];
}) {
  const t = await serverT();
  const tag = localeTag(await requestLocale());
  const config = view.chart || defaultChart(fields);
  // Groups, series and values written as the app's chart writes them, in the
  // visitor's language (modules/database-model/database-chart.ts).
  const group = fields.find((f) => f.id === config.xField),
    seriesField = fields.find((f) => f.id === config.seriesField);
  const points = drawnPoints(chartPoints(records, fields, config, {}, [], t, { sprints }), config, chartDateField(group)).map((p) => ({ ...p, label: chartDateLabel(p.key, p.label, group, config.dateBucket, t, tag) }));
  // Series (by a property or further values): one bar per series and group.
  const { series: named, values } = config.kind === "donut" ? { series: [], values: new Map() } : chartSeries(points, fields, config, {}, [], t, { sprints });
  const series = config.measures?.length ? named : named.map((x) => ({ ...x, label: chartDateLabel(x.key, x.label, seriesField, config.dateBucket, t, tag) }));
  const seriesMax = Math.max(
    0,
    ...[...values.values()].flatMap((row) => [...row.values()].map((v) => Math.abs(v.value || 0))),
  );
  const max = Math.max(0, ...points.map((p) => Math.abs(p.value || 0)));
  const colors = chartPalettes[config.palette || "default"];
  const format = (value: number | null, key = "m0") => {
    const measure = config.measures?.[Number(key.slice(1)) - 1];
    return chartNumberText(value, measure ? measure.aggregate : config.aggregate, measure ? measure.field : config.yField, fields, false, tag);
  };
  const measure = measureLabel(config.aggregate, config.yField, fields, t);
  // Flow diagrams (#427): the SVG (escaped text) and a table of the flows.
  if (config.kind === "flow") {
    const { flows, graph } = chartFlows(records, fields, config, {}, [], t, { sprints }, tag);
    return (
      <section className="public-chart" aria-label={t(`Sankey-Diagramm: ${measure}`, `Sankey diagram: ${measure}`)}>
        {/* At least 520 px wide: it scrolls sideways in its own box, not the page (#685). */}
        <div className="public-chart-scroll max-w-full overflow-x-auto">
          <div
            className="chart-flow min-w-fixed-520 p-[theme(--spacing-fixed-4)_0]"
            dangerouslySetInnerHTML={{ __html: flowSvg(graph, { unit: chartFlowUnit(config), locale: tag, palette: colors, t, label: measure }) }}
          />
        </div>
        <table className="data-table border-collapse text-left public-chart-table">
          <caption className="muted">{measure}</caption>
          <thead>
            <tr>
              <th>{t("Quelle", "Source")}</th>
              <th>{t("Ziel", "Target||destination")}</th>
              <th>{t("Wert", "Value")}</th>
            </tr>
          </thead>
          <tbody>
            {flows.slice(0, 200).map((f) => (
              <tr key={JSON.stringify([f.source, f.target])}>
                <td>{f.source}</td>
                <td>{f.target}</td>
                <td>{format(f.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    );
  }
  const total = points.reduce((sum, p) => sum + Math.max(0, p.value || 0), 0);
  let donut: string | undefined;
  if (config.kind === "donut" && total) {
    const stops: string[] = [];
    let angle = 0;
    for (const [i, point] of points.entries()) {
      const from = angle;
      angle += (Math.max(0, point.value || 0) / total) * 360;
      stops.push(`${colors[i % colors.length]} ${from}deg ${angle}deg`);
    }
    donut = `conic-gradient(${stops.join(", ")})`;
  }
  return (
    <section className="public-chart" aria-label={t(`Diagramm: ${measure}`, `Chart: ${measure}`)}>
      {donut ? (
        <div
          className="public-donut w-fixed-180 aspect-[1] rounded-[50%] m-[0_auto_theme(--spacing-fixed-16)] [mask:radial-gradient(circle,_transparent_42%,_theme(--color-black)_43%)]"
          style={{ background: donut }}
          role="img"
          aria-label={measure}
        />
      ) : (
        <div className="public-bars display-grid gap-fixed-6 mb-fixed-16" role="img" aria-label={measure}>
          {series.length > 0 && (
            <p className="public-chart-legend flex flex-wrap gap-[theme(--spacing-fixed-6)_theme(--spacing-fixed-14)] m-[0_0_theme(--spacing-fixed-10)] [font-size:var(--text-md)] text-secondary-text">
              {series.map((sr: { key: string; label: string }, i: number) => (
                <span key={sr.key}>
                  <i style={{ background: colors[i % colors.length] }} />
                  {sr.label}
                </span>
              ))}
            </p>
          )}
          {series.length > 0 && points.map((p) => (
            <div key={p.key} className="public-bar-row display-grid grid-cols-[minmax(theme(--spacing-fixed-80),_theme(--spacing-fixed-180))_1fr_auto] gap-fixed-10 items-center [font-size:var(--text-md)]">
              <span className="public-bar-label">{p.label}</span>
              <span className="public-bar-stack display-grid gap-fixed-3">
                {series.map((sr: { key: string; label: string }, i: number) => {
                  const v = values.get(p.key)?.get(sr.key)?.value ?? null;
                  return (
                    <span key={sr.key} className="public-bar-track h-fixed-16 [background:var(--surface)] rounded-[theme(--spacing-fixed-4)] overflow-hidden" title={`${sr.label}: ${format(v, sr.key)}`}>
                      <span
                        className="public-bar block h-full"
                        style={{
                          width: `${seriesMax ? (Math.abs(v || 0) / seriesMax) * 100 : 0}%`,
                          background: colors[i % colors.length],
                        }}
                      />
                    </span>
                  );
                })}
              </span>
            </div>
          ))}
          {!series.length && points.map((p, i) => (
            <div key={p.key} className="public-bar-row display-grid grid-cols-[minmax(theme(--spacing-fixed-80),_theme(--spacing-fixed-180))_1fr_auto] gap-fixed-10 items-center [font-size:var(--text-md)]">
              <span className="public-bar-label">{p.label}</span>
              <span className="public-bar-track h-fixed-16 [background:var(--surface)] rounded-[theme(--spacing-fixed-4)] overflow-hidden">
                <span
                  className="public-bar block h-full"
                  style={{
                    width: `${max ? (Math.abs(p.value || 0) / max) * 100 : 0}%`,
                    background:
                      colors[config.palette === "mono" ? 2 : i % colors.length],
                  }}
                />
              </span>
              {config.showValues && (
                <span className="public-bar-value">{format(p.value)}</span>
              )}
            </div>
          ))}
        </div>
      )}
      <table className="data-table border-collapse text-left public-chart-table">
        <caption className="muted">{measure}</caption>
        <thead>
          <tr>
            <th>{t("Gruppe", "Group")}</th>
            {series.length ? (
              series.map((sr: { key: string; label: string }) => <th key={sr.key}>{sr.label}</th>)
            ) : (
              <th>{t("Wert", "Value")}</th>
            )}
          </tr>
        </thead>
        <tbody>
          {points.map((p, i) => (
            <tr key={p.key}>
              <td>
                {donut && (
                  <span
                    className="public-legend inline-block w-fixed-10 h-fixed-10 rounded-[theme(--spacing-fixed-2)] mr-fixed-6"
                    style={{ background: colors[i % colors.length] }}
                  />
                )}
                {p.label}
              </td>
              {series.length ? (
                series.map((sr: { key: string; label: string }) => (
                  <td key={sr.key}>{format(values.get(p.key)?.get(sr.key)?.value ?? null, sr.key)}</td>
                ))
              ) : (
                <td>{format(p.value)}</td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
