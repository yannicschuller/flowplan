"use client";
// Dialogs of the card actions (#811, docs/specs/flashcards.md §6.6), loaded
// when one opens – from the focus mode (./focus-core.tsx) and the card list
// (./card-list.tsx):
// - "Karteninfo": the card's sides, the person's own state (due, interval,
//   stability, difficulty, retrievability, lapses, marks) and its history –
//   every rating with its date and the manual changes (study.info).
// - "Fälligkeit festlegen": a date or "in N days" (study.card op "due").
// Both sit above the focus mode (class study-over, app/study.css).
import { clockOptions } from "@/lib/clock";
import { handwritingText } from "@/lib/study-handwriting";
import { useEffect, useState } from "react";
import { Flag } from "@phosphor-icons/react";
import { useT } from "../i18n";
import { Modal, api } from "../ui";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { addDays } from "@/lib/study-day";
import { FLAG_NAMES } from "@/lib/study-actions";
import { studyZoneNow } from "./focus-core";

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
  flag: number;
  leech: boolean;
  reviews: {
    id: string;
    at: number;
    rating: number;
    stateBefore: string;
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
  } as Record<string, string>;
}
export function useFlagName() {
  const t = useT();
  return (flag: number) => (flag >= 1 && flag <= 4 ? t(FLAG_NAMES[flag as 1].de, FLAG_NAMES[flag as 1].en) : t("Keine", "None"));
}
const dateText = (ms: number) =>
  new Date(ms).toLocaleString(LOCALE_TAG, clockOptions({
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }));
const dayText = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString(LOCALE_TAG, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
export const dueText = (due: string | number | null) => (due === null ? "–" : typeof due === "string" ? dayText(due) : dateText(due));
const number = (n: number, digits = 1) => n.toLocaleString(LOCALE_TAG, { maximumFractionDigits: digits });

export function CardInfoDialog({ pageId, rowId, sub, onClose }: { pageId: string; rowId: string; sub: string; onClose: () => void }) {
  const t = useT();
  const states = useStateNames();
  const flagName = useFlagName();
  const [info, setInfo] = useState<Info | null>(null),
    [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    api<Info>("/api/command", {
      action: "study.info",
      pageId,
      rowId,
      sub,
      zone: studyZoneNow(),
    })
      .then((i) => live && setInfo(i))
      .catch((e) => live && setError((e as Error).message));
    return () => {
      live = false;
    };
  }, [pageId, rowId, sub]);
  const ratings: Record<number, string> = {
    1: t("Nochmal", "Again"),
    2: t("Schwer", "Hard"),
    3: t("Gut", "Good"),
    4: t("Leicht", "Easy"),
  };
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
        const day = (e.value as { day?: string } | null)?.day;
        return day ? t(`Fällig am ${dayText(day)}`, `Due on ${dayText(day)}||cards`) : t("Fälligkeit festgelegt", "Due date set");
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
          {error}
        </p>
      )}
      {!info && !error && <p className="muted">{t("Wird geladen …", "Loading …")}</p>}
      {info && (
        <>
          <p className="study-info-front">{handwritingText(info.front, t("[Handschrift]", "[Handwriting]")) || "–"}</p>
          {info.back && <p className="muted study-info-back">{handwritingText(info.back, t("[Handschrift]", "[Handwriting]"))}</p>}
          <dl className="study-info-grid">
            <div>
              <dt>{t("Zustand", "State")}</dt>
              <dd>{states[info.state]}</dd>
            </div>
            <div>
              <dt>{t("Hinzugefügt", "Added")}</dt>
              <dd>{info.added ? dateText(info.added) : "–"}</dd>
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
                {info.flag ? <Flag aria-hidden weight="fill" className={`study-flag flag-${info.flag}`} /> : null} {flagName(info.flag)}
              </dd>
            </div>
          </dl>
          {(info.suspended || info.buried || info.leech) && (
            <p className="study-marks">
              {info.suspended && <span className="study-badge">{t("Ausgesetzt", "Suspended")}</span>}
              {info.buried && <span className="study-badge">{t("Bis morgen zurückgestellt", "Buried until tomorrow")}</span>}
              {info.leech && <span className="study-badge leech">{t("Lernbremse", "Leech")}</span>}
            </p>
          )}
          <h3 className="study-info-heading">{t("Verlauf", "History")}</h3>
          {info.reviews.length === 0 ? (
            <p className="muted">{t("Noch nicht gelernt.", "Not studied yet.")}</p>
          ) : (
            <div className="study-info-table-wrap" tabIndex={0} role="group" aria-label={t("Verlauf", "History")}>
              <table className="study-info-table">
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
                      <td>{dateText(r.at)}</td>
                      <td>
                        <span className={`study-rating-tag rating-${r.rating}`}>{ratings[r.rating]}</span>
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
              <h3 className="study-info-heading">{t("Änderungen", "Changes")}</h3>
              <ul className="study-info-events">
                {info.events.map((e, i) => (
                  <li key={i}>
                    <span className="muted">{dateText(e.at)}</span> {eventText(e)}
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
        <fieldset className="study-due-modes">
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
            <input type="date" min={today} value={date} onChange={(e) => setDate(e.target.value)} />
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
