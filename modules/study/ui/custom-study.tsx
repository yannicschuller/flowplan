"use client";
// "Benutzerdefiniert lernen" (#814, docs/specs/flashcards.md §6.7): the
// dialog that chooses a custom study session and the session itself – the
// focus mode (./focus-core.tsx) with study.custom as its source.
// - Vergessene Karten / Vorausschauend wiederholen: rated as usual
//   (study.review, rescheduled as in Anki) unless "Nur üben" is ticked.
// - Neue Karten vorschauen / Pauken: always practice – nothing goes to the
//   server, the learning state stays as it is (modules/study/study-custom.ts).
// The session's queue lives here (sessionRate): Again (and in practice
// Hard) brings a card back after a few others. Needs a connection.
import { useMemo, useRef, useState } from "react";
import { Info } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Modal, api } from "@/modules/ui/ui/ui";
import { FocusSession, type FocusBackend, type Ready, type StudyCard } from "./focus-core";
import { StudySearchHelp } from "./search-help";
import { CUSTOM_LIMITS, reschedules, sessionRate, sessionStart, type CustomMode, type SessionQueue } from "@/modules/study/study-custom";
import { cardKey } from "@/modules/study/study-queue";
import type { Memory } from "@/modules/study/fsrs";
import { localZone } from "@/modules/ui/ui/format";

// Tailwind (unit U4+): the dialog's fields (a label over its field) and the
// kinds of session as choices with a frame, blue when chosen.
const FIELD = "display-grid gap-1";
const MODE =
  "flex cursor-pointer items-start gap-2.5 rounded-control border border-border px-2.5 py-2 has-[input:checked]:border-primary has-[input:checked]:[background:var(--blue-light)]";

export type CustomStudyChoice = { mode: CustomMode; days: number; limit: number; query: string; reschedule: boolean };

export function CustomStudyDialog({ onClose, onStart }: { onClose: () => void; onStart: (choice: CustomStudyChoice) => void }) {
  const t = useT();
  const [mode, setMode] = useState<CustomMode>("forgotten"),
    [days, setDays] = useState("1"),
    [limit, setLimit] = useState(String(CUSTOM_LIMITS.cards.default)),
    [query, setQuery] = useState("is:due"),
    [practiceOnly, setPracticeOnly] = useState(false);
  const n = Math.round(Number(days)),
    max = Math.round(Number(limit));
  const withDays = mode === "forgotten" || mode === "ahead";
  const validDays = !withDays || (Number.isFinite(n) && n >= CUSTOM_LIMITS.days.min && n <= CUSTOM_LIMITS.days.max);
  const validLimit = Number.isFinite(max) && max >= CUSTOM_LIMITS.cards.min && max <= CUSTOM_LIMITS.cards.max;
  const modes: [CustomMode, string, string][] = [
    ["forgotten", t("Vergessene Karten wiederholen", "Review forgotten cards"), t("Karten, die du in den letzten Tagen mit „Nochmal“ bewertet hast.", "Cards you rated “Again” in the last days.")],
    ["ahead", t("Vorausschauend wiederholen", "Review ahead"), t("Karten, die erst in den nächsten Tagen fällig werden – etwa vor einer Prüfung.", "Cards that only come due in the next days – before an exam, say.")],
    ["preview", t("Neue Karten vorschauen", "Preview new cards"), t("Neue Karten ansehen, ohne sie zu lernen: sie bleiben neu.", "Look at new cards without learning them: they stay new.")],
    ["cram", t("Pauken", "Cram"), t("Karten nach Schlagwort oder Lernstand üben, ohne sie neu zu planen.", "Practise cards by tag or learning state without rescheduling them.")],
  ];
  const rescheduled = reschedules(mode, !practiceOnly);
  return (
    <Modal open onClose={onClose} title={t("Benutzerdefiniert lernen", "Custom study")} sheet>
      <form
        className="display-grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!validDays || !validLimit) return;
          onStart({ mode, days: withDays ? n : 1, limit: max, query: query.trim(), reschedule: rescheduled });
        }}
      >
        <fieldset className="display-grid m-0 gap-1.5 p-0 [border:0]">
          <legend className="sr-only">{t("Art der Sitzung", "Kind of session")}</legend>
          {modes.map(([value, label, hint]) => (
            <label key={value} className={MODE}>
              <input type="radio" name="study-custom-mode" className="mt-0.75" value={value} checked={mode === value} onChange={() => setMode(value)} />
              <span className="display-grid gap-0.5">
                <strong>{label}</strong>
                <small className="muted">{hint}</small>
              </span>
            </label>
          ))}
        </fieldset>
        {withDays && (
          <label className={FIELD}>
            {mode === "forgotten" ? t("In den letzten … Tagen", "In the last … days") : t("Fällig in den nächsten … Tagen", "Due in the next … days")}
            <input type="number" min={CUSTOM_LIMITS.days.min} max={CUSTOM_LIMITS.days.max} value={days} onChange={(e) => setDays(e.target.value)} />
          </label>
        )}
        {mode === "cram" && (
          <>
            <label className={FIELD}>
              {t("Welche Karten", "Which cards")}
              <input type="search" value={query} placeholder={t("z. B. tag:biologie is:review", "e.g. tag:biology is:review")} onChange={(e) => setQuery(e.target.value)} spellCheck={false} autoCapitalize="off" />
            </label>
            <StudySearchHelp />
          </>
        )}
        <label className={FIELD}>
          {t("Höchstens … Karten", "At most … cards")}
          <input type="number" min={CUSTOM_LIMITS.cards.min} max={CUSTOM_LIMITS.cards.max} value={limit} onChange={(e) => setLimit(e.target.value)} />
        </label>
        {withDays && (
          <label className="checkbox-label">
            <input type="checkbox" checked={practiceOnly} onChange={(e) => setPracticeOnly(e.target.checked)} />
            {t("Nur üben – Karten nicht neu planen", "Practice only – don't reschedule cards")}
          </label>
        )}
        <p className="muted m-0 flex items-start gap-1.5 text-md">
          <Info aria-hidden size={16} className="mt-0.5 flex-none" />{" "}
          {rescheduled
            ? t(
                "Deine Wertungen planen die Karten neu, wie beim normalen Lernen, und zählen zu den heutigen Wiederholungen. FSRS berücksichtigt, dass du früher wiederholst.",
                "Your ratings reschedule the cards as in normal study and count toward today's reviews. FSRS takes into account that you review early.",
              )
            : t("Nur Übung: Deine Wertungen ändern nichts an Fälligkeit, Intervall oder Stabilität der Karten.", "Practice only: your ratings change nothing about the cards' due dates, intervals or stability.")}
        </p>
        <div className="modal-actions">
          <button type="button" className="button" onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button className="button primary" disabled={!validDays || !validLimit}>
            {t("Sitzung starten", "Start session")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

type CustomAnswer = Ready & { custom: { mode: CustomMode; days: number; reschedule: boolean; query?: string } };
const keyOf = (card: StudyCard) => cardKey(card.rowId, card.sub);
// Each card counted once.
function countsOf(queue: StudyCard[]) {
  const counts = { new: 0, learning: 0, review: 0 };
  const seen = new Set<string>();
  for (const card of queue) {
    if (seen.has(keyOf(card))) continue;
    seen.add(keyOf(card));
    counts[!card.memory ? "new" : card.memory.state === 2 ? "review" : "learning"]++;
  }
  return counts;
}

export function CustomStudyFocus({ pageId, viewId, title, choice, onClose }: { pageId: string; viewId?: string; title: string; choice: CustomStudyChoice; onClose: () => void }) {
  const t = useT();
  const [zone] = useState(localZone);
  const session = useRef<{ base: CustomAnswer | null; queue: SessionQueue<StudyCard>; before: SessionQueue<StudyCard>[]; reschedule: boolean }>({ base: null, queue: sessionStart([]), before: [], reschedule: false });
  const [practice, setPractice] = useState(!reschedules(choice.mode, choice.reschedule));
  const backend = useMemo<FocusBackend>(() => {
    const view = (): Ready => {
      const s = session.current;
      // One card at a time: the session's queue decides what comes next.
      return { ...s.base!, counts: countsOf(s.queue.queue), nextDue: null, cards: s.queue.queue.slice(0, 1) };
    };
    const view0 = viewId ? { viewId } : {};
    return {
      custom: { practice },
      load: async () => {
        const s = session.current;
        if (!s.base) {
          const answer = await api<CustomAnswer>("/api/command", {
            action: "study.custom",
            pageId,
            mode: choice.mode,
            ...((choice.mode === "forgotten" || choice.mode === "ahead") && { days: choice.days }),
            limit: choice.limit,
            ...(choice.mode === "cram" && { query: choice.query }),
            reschedule: choice.reschedule,
            zone,
            ...view0,
          });
          s.base = {
            ...answer,
            // What the focus mode reads of a deck besides the cards.
            limits: { new: 0, review: 0 },
            done: { new: 0, review: 0, all: 0 },
            prefs: { newPerDay: null, reviewsPerDay: null, retention: null, moreToday: { new: 0, review: 0 } },
            deckDefaults: { newPerDay: 0, reviewsPerDay: 0, retention: answer.params.retention },
            states: { new: 0, learning: 0, review: 0 },
          };
          s.queue = sessionStart(answer.cards);
          s.reschedule = answer.custom.reschedule;
          setPractice(!answer.custom.reschedule);
        }
        return view();
      },
      rate: async ({ card, rating, reviewId, durationMs }) => {
        const s = session.current;
        let updated: StudyCard | undefined;
        if (s.reschedule) {
          // An ordinary review: FSRS schedules it from the real time.
          const answer = await api<{ review: { memory: Memory } }>("/api/command", { action: "study.review", id: reviewId, pageId, rowId: card.rowId, sub: card.sub, rating, zone, durationMs, ...view0 });
          updated = { ...card, memory: answer.review.memory };
        }
        s.before = [...s.before, s.queue].slice(-20);
        s.queue = sessionRate(s.queue, keyOf(card), keyOf, rating, { reschedule: s.reschedule, updated });
        return { deck: view() };
      },
      undo: async (last) => {
        const s = session.current;
        if (s.reschedule) await api("/api/command", { action: "study.undo", pageId, reviewId: last.reviewId, zone, ...view0 });
        s.queue = s.before.at(-1) ?? s.queue;
        s.before = s.before.slice(0, -1);
        return { deck: view(), card: last.card };
      },
    };
    // The choice is fixed for the session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageId, viewId, zone, practice]);
  const names = {
    forgotten: t("Vergessene Karten", "Forgotten cards"),
    ahead: t("Vorausschauend", "Reviewing ahead"),
    preview: t("Vorschau", "Preview"),
    cram: t("Pauken", "Cram"),
  } satisfies Record<CustomMode, string>;
  return (
    <FocusSession
      pageId={pageId}
      title={`${title} · ${names[choice.mode]}`}
      onClose={onClose}
      backend={backend}
      notice={
        practice ? (
          <p className="study-notice mx-auto mt-2 mb-0 text-center text-study-good" role="note">
            {t("Nur Übung – dein Lernstand bleibt unverändert.", "Practice only – your learning state stays unchanged.")}
          </p>
        ) : null
      }
    />
  );
}
