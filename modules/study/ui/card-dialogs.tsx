"use client";
// Dialogs of the card actions (#811, docs/specs/flashcards.md §6.6), loaded
// when one opens – from the focus mode (./focus-core.tsx) and the card list
// (./card-list.tsx):
// - "Karteninfo": the card's sides, the person's own state (due, interval,
//   stability, difficulty, retrievability, lapses, marks) and its history –
//   every rating with its date and the manual changes (study.info).
// - "Fälligkeit festlegen": a date or "in N days" (study.card op "due").
// Both sit above the focus mode (class study-over, app/study.css).
import { DatePart } from "@/modules/ui/ui/date-part";
import { displayDateTime } from "@/modules/shared/display-date";
import { handwritingText } from "@/modules/study/study-handwriting";
import { useState } from "react";
import { usePanelQuery } from "@/modules/ui/ui/query-boundary";
import { Flag } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Modal, api } from "@/modules/ui/ui/ui";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { addDays } from "@/modules/study/study-day";
import { FLAG_NAMES, type Flag as CardFlag } from "@/modules/study/study-actions";
import { localZone } from "@/modules/ui/ui/format";
import { z } from "zod";
import type { StudyRating } from "@/modules/study/fsrs";
import { FLAG_COLOR, flagOf } from "./flag-color";


// Tailwind (unit U4+). A mark of the card (suspended, buried, leech) as a
// pill; `no-select` as the old class (study-badge) took the chrome rule
// [class*="badge"] of app/globals.css. The same in ./card-list.tsx.
const MARKS = "mx-0 mt-1 mb-0 inline-flex flex-wrap gap-1";
const BADGE = "no-select inline-block rounded-control border px-1.75 py-px text-sm";
const BADGE_PLAIN = `${BADGE} border-border text-muted-foreground`;
const BADGE_LEECH = `${BADGE} border-current text-study-again`;
// The history's table: a line under each cell, the head muted.
const INFO_TABLE =
  "study-info-table w-full border-collapse text-md [&_:is(th,td)]:border-b [&_:is(th,td)]:border-b-border [&_:is(th,td)]:px-2 [&_:is(th,td)]:py-1.5 [&_:is(th,td)]:text-left [&_:is(th,td)]:align-top [&_th]:font-medium [&_th]:whitespace-nowrap [&_th]:text-muted-foreground";

type Info = {
  front: string;
  back: string;
  kind: string | null;
  added: number | null;
  state: "new" | "learning" | "review" | "relearning";
  memory: {
    stability: number;
    difficulty: number;
    reps: number;
    lapses: number;
    lastReview: number;
  } | null;
  due: string | number | null;
  interval: number | null;
  retrievability: number | null;
  suspended: boolean;
  buried: boolean;
  flag: CardFlag;
  leech: boolean;
  reviews: {
    id: string;
    at: number;
    rating: StudyRating;
    stateBefore: Info["state"];
    interval: number;
    stability: number;
    difficulty: number;
    durationMs: number | null;
    source: string;
  }[];
  events: { kind: string; at: number; value: unknown }[];
};

export function useStateNames() {
  const t = useT();
  return {
    new: t("Neu", "New"),
    learning: t("Lernphase", "Learning"),
    review: t("Wiederholung", "Review||card state"),
    relearning: t("Wiederlernen", "Relearning"),
  } satisfies Record<Info["state"], string>;
}
function useFlagName() {
  const t = useT();
  return (value: number) => {
    const flag = flagOf(value);
    return flag ? t(FLAG_NAMES[flag].de, FLAG_NAMES[flag].en) : t("Keine", "None");
  };
}
const dueEvent = z.object({ day: z.string() });
export const dueText = (due: string | number | null) => (due === null ? "–" : Number.isFinite(due) ? displayDateTime(Number(due)) : String(due));
const number = (n: number, digits = 1) => n.toLocaleString(LOCALE_TAG, { maximumFractionDigits: digits });

export function CardInfoDialog({ pageId, rowId, sub, onClose }: { pageId: string; rowId: string; sub: string; onClose: () => void }) {
  const t = useT();
  const states = useStateNames();
  const flagName = useFlagName();
  const zone = localZone();
  const { data: info, error } = usePanelQuery(["study-info", pageId, rowId, sub, zone], (signal) =>
    api<Info>("/api/command", { action: "study.info", pageId, rowId, sub, zone }, {}, signal),
  );
  const ratings = {
    1: t("Nochmal", "Again"),
    2: t("Schwer", "Hard"),
    3: t("Gut", "Good"),
    4: t("Leicht", "Easy"),
  } satisfies Record<StudyRating, string>;
  const days = (n: number) => (n === 1 ? t("1 Tag", "1 day") : t(`${number(n)} Tage`, `${number(n)} days`));
  const interval = (d: number) => (d < 1 ? t(`${Math.max(1, Math.round(d * 1440))} Min`, `${Math.max(1, Math.round(d * 1440))} min`) : days(d));
  const eventText = (e: Info["events"][number]) => {
    switch (e.kind) {
      case "suspend":
        return t("Ausgesetzt", "Suspended");
      case "unsuspend":
        return t("Wieder aufgenommen", "Unsuspended");
      case "bury":
        return t("Bis morgen zurückgestellt", "Buried until tomorrow");
      case "unbury":
        return t("Zurückgeholt", "Unburied");
      case "flag":
        return Number(e.value) ? t(`Markiert: ${flagName(Number(e.value))}`, `Flagged: ${flagName(Number(e.value))}`) : t("Markierung entfernt", "Flag removed");
      case "reset":
        return t("Zurückgesetzt – wieder neu", "Reset – new again");
      case "due": {
        const day = dueEvent.safeParse(e.value).data?.day;
        return day ? t(`Fällig am ${day}`, `Due on ${day}||cards`) : t("Fälligkeit festgelegt", "Due date set");
      }
      case "leech":
        return e.value === "suspend" ? t("Lernbremse – ausgesetzt", "Leech – suspended") : t("Lernbremse", "Leech");
      default:
        return e.kind;
    }
  };
  return (
    <Modal open onClose={onClose} title={t("Karteninfo", "Card info")} wide sheet className="study-over study-card-info">
      {error && (
        <p className="study-error" role="alert">
          {error.message}
        </p>
      )}
      {!info && !error && <p className="muted">{t("Wird geladen …", "Loading …")}</p>}
      {info && (
        <>
          <p className="m-0 font-semibold wrap-anywhere">{handwritingText(info.front, t("[Handschrift]", "[Handwriting]")) || "–"}</p>
          {info.back && <p className="muted mx-0 mt-1 mb-0 wrap-anywhere">{handwritingText(info.back, t("[Handschrift]", "[Handwriting]"))}</p>}
          <dl className="mx-0 mt-4 mb-2 display-grid grid-cols-[repeat(auto-fill,minmax(9.375rem,1fr))] gap-x-4 gap-y-2.5 [&_dd]:mx-0 [&_dd]:mt-0.5 [&_dd]:mb-0 [&_dd]:flex [&_dd]:items-center [&_dd]:gap-1 [&_dt]:text-sm [&_dt]:text-muted-foreground">
            <div>
              <dt>{t("Zustand", "State")}</dt>
              <dd>{states[info.state]}</dd>
            </div>
            <div>
              <dt>{t("Hinzugefügt", "Added")}</dt>
              <dd>{info.added ? displayDateTime(info.added) : "–"}</dd>
            </div>
            <div>
              <dt>{t("Fällig", "Due||cards")}</dt>
              <dd>{dueText(info.due)}</dd>
            </div>
            <div>
              <dt>{t("Intervall", "Interval")}</dt>
              <dd>{info.interval === null ? "–" : days(info.interval)}</dd>
            </div>
            <div>
              <dt>{t("Stabilität", "Stability")}</dt>
              <dd>{info.memory ? days(info.memory.stability) : "–"}</dd>
            </div>
            <div>
              <dt>{t("Schwierigkeit", "Difficulty")}</dt>
              <dd>{info.memory ? `${number(info.memory.difficulty)} / 10` : "–"}</dd>
            </div>
            <div>
              <dt>{t("Abrufwahrscheinlichkeit", "Retrievability")}</dt>
              <dd>{info.retrievability === null ? "–" : `${Math.round(info.retrievability * 100)} %`}</dd>
            </div>
            <div>
              <dt>{t("Wiederholungen", "Reviews")}</dt>
              <dd>{info.memory?.reps ?? 0}</dd>
            </div>
            <div>
              <dt>{t("Vergessen", "Lapses")}</dt>
              <dd>{info.memory?.lapses ?? 0}</dd>
            </div>
            <div>
              <dt>{t("Markierung", "Flag")}</dt>
              <dd>
                {info.flag ? <Flag aria-hidden weight="fill" className={`study-flag flag-${info.flag} ${FLAG_COLOR[info.flag]}`} /> : null} {flagName(info.flag)}
              </dd>
            </div>
          </dl>
          {(info.suspended || info.buried || info.leech) && (
            <p className={MARKS}>
              {info.suspended && <span className={BADGE_PLAIN}>{t("Ausgesetzt", "Suspended")}</span>}
              {info.buried && <span className={BADGE_PLAIN}>{t("Bis morgen zurückgestellt", "Buried until tomorrow")}</span>}
              {info.leech && <span className={BADGE_LEECH}>{t("Lernbremse", "Leech")}</span>}
            </p>
          )}
          <h3 className="mx-0 mt-4.5 mb-1.5 text-md">{t("Verlauf", "History")}</h3>
          {info.reviews.length === 0 ? (
            <p className="muted">{t("Noch nicht gelernt.", "Not studied yet.")}</p>
          ) : (
            <div className="max-w-full overflow-x-auto">
              <table className={INFO_TABLE}>
                <thead>
                  <tr>
                    <th scope="col">{t("Datum", "Date")}</th>
                    <th scope="col">{t("Wertung", "Rating")}</th>
                    <th scope="col">{t("Art", "Type")}</th>
                    <th scope="col">{t("Intervall", "Interval")}</th>
                    <th scope="col">{t("Stabilität", "Stability")}</th>
                    <th scope="col">{t("Schwierigkeit", "Difficulty")}</th>
                    <th scope="col">{t("Zeit", "Time||duration")}</th>
                  </tr>
                </thead>
                <tbody>
                  {info.reviews.map((r) => (
                    <tr key={r.id}>
                      <td>{displayDateTime(r.at)}</td>
                      <td>
                        <span className={`rating-${r.rating} font-semibold text-rating`}>{ratings[r.rating]}</span>
                      </td>
                      <td>{states[r.stateBefore] ?? r.stateBefore}</td>
                      <td>{interval(r.interval)}</td>
                      <td>{days(r.stability)}</td>
                      <td>{number(r.difficulty)}</td>
                      <td>{r.durationMs === null ? "–" : `${number(r.durationMs / 1000)} s`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {info.events.length > 0 && (
            <>
              <h3 className="mx-0 mt-4.5 mb-1.5 text-md">{t("Änderungen", "Changes")}</h3>
              <ul className="m-0 display-grid list-none gap-1 p-0">
                {info.events.map((e, i) => (
                  <li key={i}>
                    <span className="muted">{displayDateTime(e.at)}</span> {eventText(e)}
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </Modal>
  );
}

// "Fälligkeit festlegen": in N days (0 today) or on a date, today or later.
export function DueDateDialog({ count, today, onClose, onSubmit }: { count: number; today: string; onClose: () => void; onSubmit: (due: { days: number } | { date: string }) => Promise<void> }) {
  const t = useT();
  const [mode, setMode] = useState<"days" | "date">("days"),
    [days, setDays] = useState("1"),
    [date, setDate] = useState(addDays(today, 1)),
    [busy, setBusy] = useState(false);
  const n = Math.round(Number(days));
  const valid = mode === "days" ? days.trim() !== "" && Number.isFinite(n) && n >= 0 && n <= 36500 : /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= today;
  return (
    <Modal open onClose={onClose} title={t("Fälligkeit festlegen", "Set due date")} sheet className="study-over study-due-dialog">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!valid) return;
          setBusy(true);
          try {
            await onSubmit(mode === "days" ? { days: n } : { date });
          } finally {
            setBusy(false);
          }
        }}
      >
        <p className="muted">
          {count === 1
            ? t("Die Karte kommt an diesem Tag zur Wiederholung. Neue Karten lernst du zuerst.", "The card comes up for review on that day. New cards are studied first.")
            : t(`${count} Karten kommen an diesem Tag zur Wiederholung. Neue Karten lernst du zuerst.`, `${count} cards come up for review on that day. New cards are studied first.`)}
        </p>
        <fieldset className="mx-0 my-2 flex flex-wrap gap-4 p-0 [border:0]">
          <legend className="sr-only">{t("Fälligkeit", "Due date")}</legend>
          <label className="checkbox-label">
            <input type="radio" name="study-due-mode" checked={mode === "days"} onChange={() => setMode("days")} />
            {t("In Tagen", "In days")}
          </label>
          <label className="checkbox-label">
            <input type="radio" name="study-due-mode" checked={mode === "date"} onChange={() => setMode("date")} />
            {t("Am Datum", "On a date")}
          </label>
        </fieldset>
        {mode === "days" ? (
          <label>
            {t("Tage ab heute (0 = heute)", "Days from today (0 = today)")}
            <input type="number" min={0} max={36500} value={days} onChange={(e) => setDays(e.target.value)} autoFocus />
          </label>
        ) : (
          <label>
            {t("Datum", "Date")}
            <DatePart type="date" min={today} value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
        )}
        <div className="modal-actions">
          <button type="button" className="button" onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button className="button primary" disabled={busy || !valid}>
            {t("Festlegen", "Set")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
