"use client";
import { useT, useLocale } from "@/modules/i18n/ui/i18n";
import { localeTag } from "@/modules/i18n/i18n";
import { surveyResults, type Bar, type QuestionResult } from "@/modules/forms/survey-results";
import type { Survey } from "@/modules/database-model/survey";
import type { Field, Row } from "@/modules/shared/types";
import { cn } from "@/modules/ui/cn";

// A big number of the results (answers, NPS, average).
const HERO = "font-display [font-feature-settings:normal] text-[2.5rem] font-display-face leading-none tabular-nums";
// A band of the NPS split: its colour as a square in front.
const BAND = "before:mr-1.5 before:inline-block before:h-2.25 before:w-2.25 before:rounded-[0.125rem] before:bg-muted-foreground";
// A cell of the matrix's table.
const CELL = "border border-border px-2.5 py-1.5 text-center";

// Results of a survey: answers in total and per day, then one card per
// question. Every bar carries its number and share as text, so nothing
// depends on colour alone.
export function SurveyResults({ survey, fields, rows }: { survey: Survey; fields: Field[]; rows: Row[] }) {
  const t = useT();
  const locale = useLocale();
  const tag = localeTag(locale);
  const data = surveyResults(survey, fields, rows);
  const heat = (share: number): React.CSSProperties & { "--heat": number } => ({ "--heat": share });
  const pct = (share: number) => `${Math.round(share * 100)} %`;
  const num = (n: number | null) => (n === null ? "–" : n.toLocaleString(tag));
  const peak = Math.max(1, ...data.timeline.map(([, n]) => n));
  if (!data.responses)
    return (
      <div className="survey-results empty-state text-center items-center display-grid gap-3.5">
        <p>{t("Noch keine Antworten. Teile den Link der Umfrage – die Auswertung erscheint hier, sobald Antworten da sind.", "No answers yet. Share the survey link – the results appear here as soon as answers arrive.")}</p>
      </div>
    );
  const bars = (list: Bar[], answered: number) => (
    <ul className="m-0 display-grid list-none gap-1.5 p-0">
      {list.map((b) => (
        <li key={b.label} className="display-grid grid-cols-[minmax(5rem,12.5rem)_minmax(3.75rem,1fr)_auto] items-center gap-2.5 text-md" title={`${b.label === "@other" ? t("Andere", "Other") : b.label}: ${b.count} (${pct(b.share)})`}>
          <span className="truncate">{b.label === "@other" ? t("Andere", "Other") : b.label}</span>
          <span className="h-2.5 overflow-hidden rounded-[0.25rem] bg-hover" aria-hidden>
            <span className="block h-full rounded-[0.25rem] bg-primary" style={{ width: `${b.share * 100}%` }} />
          </span>
          <span className="whitespace-nowrap text-right tabular-nums">
            {b.count} <span className="muted">· {pct(b.share)}</span>
          </span>
        </li>
      ))}
      {!answered && <li className="muted display-grid grid-cols-[minmax(5rem,12.5rem)_minmax(3.75rem,1fr)_auto] items-center gap-2.5 text-md">{t("Keine Antworten.", "No answers.")}</li>}
    </ul>
  );
  const body = (r: QuestionResult) => {
    switch (r.kind) {
      case "choice":
        return (
          <>
            {bars(r.bars, r.answered)}
            {r.others.length > 0 && (
              <details>
                <summary>{t(`Andere Antworten (${r.others.length})`, `Other answers (${r.others.length})`)}</summary>
                <ul className="mx-0 mb-0 mt-1.5 pl-4.5 text-md">{r.others.map((o, i) => <li key={i}>{o}</li>)}</ul>
              </details>
            )}
          </>
        );
      case "number":
        return (
          <>
            {r.nps ? (
              <div className="flex flex-wrap [align-items:end] gap-4">
                <div className="display-grid">
                  <strong className={HERO}>{r.nps.score > 0 ? `+${r.nps.score}` : r.nps.score}</strong>
                  <span className="text-sm-plus text-secondary-text">NPS</span>
                </div>
                <div className="flex flex-wrap gap-x-3.5 gap-y-1.5 text-md" role="group" aria-label={t("Verteilung", "Distribution")}>
                  <span data-band="high" className={cn(BAND, "before:bg-nps-high")}>
                    {t("Promotoren (9–10)", "Promoters (9–10)")}: {r.nps.promoters}
                  </span>
                  <span data-band="mid" className={BAND}>
                    {t("Passive (7–8)", "Passives (7–8)")}: {r.nps.passives}
                  </span>
                  <span data-band="low" className={cn(BAND, "before:bg-signal")}>
                    {t("Kritiker (0–6)", "Detractors (0–6)")}: {r.nps.detractors}
                  </span>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap [align-items:end] gap-4">
                <div className="display-grid">
                  <strong className={HERO}>{num(r.average)}</strong>
                  <span className="text-sm-plus text-secondary-text">{t("Durchschnitt", "Average")}</span>
                </div>
                <span className="muted">
                  {t("Min.", "Min")} {num(r.min)} · {t("Max.", "Max")} {num(r.max)}
                </span>
              </div>
            )}
            {bars(r.bars, r.answered)}
          </>
        );
      case "ranking":
        return (
          <ol className="m-0 display-grid gap-1 pl-5.5">
            {r.items.map((i) => (
              <li key={i.label}>
                <span>{i.label}</span>
                <span className="muted ml-2 text-sm-plus">
                  {t("Ø Platz", "Avg. place")} {num(i.average)}
                </span>
              </li>
            ))}
          </ol>
        );
      case "matrix":
        return (
          <div className="overflow-x-auto">
            <table className="border-collapse text-md tabular-nums">
              <thead>
                <tr>
                  <th scope="col" className={CELL} />
                  {r.columns.map((c) => (
                    <th scope="col" key={c} className={CELL}>
                      {c}
                    </th>
                  ))}
                  <th scope="col" className={CELL}>Ø</th>
                </tr>
              </thead>
              <tbody>
                {r.rows.map((row) => {
                  const total = row.counts.reduce((a, b) => a + b, 0) || 1;
                  return (
                    <tr key={row.label}>
                      <th scope="row" className={cn(CELL, "text-left font-medium")}>{row.label}</th>
                      {row.counts.map((n, i) => (
                        <td key={i} className={cn(CELL, "bg-heat")} style={heat(n / total)}>
                          {n}
                        </td>
                      ))}
                      <td className={cn(CELL, "bg-heat")}>{num(row.average)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        );
      case "text":
        return r.answers.length ? (
          <ul className="m-0 display-grid max-h-80 list-none gap-1.5 overflow-auto p-0">
            {r.answers.map((a, i) => (
              <li key={i} className="whitespace-pre-wrap rounded-[0.5rem] bg-surface px-2.5 py-2 text-md-plus wrap-anywhere">{a}</li>
            ))}
          </ul>
        ) : (
          <p className="muted">{t("Keine Antworten.", "No answers.")}</p>
        );
      case "files":
        return <p className="muted">{t(`${r.answered} Antworten mit Dateien – in den Einträgen.`, `${r.answered} answers with files – in the records.`)}</p>;
    }
  };
  return (
    <div className="survey-results display-grid gap-3.5">
      <div className="result-summary flex flex-wrap [align-items:end] gap-6">
        <div className="display-grid">
          <strong className={HERO}>{data.responses.toLocaleString(tag)}</strong>
          <span className="text-sm-plus text-secondary-text">{t("Antworten", "Answers")}</span>
        </div>
        {data.timeline.length > 1 && (
          <div className="flex max-w-105 flex-[1_1_12.5rem] [align-items:end] gap-0.5 h-12" role="img" aria-label={t(`Antworten pro Tag, höchstens ${peak}`, `Answers per day, at most ${peak}`)}>
            {data.timeline.map(([day, n]) => (
              <span key={day} className="min-w-0.75 flex-1 rounded-t-[0.1875rem] bg-primary" title={`${day}: ${n}`} style={{ height: `${Math.max(6, (n / peak) * 100)}%` }} />
            ))}
          </div>
        )}
      </div>
      {data.questions.map((r) => (
        <section key={r.q.id} className="display-grid gap-2.5 rounded-[0.75rem] border border-border px-4 py-3.5" aria-label={r.q.title}>
          <header className="flex flex-wrap justify-between gap-2">
            <h3 className="m-0 text-lg">{r.q.title || fields.find((f) => f.id === r.q.field)?.name}</h3>
            <span className="muted">
              {r.answered} {t("Antworten", "answers")}
            </span>
          </header>
          {body(r)}
        </section>
      ))}
    </div>
  );
}
