"use client";
// Flashcard statistics (docs/specs/flashcards.md §11.1), of one deck (the
// view "Lernen") or of all decks (#study): today, the streak, ratings per
// study day of the last year as a heatmap, the cards due in the next 30
// days, true retention against the target and the cards by state – the
// person's own numbers only (modules/study/study-stats.ts; "reif"/mature: stability
// of 21 days or more, said in plain words). Every chart has its
// table; colours are levels of one token, never meaning on their own.
import { usePanelQuery } from "@/modules/ui/ui/query-boundary";
import { displayDate, displayWeekdayDate } from "@/modules/shared/display-date";
import { Fire } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { api } from "@/modules/ui/ui/ui";
import { cn } from "@/modules/ui/cn";
import { BarChart, ChartTable } from "@/modules/ui/ui/charts";
import { formatNumber } from "@/modules/database-model/field-format";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import type { StudyModel } from "./focus-core";
import { localZone } from "@/modules/ui/ui/format";
import type { studyStats } from "@/modules/study/study-stats";
import { formatClockTime } from "@/modules/ui/clock";

// Tailwind (unit U4+): the statistics' parts. study-stats, study-heatmap and
// study-stats-model stay as hooks (scripts/gallery/scenes.ts, the
// style-snapshot states, tests/browser/study-optimize.spec.ts).
const BLOCK_TITLE = "mx-0 mt-0 mb-2 text-sm font-semibold text-secondary-text normal-case";
// The true retention's table: a line under each cell (as the optimiser's measures, ./optimize.tsx).
const TABLE =
  "w-full border-collapse text-md tabular-nums [&_:is(th,td)]:border-b [&_:is(th,td)]:border-b-border [&_:is(th,td)]:px-1.5 [&_:is(th,td)]:py-1 [&_:is(th,td)]:text-left";
const TILE = "display-grid min-w-0 gap-0.5 rounded-md border border-border px-3 py-2.5";
const TILE_TITLE = "m-0 text-sm font-semibold text-secondary-text normal-case";
const TILE_NUMBER = "inline-flex items-center gap-1 text-[1.5rem] font-semibold tabular-nums";
const TILE_TEXT = "text-sm text-secondary-text";
// A day of the heatmap by its level (0: none, the journal's empty cell).
const HEAT = [
  "",
  "[background:color-mix(in_srgb,var(--study-review)_30%,var(--bg))]",
  "[background:color-mix(in_srgb,var(--study-review)_52%,var(--bg))]",
  "[background:color-mix(in_srgb,var(--study-review)_75%,var(--bg))]",
  "[background:var(--study-review)]",
];

type StudyStatsData = Awaited<ReturnType<typeof studyStats>>;

const utc = (day: string) => new Date(`${day}T00:00:00Z`);
const shift = (day: string, n: number) => new Date(utc(day).getTime() + n * 86_400_000).toISOString().slice(0, 10);
const percent = (rate: number | null) => (rate === null ? "–" : `${Math.round(rate * 100)} %`);
// Below this many reviews a retention rate says little ("0 %" after three
// reviews looks like an error): the tile shows a hint instead of a number.
const RETENTION_MIN_REVIEWS = 20;

function useStudyStats(query: { pageId?: string; workspaceId?: string }, version = 0) {
  const params = new URLSearchParams({ zone: localZone() });
  if (query.pageId) params.set("page", query.pageId);
  if (query.workspaceId) params.set("workspace", query.workspaceId);
  const { data, error } = usePanelQuery(["study-stats", params.toString(), version], (signal) =>
    api<StudyStatsData>(`/api/study/stats?${params}`, undefined, {}, signal),
  );
  return { stats: data ?? null, error: error?.message ?? "" };
}

// A year of study days, one column per week (Monday on top), as the
// journal's heatmap; levels by quartiles of the days with ratings.
function Heatmap({ stats }: { stats: StudyStatsData }) {
  const t = useT();
  const byDay = new Map(stats.heatmap.map((d) => [d.day, d]));
  const counts = stats.heatmap.map((d) => d.reviews).filter((n) => n > 0).sort((a, b) => a - b);
  const quantile = (q: number) => counts[Math.min(counts.length - 1, Math.floor(q * counts.length))] ?? 0;
  const steps = [quantile(0.25), quantile(0.5), quantile(0.75)];
  const level = (n: number) => (!n ? 0 : n <= steps[0] ? 1 : n <= steps[1] ? 2 : n <= steps[2] ? 3 : 4);
  const weekday = (utc(stats.day).getUTCDay() + 6) % 7;
  const start = shift(stats.day, -(52 * 7 + weekday));
  const long = (date: Date) => displayWeekdayDate(date, LOCALE_TAG, "short", "UTC");
  const cells = Array.from({ length: 52 * 7 + weekday + 1 }, (_, i) => shift(start, i));
  const months = new Map<string, number>();
  for (const d of stats.heatmap) months.set(d.day.slice(0, 7), (months.get(d.day.slice(0, 7)) || 0) + d.reviews);
  const month = new Intl.DateTimeFormat(LOCALE_TAG, { month: "long", year: "numeric", timeZone: "UTC" });
  return (
    <section aria-labelledby="study-heatmap-title">
      <h4 id="study-heatmap-title" className={BLOCK_TITLE}>{t("Wertungen pro Tag", "Ratings per day")}</h4>
      <div className="journal-heatmap col-span-full display-grid grid-flow-col grid-rows-week auto-cols-fr gap-fixed-3 pt-fixed-2 px-0 pb-fixed-4 study-heatmap study-phone:[&>:nth-child(-n+182)]:hidden" role="img" aria-label={t(`Wertungen der letzten 365 Tage, an ${stats.heatmap.length} Tagen gelernt`, `Ratings of the last 365 days, studied on ${stats.heatmap.length} days`)}>
        {cells.map((day) => {
          const d = byDay.get(day);
          return (
            <span
              key={day}
              className={day > stats.day ? "future" : HEAT[level(d?.reviews || 0)]}
              title={`${long(utc(day))} · ${t(`${formatNumber(d?.reviews || 0)} Wertungen`, `${formatNumber(d?.reviews || 0)} ratings`)}`}
            />
          );
        })}
      </div>
      <ChartTable
        caption={t("Wertungen pro Monat", "Ratings per month")}
        head={[t("Monat", "Month"), t("Wertungen", "Ratings")]}
        rows={[...months].map(([m, n]) => [month.format(utc(`${m}-01`)), formatNumber(n)])}
      />
    </section>
  );
}

function StudyStats({ stats }: { stats: StudyStatsData }) {
  const t = useT();
  const short = new Intl.DateTimeFormat(LOCALE_TAG, { day: "numeric", month: "numeric", year: "numeric", timeZone: "UTC" });
  const long = (date: Date) => displayWeekdayDate(date, LOCALE_TAG, "long", "UTC");
  const month = stats.retention.find((r) => r.days === 30);
  const monthReviews = month?.reviews || 0;
  const fewReviews = monthReviews < RETENTION_MIN_REVIEWS;
  const total = stats.states.new + stats.states.learning + stats.states.young + stats.states.mature + stats.states.suspended;
  const states: { key: keyof StudyStatsData["states"]; label: string }[] = [
    { key: "new", label: t("Neu", "New") },
    { key: "learning", label: t("In der Lernphase", "Learning") },
    { key: "young", label: t("Jung (unter 21 Tagen im Gedächtnis)", "Young (remembered under 21 days)") },
    { key: "mature", label: t("Reif (ab 21 Tagen im Gedächtnis)", "Mature (remembered 21 days or more)") },
    { key: "suspended", label: t("Ausgesetzt", "Suspended") },
  ];
  return (
    <div className="study-stats flex flex-col gap-5">
      <div className="display-grid grid-cols-4 gap-2.5 study-phone:grid-cols-2">
        <section className={TILE} aria-label={t("Heute", "Today")}>
          <h4 className={TILE_TITLE}>{t("Heute", "Today")}</h4>
          <strong className={TILE_NUMBER}>{formatNumber(stats.today.reviews)}</strong>
          <span className={TILE_TEXT}>
            {t(`Wertungen · ${stats.today.new} neu · ${stats.today.minutes} Min`, `ratings · ${stats.today.new} new · ${stats.today.minutes} min`)}
            {stats.today.correct !== null && ` · ${t("richtig", "correct")} ${percent(stats.today.correct)}`}
          </span>
        </section>
        <section className={TILE} aria-label={t("Serie", "Streak")}>
          <h4 className={TILE_TITLE}>{t("Serie", "Streak")}</h4>
          <strong className={TILE_NUMBER}>
            <Fire aria-hidden weight="fill" className="text-study-learning" /> {formatNumber(stats.streak)}
          </strong>
          <span className={TILE_TEXT}>{stats.streak === 1 ? t("Lerntag in Folge", "study day in a row") : t("Lerntage in Folge", "study days in a row")}</span>
        </section>
        <section className={TILE} aria-label={t("Behaltensrate", "Retention||study")}>
          <h4 className={TILE_TITLE}>{t("Behaltensrate (30 Tage)", "Retention (30 days)")}</h4>
          {fewReviews ? (
            <>
              <strong className={cn(TILE_NUMBER, "text-secondary-text")}>–</strong>
              <span className={TILE_TEXT}>
                {t(
                  `Noch zu wenige Wiederholungen (${formatNumber(monthReviews)} von ${RETENTION_MIN_REVIEWS})`,
                  `Too few reviews yet (${formatNumber(monthReviews)} of ${RETENTION_MIN_REVIEWS})`,
                )}
              </span>
            </>
          ) : (
            <>
              <strong className={TILE_NUMBER}>{percent(month?.rate ?? null)}</strong>
              <span className={TILE_TEXT}>
                {stats.target !== null
                  ? t(`Ziel ${Math.round(stats.target * 100)} % · aus ${formatNumber(monthReviews)} Wiederholungen`, `target ${Math.round(stats.target * 100)} % · from ${formatNumber(monthReviews)} reviews`)
                  : t(`aus ${formatNumber(monthReviews)} Wiederholungen`, `from ${formatNumber(monthReviews)} reviews`)}
              </span>
            </>
          )}
        </section>
        <section className={TILE} aria-label={t("Karten", "Cards")}>
          <h4 className={TILE_TITLE}>{t("Karten", "Cards")}</h4>
          <strong className={TILE_NUMBER}>{formatNumber(total)}</strong>
          <span className={TILE_TEXT}>
            {stats.scope === "all"
              ? t(`in ${stats.decks} Stapeln`, `in ${stats.decks} decks`)
              : t(`${formatNumber(stats.states.mature)} reif (ab 21 Tagen im Gedächtnis)`, `${formatNumber(stats.states.mature)} mature (remembered 21 days or more)`)}
          </span>
        </section>
      </div>
      <Heatmap stats={stats} />
      <section aria-labelledby="study-forecast-title">
        <h4 id="study-forecast-title" className={BLOCK_TITLE}>{t("Fällig in den nächsten 30 Tagen", "Due in the next 30 days")}</h4>
        <BarChart
          title={t("Fällige Karten pro Tag", "Cards due per day")}
          description={stats.overdue ? t(`Heute mit ${stats.overdue} überfälligen`, `Today including ${stats.overdue} overdue`) : t("Pro Lerntag", "Per study day")}
          labels={stats.forecast.map((f) => short.format(utc(f.day)))}
          tips={stats.forecast.map((f) => long(utc(f.day)))}
          series={[{ key: "due", label: t("Fällig", "Due||cards"), values: stats.forecast.map((f) => f.due), color: 0 }]}
          formatY={(n) => formatNumber(n)}
          height={130}
        />
        <ChartTable
          caption={t("Fällige Karten pro Tag", "Cards due per day")}
          head={[t("Tag", "Day"), t("Fällig", "Due||cards")]}
          rows={stats.forecast.map((f) => [long(utc(f.day)), formatNumber(f.due)])}
        />
      </section>
      <div className="display-grid grid-cols-2 gap-5 study-phone:grid-cols-[1fr]">
        <section aria-labelledby="study-retention-title">
          <h4 id="study-retention-title" className={BLOCK_TITLE}>{t("Wahre Behaltensrate", "True retention")}</h4>
          <table className={TABLE}>
            <thead>
              <tr>
                <th scope="col">{t("Zeitraum", "Period")}</th>
                <th scope="col">{t("Richtig", "Correct")}</th>
                <th scope="col">{t("Wiederholungen", "Reviews")}</th>
              </tr>
            </thead>
            <tbody>
              {stats.retention.map((r) => (
                <tr key={r.days}>
                  <th scope="row">{t(`${r.days} Tage`, `${r.days} days`)}</th>
                  <td>{percent(r.rate)}</td>
                  <td>{formatNumber(r.reviews)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted mx-0 mt-1.5 mb-0 text-sm">
            {t(
              `Anteil der Wiederholungen, die du nicht mit „Nochmal“ gewertet hast. Aussagekräftig ab etwa ${RETENTION_MIN_REVIEWS} Wiederholungen.`,
              `Share of reviews you did not rate “Again”. Meaningful from about ${RETENTION_MIN_REVIEWS} reviews.`,
            )}
          </p>
        </section>
        <section aria-labelledby="study-states-title">
          <h4 id="study-states-title" className={BLOCK_TITLE}>{t("Karten nach Zustand", "Cards by state")}</h4>
          <ul className="m-0 display-grid list-none gap-1.5 p-0 text-md">
            {states.map((s) => (
              <li key={s.key} className="display-grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_auto] items-center gap-2">
                <span>{s.label}</span>
                <meter className="h-2 w-full" min={0} max={Math.max(1, total)} value={stats.states[s.key]} aria-hidden />
                <strong className="tabular-nums">{formatNumber(stats.states[s.key])}</strong>
              </li>
            ))}
          </ul>
        </section>
      </div>
      {stats.model && <ModelLine model={stats.model} />}
    </div>
  );
}
// Which FSRS parameters the deck uses for the person (§23).
function ModelLine({ model }: { model: StudyModel }) {
  const t = useT();
  const day = model.at ? displayDate(model.at) : "";
  const reviews = formatNumber(model.reviews ?? 0);
  return (
    <p className="muted study-stats-model mx-0 mt-3 mb-0">
      {model.source === "default"
        ? t("Gedächtnismodell: FSRS-6 mit Standardparametern.", "Memory model: FSRS-6 with default parameters.")
        : model.source === "deck"
          ? t(`Gedächtnismodell: FSRS-6 mit deinen Parametern für diesen Stapel, optimiert am ${day} aus ${reviews} Wertungen.`, `Memory model: FSRS-6 with your parameters for this deck, optimised on ${day} from ${reviews} ratings.`)
          : t(`Gedächtnismodell: FSRS-6 mit deinen Parametern für alle Stapel, optimiert am ${day} aus ${reviews} Wertungen.`, `Memory model: FSRS-6 with your parameters for all decks, optimised on ${day} from ${reviews} ratings.`)}
      {model.fit && ` ${t(`RMSE ${formatNumber(model.fit.after.rmse * 100, "", 1)} % statt ${formatNumber(model.fit.before.rmse * 100, "", 1)} %.`, `RMSE ${formatNumber(model.fit.after.rmse * 100, "", 1)} % instead of ${formatNumber(model.fit.before.rmse * 100, "", 1)} %.`)}`}
    </p>
  );
}

// The panel with loading and errors.
export function StudyStatsPanel({ pageId, workspaceId, version }: { pageId?: string; workspaceId?: string; version?: number }) {
  const t = useT();
  const { stats, error } = useStudyStats({ pageId, workspaceId }, version);
  if (error) return <p className="study-error" role="alert">{error}</p>;
  if (!stats) return <p className="muted">{t("Statistik wird geladen …", "Loading statistics …")}</p>;
  if (!stats.studiedDays && !stats.states.learning && !stats.states.young && !stats.states.mature)
    return <p className="muted">{t("Noch keine Statistik: Sobald du Karten wertest, erscheinen hier deine Zahlen. Nur du siehst sie.", "No statistics yet: once you rate cards, your numbers show here. Only you see them.")}</p>;
  return (
    <>
      <StudyStats stats={stats} />
      <p className="muted text-sm">{t(`Nur du siehst diese Zahlen. Ein Lerntag beginnt um ${formatClockTime("04:00")}.`, `Only you see these numbers. A study day starts at ${formatClockTime("04:00")}.`)}</p>
    </>
  );
}
