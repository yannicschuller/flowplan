import { weekNumber } from "@/lib/calendar-week";
import type { PublicReader } from "@/lib/public-value";
import { requestClockHours, requestLocale, serverT } from "@/lib/i18n-server";
import { localeTag } from "@/lib/i18n";
import { Temporal } from "@/lib/date-values";
import { calendarWeekStart, weekdayLabels } from "@/lib/database-calendar";
import { PublicCalendarGrid } from "./public-calendar-grid";
import { cellText } from "@/lib/database";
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
} from "@/lib/database-chart";
import { dateDay, scheduleFields } from "@/lib/database-timeline";
import { flowSvg } from "@/lib/flow-diagram";
import { publicTimelineData } from "@/lib/public-timeline";
import { PublicTimelineGrid } from "./public-timeline-lazy";
import {
  occurrenceDates,
  parseRecurrence,
  shiftDateValue,
} from "@/lib/recurrence";
import { publicField, publicFieldIds } from "@/lib/shared-content";
import { barColor, timelineColorField } from "@/lib/timeline-groups";
import { publicStudyMapping } from "@/lib/shared-study";
import type { StudySettings } from "@/lib/study-schema";
import type { DatabaseSettings } from "@/lib/database-settings-schema";
import { checklistConfig, checklistGroupField, checklistRule, checklistSections } from "@/lib/checklist-view";
import type { ReactNode } from "react";
import type { Field, Row, View } from "@/lib/types";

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
// (lib/shared-study.ts).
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
    const first = row.cells[start.id],
      last = end ? row.cells[end.id] : undefined;
    if (typeof first !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(first))
      continue;
    const a = first.slice(0, 10),
      b =
        typeof last === "string" && /^\d{4}-\d{2}-\d{2}/.test(last)
          ? last.slice(0, 10)
          : a;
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
    <nav className="public-month" aria-label={t("Zeitraum", "Period")}>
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
  // Coloured only by a property that is public itself (as the timeline).
  const chosen = timelineColorField(fields, view.calendar?.colorField);
  const colorField = chosen && publicFieldIds(fields).has(chosen.id) ? chosen : undefined;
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
      <MonthNav month={month} link={monthLink} />
      <PublicCalendarGrid
        days={days}
        month={month}
        labels={weekdayLabels(config, locale)}
        weekends={weekends}
        weeks={config.weekNumbers ? days.filter((_, i) => i % (weekends ? 7 : 5) === 0).map((day) => weekNumber(day, sunday ? "sunday" : "monday").week) : undefined}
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
          color: barColor(colorField, e.row),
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
    <li key={row.id} className={`checklist-item${ticked ? " checklist-item-done" : ""}`}>
      <span className="checklist-check">
        <input type="checkbox" checked={ticked} disabled readOnly aria-label={ticked ? t("Erledigt", "Completed") : t("Offen", "Open||task status")} />
      </span>
      <a className="checklist-title" href={recordLink(row)}>
        <span className="checklist-title-text">{title(row, fields, untitled)}</span>
        {meta.some((f) => cellText(row.cells[f.id])) && (
          <span className="checklist-meta">
            {meta
              .filter((f) => cellText(row.cells[f.id]))
              .map((f) => (
                <span key={f.id} className="checklist-meta-value" title={f.name}>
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
      <details className="checklist-done">
        <summary className="fold-summary checklist-done-toggle">
          {t("Erledigt", "Completed")} ({list.length})
        </summary>
        <ul className="checklist-items">{list.map((r) => item(r, true))}</ul>
      </details>
    );
  return (
    <section className="database-checklist public-checklist" aria-label={t("Checkliste", "Checklist")}>
      {sections
        .filter((section) => section.open.length + section.done.length > 0)
        .map((section) => (
          <div key={section.key} className="checklist-group">
            {grouped && <h2 className="checklist-group-header public-checklist-group">{section.label}</h2>}
            {section.open.length > 0 && <ul className="checklist-items">{section.open.map((r) => item(r, false))}</ul>}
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
  // visitor's language (lib/database-chart.ts).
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
        <div className="public-chart-scroll">
          <div
            className="chart-flow"
            dangerouslySetInnerHTML={{ __html: flowSvg(graph, { unit: chartFlowUnit(config), locale: tag, palette: colors, t, label: measure }) }}
          />
        </div>
        <table className="data-table public-chart-table">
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
  let angle = 0;
  const donut =
    config.kind === "donut" && total
      ? `conic-gradient(${points
          .map((p, i) => {
            const from = angle;
            angle += (Math.max(0, p.value || 0) / total) * 360;
            return `${colors[i % colors.length]} ${from}deg ${angle}deg`;
          })
          .join(", ")})`
      : undefined;
  return (
    <section className="public-chart" aria-label={t(`Diagramm: ${measure}`, `Chart: ${measure}`)}>
      {donut ? (
        <div
          className="public-donut"
          style={{ background: donut }}
          role="img"
          aria-label={measure}
        />
      ) : (
        <div className="public-bars" role="img" aria-label={measure}>
          {series.length > 0 && (
            <p className="public-chart-legend">
              {series.map((sr: { key: string; label: string }, i: number) => (
                <span key={sr.key}>
                  <i style={{ background: colors[i % colors.length] }} />
                  {sr.label}
                </span>
              ))}
            </p>
          )}
          {series.length > 0 && points.map((p) => (
            <div key={p.key} className="public-bar-row">
              <span className="public-bar-label">{p.label}</span>
              <span className="public-bar-stack">
                {series.map((sr: { key: string; label: string }, i: number) => {
                  const v = values.get(p.key)?.get(sr.key)?.value ?? null;
                  return (
                    <span key={sr.key} className="public-bar-track" title={`${sr.label}: ${format(v, sr.key)}`}>
                      <span
                        className="public-bar"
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
            <div key={p.key} className="public-bar-row">
              <span className="public-bar-label">{p.label}</span>
              <span className="public-bar-track">
                <span
                  className="public-bar"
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
      <table className="data-table public-chart-table">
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
                    className="public-legend"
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
