"use client";
// The focus mode of a study session (docs/specs/flashcards.md §6): a layer
// with one card at a time. Where the cards come from and where a rating
// goes is the caller's (`backend`): the app's session with the server and
// the offline copy (./focus.tsx StudyFocus), or the practice of a public
// link with its state in the browser (./public-practice.tsx).
//
// - Space or Enter (or a tap on the card) reveals the answer; then 1–4 rate
//   it Again / Hard / Good / Easy, Space or Enter is Good. Z (⌘Z / Ctrl+Z)
//   undoes the last rating, H shows the hint, Escape ends the session.
// - On touch screens a revealed card is swiped: left Again, right Good, up
//   Easy, down Hard, past 30 % of its width (height). A swipe that starts
//   within 24 px of the screen's edge is the system's or the app's (back,
//   sidebar) and leaves the card alone. The buttons are always there. On an
//   image occlusion card two fingers zoom the picture, and zoomed in one
//   finger pans it (./occlusion-zoom.ts claims those gestures).
// - The intervals under the buttons come from modules/study/fsrs, its fuzz seeded with
//   the card and its count of reviews – the same the backend computes for
//   the rating.
// - The answer time is measured while the tab is visible, capped at 60 s.
// - A dialog (aria-modal): the app's back gesture ends the session
//   (modules/settings-kit/app-back.ts); motion follows the person's setting.
// - Card types (§5): a cloze card hides its gaps and shows them filled
//   when revealed; a typed card asks for the answer in a field (Enter
//   checks, the comparison suggests a rating), a multiple choice card
//   offers its options (A–E, shuffled per review), an image occlusion card
//   shows its picture with the masks asked covered and opens them. The
//   suggestion is preselected – Space or Enter takes it – but every rating
//   stays open.
// - Only learning cards later today left: a wait screen counts down to the
//   next one and offers "Früher zeigen" (the queue with `ahead`).
// - `next`: the deck after this one (#study, "Alle fälligen lernen").
// - Card actions (#811, `backend.actions`; none on a public link): the menu
//   "…" and keys as in Anki – E edits the record, I shows the card info,
//   - buries the card until tomorrow, @ suspends it, Ctrl/⌘+1–4 sets (or
//   takes away) a flag; reset and the due date are in the menu. A card
//   buried, suspended, reset or moved leaves the session; Z undoes the last
//   rating or action alike. Without a connection the actions are off.
// - "Notizzettel" (#812, S or the pencil in the bar): a transparent sheet
//   over the card to write on (./scratchpad.tsx, loaded on first use),
//   blank again with every card, never saved; Escape closes it first.
// - Custom study (#814, `backend.custom`, ./custom-study.tsx): a session
//   beside the day's queue; with `practice` its ratings reschedule nothing,
//   so the buttons say what happens in the session (again soon / done)
//   instead of an interval.
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { clockOptions } from "@/modules/ui/clock";
import { useCallback, useEffectEvent, useMemo, useRef, useState, type ReactNode } from "react";
import dynamic from "@/modules/ui/ui/lazy-view";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { MenuContent } from "@/modules/ui/ui/menu-sheet";
import { ArrowCounterClockwise, DotsThree, Fire, Flag, Hourglass, Lightbulb, NotePencil, X } from "@phosphor-icons/react";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { localeTag } from "@/modules/i18n/i18n";
import { CHOICE_KEYS, ChoiceOptions, Side, TypedVerdict, choiceOrder } from "./card-parts";
import { FLAG_COLOR, flagOf } from "./flag-color";
import { OcclusionImage } from "./occlusion-image";
import type { ShownCard, ShownSide } from "@/modules/study/study-content";
import { compareTyped, type TypedResult } from "@/modules/study/study-compare";
import { fsrsCardId, intervalOf, preview, type FsrsParams, type Memory, type StudyRating } from "@/modules/study/fsrs";
import { intervalText, minutesText } from "@/modules/study/study-interval";
import type { DeckOptions, TypedCompare } from "@/modules/shared/study-schema";
import { FLAG_NAMES, type CardOp } from "@/modules/study/study-actions";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import { CardMenuItems, type CardOpRequest } from "./card-menu";
import { SideTools, speak, stopSpeaking } from "./speak";
import { speaksAuto, speechLang, speechText } from "@/modules/study/study-speech";
import { localZone } from "@/modules/ui/ui/format";
import { DEFAULT_DAY_START } from "@/modules/study/study-day";
import { LEARN_AHEAD_MS } from "@/modules/study/study-queue";
import { MAX_DURATION_MS } from "@/modules/study/study-offline";
import type { Fit } from "@/modules/study/fsrs/optimize";
import type { ModelInfo } from "@/modules/study/study-params";
import { useKeyboardHints } from "@/modules/ui/keyboard-hints";

// The scratchpad brings the ink engine: loaded when it is first opened.
const Scratchpad = dynamic(() => import("./scratchpad"), { ssr: false });

// The card info and the due date dialog (./card-dialogs.tsx): loaded when opened.
const CardInfoDialog = dynamic(() => import("./card-dialogs").then((m) => m.CardInfoDialog), { ssr: false });
const DueDateDialog = dynamic(() => import("./card-dialogs").then((m) => m.DueDateDialog), { ssr: false });

// Tailwind (unit U4+): the parts of the focus mode. Class names kept as hooks
// of tests, scenes and the style-snapshot states: study-focus, study-focus-count
// with new/learning/review/current, study-focus-main, study-card with revealed
// and swipe-1…4, study-front,
// study-back, study-context, study-extra, occlusion-answer, study-typed,
// study-typed-input, study-choices (the card's pointer handler), study-progress,
// study-ratings, study-rate with rating-1…4, study-reveal, study-hint,
// study-swipe-label, study-card-flag with flag-1…4, study-card-menu,
// study-scratch-toggle, study-summary-tile, study-spread-legend. rating-1…4
// set --rating (app/study.css, shared with card-dialogs.tsx); study-error is
// a rule of app/study.css (also the notebooks'); study-notice is a hook.
const COUNT_COLOR = { new: "text-study-new", learning: "text-study-learning", review: "text-study-review" } as const;
const RATING_BORDER = { 1: "border-study-again", 2: "border-study-hard", 3: "border-study-good", 4: "border-study-easy" } as const;
// The sizes of a side's text by where it sits (front, back, an example under the answer).
const FRONT_TEXT = "[&>.study-text]:text-[1.625rem] [&>.study-text]:leading-[1.35] study-phone:[&>.study-text]:text-[1.375rem]";
const SIDE = "outline-none text-center wrap-anywhere focus-visible:[outline:0.125rem_solid_var(--blue)] focus-visible:outline-offset-4 focus-visible:rounded-[0.5rem]";
const FRONT = `study-front ${SIDE} ${FRONT_TEXT}`;
// .study-back hr of the old CSS: every rule in the answer, also in a document side (it beat .document-editor hr).
const BACK_HR = "[&_hr]:[border-style:solid_none_none] [&_hr]:[border-width:0.0625rem_0_0] [&_hr]:border-t-border [&_hr]:m-0 [&_hr]:mb-4";
const BACK = `study-back ${SIDE} [&>.study-text]:text-[1.3125rem] [&>.study-text]:leading-[1.45] study-phone:[&>.study-text]:text-[1.125rem] ${BACK_HR}`;
const CONTEXT = "study-context text-center text-secondary-text text-lg";
const EXTRA = "study-extra mt-3.5 text-secondary-text";
const EXTRA_IN_BACK = `${EXTRA} [&>.study-text]:text-lg [&>.study-text]:leading-[1.45] study-phone:[&>.study-text]:text-[1.125rem]`;
const KBD = "study-phone:[&_kbd]:hidden";
const SUMMARY_MAIN = "justify-center text-center";
const SUMMARY_ACTIONS = "no-select display-grid flex-wrap gap-2.25 justify-center mt-2 grid-cols-[repeat(auto-fit,minmax(12.5rem,1fr))] w-[min(40rem,100%)]";
const SUMMARY_BUTTON = "justify-center min-h-11";
const SUMMARY_TILE = "study-summary-tile flex flex-col items-start gap-0.5 py-3 px-3.5 border border-border rounded-[0.75rem] [background:var(--surface)] text-left";
const SUMMARY_NUMBER = "inline-flex items-center gap-1.5 text-[1.5rem] font-[650] tabular-nums";
const SUMMARY_WORD = "text-md text-secondary-text";
const SUMMARY_TITLE = "font-display font-display-face text-[2.125rem] m-0";
const MAIN = "study-focus-main flex-1 min-h-0 flex flex-col items-center gap-4.5 pt-4.5 px-4 pb-5 overflow-auto";

export type StudyCard = ShownCard;
type Counts = { new: number; learning: number; review: number };
// `offline`: built on the device (modules/study/ui/offline.ts), `pending`:
// ratings of the deck waiting for the connection.
type Base = { pageId: string; title: string; userId?: string; zone: string; dayStart: number; day: string; dayEnd: number; now: number; offline?: boolean; pending?: number };
export type StudyFit = Fit;
export type StudyModel = ModelInfo & { groups?: number };
export type StudyOverview =
  | (Base & { configured: false })
  | (Base & {
      configured: true;
      blocked: "hidden" | null;
      settings?: { typedCompare?: Partial<TypedCompare> };
      params: FsrsParams;
      // The FSRS weights in use (§23) and, in the overview, the note to
      // optimise them.
      model?: StudyModel;
      optimizer?: { reviews: number; since: number | null; suggest: "first" | "again" | null };
      limits: { new: number; review: number };
      prefs: { newPerDay: number | null; reviewsPerDay: number | null; retention: number | null; moreToday: { new: number; review: number }; options?: Partial<DeckOptions> };
      deckDefaults: { newPerDay: number; reviewsPerDay: number; retention: number; options?: DeckOptions };
      // The deck options that apply to the person (#811).
      options?: DeckOptions;
      done: { new: number; review: number; all: number };
      counts: Counts;
      nextDue: number | null;
      total: number;
      states: { new: number; learning: number; review: number; suspended?: number; buried?: number };
      // Not in a custom session (#814).
      tomorrow?: number;
      cards: StudyCard[];
      // With no card left: the workspace's streak (the summary's tile).
      streak?: number;
    });
export type Ready = Extract<StudyOverview, { configured: true }>;

type SessionDeck = Omit<Ready, "prefs" | "deckDefaults">;
type SessionOverview = Exclude<StudyOverview, Ready> | SessionDeck;
const RATINGS = [1, 2, 3, 4] as const;

const EDGE = 24;
const UNDO_DEPTH = 20;

// The interval on a button: short ("10 Tage") and long ("in 10 Tagen"),
// modules/study/study-interval.ts.
function useNumberFormat() {
  const format = new Intl.NumberFormat(localeTag(useLocale()), { maximumFractionDigits: 1 });
  return (n: number) => format.format(n);
}

const sidePlain = (side: ShownSide) => ("html" in side ? new DOMParser().parseFromString(side.html, "text/html").body.textContent || "" : side.text);
const sameText = (a: string, b: string) => a.replace(/\s+/g, " ").trim().toLowerCase() === b.replace(/\s+/g, " ").trim().toLowerCase();
// A typed or multiple choice card: the back says nothing beyond the
// expected answer shown already (the comparison, the marked option).
const backRepeats = (card: StudyCard) => {
  const expected = card.typed?.answer ?? (card.choice ? card.choice.options[card.choice.correct] : undefined);
  return expected !== undefined && sameText(sidePlain(card.back), expected);
};
const kindOf = (card: StudyCard): keyof Counts => (!card.memory ? "new" : card.memory.state === 2 ? "review" : "learning");

type Shown = {
  card: StudyCard;
  reviewId: string;
  revealed: boolean;
  hint: boolean;
  // A typed card: the text and its comparison; a choice card: the pick.
  typed: string;
  result: TypedResult | null;
  picked: number | null;
  // The rating the answer suggests (Space and Enter take it).
  suggested: StudyRating | null;
};
// `offline`: the rating waits on the device (undone there). `action`: a
// card action (#811) instead of a rating – undone by its id.
type FocusDone = { reviewId: string; card: StudyCard; rating: StudyRating; wasNew: boolean; durationMs: number; offline?: boolean; action?: { id: string; op: CardOp } };
// The session's ratings for its summary (not capped like the undo history).
type Rated = { key: string; rating: StudyRating; wasNew: boolean };
// Where a session's cards come from and its ratings go. `load`: the next
// batch (`ahead`: learning cards due later today too); `rate` and `undo`
// answer with the deck's new counts (or null to keep them); `more`:
// "Heute mehr lernen" (none: no button).
export type FocusBackend = {
  load: (ahead: boolean) => Promise<SessionOverview>;
  rate: (review: { card: StudyCard; rating: StudyRating; reviewId: string; durationMs: number }) => Promise<{ deck: (SessionDeck & { review?: { leech?: { suspended: boolean } } }) | null; offline?: boolean }>;
  undo: (last: FocusDone) => Promise<{ deck: SessionDeck | null; card?: StudyCard | null }>;
  more?: () => Promise<void>;
  // A custom study session (#814): `practice` – ratings change no learning
  // state (modules/study/study-custom.ts).
  custom?: { practice: boolean };
  // Card actions (#811): `run` answers the deck's counts and the action's
  // id (null: nothing changed), `undo` takes it back; `edit` opens the
  // record (the session ends); `offline`: no connection now.
  actions?: {
    run: (card: StudyCard, request: CardOpRequest) => Promise<{ deck: Ready | null; id: string | null; leech?: boolean }>;
    undo: (id: string) => Promise<{ deck: Ready | null }>;
    edit?: (card: StudyCard) => void;
    offline: () => boolean;
  };
};
// Actions after which the card leaves the session.
const LEAVES: ReadonlySet<CardOp> = new Set(["bury", "suspend", "reset", "due"]);

export function FocusSession({
  pageId,
  title,
  onClose,
  onFinish,
  next,
  backend,
  notice,
  shareToken,
}: {
  pageId: string;
  title: string;
  onClose: () => void;
  onFinish?: () => void;
  next?: { title: string; start: () => void };
  backend: FocusBackend;
  // Shown under the progress bar (waiting ratings, the note of a public link).
  notice?: ReactNode;
  // Documents of a public link: their embeds through the share.
  shareToken?: string;
}) {
  const keyHints = useKeyboardHints();
  const t = useT();
  const locale = useLocale();
  const format = useNumberFormat();
  const intervalOfMemory = (memory: Memory, now: number, clock: { zone: string; dayStart: number }) => {
    const { unit, value } = intervalOf(memory, now, clock);
    return intervalText(unit, value, format, t);
  };
  const [deck, setDeck] = useState<SessionDeck | null>(null),
    [queue, setQueue] = useState<StudyCard[]>([]),
    [shown, setShown] = useState<Shown | null>(null),
    [phase, setPhase] = useState<"loading" | "card" | "wait" | "done">("loading"),
    [history, setHistory] = useState<FocusDone[]>([]),
    [rated, setRated] = useState<Rated[]>([]),
    [error, setError] = useState(""),
    [announce, setAnnounce] = useState(""),
    [swipe, setSwipe] = useState<StudyRating | null>(null),
    [position, setPosition] = useState(1),
    // A dialog of the card actions above the session (#811).
    [dialog, setDialog] = useState<null | "info" | "due">(null),
    [note, setNote] = useState(""),
    [menuOpen, setMenuOpen] = useState(false),
    // The scratchpad (#812): open until closed, blank with every card.
    [scratch, setScratch] = useState(false);
  const busy = useRef(false),
    root = useRef<HTMLDivElement>(null),
    cardRef = useRef<HTMLDivElement>(null),
    backRef = useRef<HTMLDivElement>(null),
    frontRef = useRef<HTMLDivElement>(null),
    typedRef = useRef<HTMLInputElement>(null),
    // The answer time: visible time since the card was shown.
    timer = useRef<{ spent: number; since: number | null }>({ spent: 0, since: null });
  const [zone] = useState(localZone);
  const [started] = useState(() => Date.now());
  const [clockNow, setClockNow] = useState(started);
  const show = useCallback((card: StudyCard | undefined, waiting = false) => {
    setClockNow(Date.now());
    if (!card) {
      setShown(null);
      setPhase(waiting ? "wait" : "done");
      return;
    }
    setShown({ card, reviewId: crypto.randomUUID(), revealed: false, hint: false, typed: "", result: null, picked: null, suggested: null });
    setPhase("card");
    timer.current = { spent: 0, since: document.visibilityState === "visible" ? performance.now() : null };
  }, []);
  // The next batch: learning cards due soon first, then reviews and new
  // cards within today's limits. `ahead`: learning cards due later today
  // too ("Früher zeigen").
  const load = useCallback(async (ahead = false, signal?: AbortSignal) => {
      const batch = await backend.load(ahead);
      if (signal?.aborted) return;
      if (!batch.configured) {
        onClose();
        return;
      }
      setDeck(batch);
      setQueue(batch.cards.slice(1));
      show(batch.cards[0], !!batch.nextDue);
    }, [backend, onClose, show]);
  // Waiting for a learning card: on time (20 minutes ahead, as the queue
  // takes them), the next batch comes by itself.
  const loadBatch = useEffectEvent(load);
  useSubscription(() => {
    const nextDue = phase === "wait" ? deck?.nextDue : null;
    const tick = nextDue ? setInterval(() => setClockNow(Date.now()), 15_000) : undefined;
    const due = nextDue ? setTimeout(() => loadBatch().catch((e) => setError(e instanceof Error ? e.message : String(e))), Math.max(1000, nextDue - LEARN_AHEAD_MS - Date.now())) : undefined;
    return () => {
      clearInterval(tick);
      clearTimeout(due);
    };
  }, [phase, deck?.nextDue]);
  const currentLoadRef = useLiveRef(load);
  const firstBatch = useCallback(async (signal: AbortSignal) => {
    try {
      await currentLoadRef.current?.(false, signal);
    } catch (error) {
      throw error instanceof Error ? error : new Error(String(error));
    }
  }, [currentLoadRef]);
  useAbortableTask(firstBatch, {
    onError: (error) => {
      setError(error.message);
      setPhase("done");
    },
  });
  const focusSession = (node: HTMLDivElement | null) => {
    if (!node) return;
    root.current = node;
    node.focus();
    return () => {
      root.current = null;
      stopSpeaking();
      onFinish?.();
    };
  };
  useSubscription(() => {
    const visibility = () => {
      const now = performance.now();
      const state = timer.current;
      if (document.visibilityState === "visible") state.since = state.since ?? now;
      else if (state.since !== null) {
        state.spent += now - state.since;
        state.since = null;
      }
    };
    document.addEventListener("visibilitychange", visibility);
    return () => document.removeEventListener("visibilitychange", visibility);
  }, []);
  // Revealing checks a typed answer and keeps what it suggests.
  const showAnswer = useCallback((next: Shown) => {
    setClockNow(Date.now());
    setShown({ ...next, revealed: true });
    // Image occlusion: the labels of the masks asked, else which area opened.
    const occlusion = next.card.occlusion;
    const answer = sidePlain(next.card.back) || (occlusion ? t(`Bereich ${occlusion.index} von ${occlusion.total} aufgedeckt`, `Area ${occlusion.index} of ${occlusion.total} revealed`) : "");
    setAnnounce(t(`Antwort: ${answer}`, `Answer: ${answer}`).slice(0, 400));
  }, [t]);
  const compare = deck?.settings?.typedCompare;
  const reveal = useCallback(() => {
    if (!shown || shown.revealed) return;
    if (!shown.card.typed) return showAnswer(shown);
    const result = compareTyped(shown.typed, shown.card.typed.answer, compare);
    showAnswer({ ...shown, result, suggested: result.suggested });
  }, [shown, compare, showAnswer]);
  const pick = useCallback((index: number) => {
    if (!shown || shown.revealed || !shown.card.choice || shown.picked !== null) return;
    showAnswer({ ...shown, picked: index, suggested: index === shown.card.choice.correct ? 3 : 1 });
  }, [shown, showAnswer]);
  const choice = shown?.card.choice;
  const reviewId = shown?.reviewId;
  const order = useMemo(() => (choice && reviewId ? choiceOrder(choice.options, reviewId) : []), [choice, reviewId]);
  // Reading aloud (#815, ./speak.tsx): each side in its language; the deck
  // options control automatic speech. A fresh side key restarts its audio.
  const uiLang = localeTag(locale);
  const speechOf = (side: ShownSide) => speechText(side, (html) => new DOMParser().parseFromString(html, "text/html").body.textContent || "");
  const readSide = useEffectEvent(() => {
    if (!shown || !deck) return;
    const side = shown.revealed ? "back" : "front";
    if (speaksAuto(deck.options, side)) speak(speechOf(side === "back" ? shown.card.back : shown.card.front), speechLang(deck.options, side, uiLang));
  });
  useLayoutSync(() => {
    if (!reviewId) return;
    if (shown?.revealed) backRef.current?.focus();
    else typedRef.current?.focus();
    readSide();
  }, [reviewId, shown?.revealed]);
  const sideTools = (which: "front" | "back", side: ShownSide, holder: React.RefObject<HTMLDivElement | null>) =>
    deck && shown ? (
      <SideTools
        text={speechOf(side)}
        lang={speechLang(deck.options, which, uiLang)}
        holder={holder}
        autoplayAudio={!!deck.options?.audioAutoplay}
        key={`${shown.reviewId}:${which}`}
        label={which === "front" ? t("Vorderseite", "the front") : t("Rückseite", "the back")}
      />
    ) : null;
  const clock = useMemo(() => ({ zone: deck?.zone ?? zone, dayStart: deck?.dayStart ?? DEFAULT_DAY_START }), [deck?.zone, deck?.dayStart, zone]);
  const practice = !!backend.custom?.practice;
  const card = shown?.revealed ? shown.card : null;
  const params = deck?.params;
  const outcomes = useMemo(() => {
    if (!params || !card || practice) return null;
    // A card of a part of the deck with weights of its own (#344): its intervals.
    return preview(card.memory, clockNow, card.weights ? { ...params, weights: card.weights } : params, clock, fsrsCardId(card.rowId, card.sub));
  }, [card, params, practice, clockNow, clock]);
  const rate = useCallback(async (rating: StudyRating) => {
      if (!shown?.revealed || busy.current || !deck) return;
      busy.current = true;
      const state = timer.current;
      const durationMs = Math.min(MAX_DURATION_MS, Math.round(state.spent + (state.since === null ? 0 : performance.now() - state.since)));
      try {
        const { deck: answer, offline } = await backend.rate({ card: shown.card, rating, reviewId: shown.reviewId, durationMs });
        if (answer) {
          const next = answer;
          setDeck((d) => (d ? { ...d, ...next, cards: d.cards } : d));
        }
        // A leech (#811): said once, the card list shows it later.
        const leech = answer?.review?.leech;
        setNote(
          leech
            ? leech.suspended
              ? t("Lernbremse: Diese Karte vergisst du immer wieder – sie ist jetzt ausgesetzt. Formuliere sie in der Kartenliste um.", "Leech: you keep forgetting this card – it is suspended now. Rephrase it from the card list.")
              : t("Lernbremse: Diese Karte vergisst du immer wieder. Formuliere sie um oder teile sie auf.", "Leech: you keep forgetting this card. Rephrase it or split it up.")
            : "",
        );
        setHistory((h) => [...h, { reviewId: shown.reviewId, card: shown.card, rating, wasNew: !shown.card.memory, durationMs, offline }].slice(-UNDO_DEPTH));
        setRated((r) => [...r, { key: `${shown.card.rowId}:${shown.card.sub}`, rating, wasNew: !shown.card.memory }]);
        setPosition((p) => p + 1);
        setError("");
        if (queue.length) {
          show(queue[0]);
          setQueue(queue.slice(1));
        } else await load();
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
      busy.current = false;
    }, [backend, shown, deck, queue, show, load, t]);
  // A card action (#811) on the card shown: logged for undo like a rating;
  // a card that leaves the session makes way for the next one.
  const actOnCard = useCallback(async (request: CardOpRequest) => {
      const actions = backend.actions;
      if (!shown || busy.current || !actions) return;
      if (actions.offline()) {
        setError(t("Kartenaktionen brauchen eine Verbindung.", "Card actions need a connection."));
        return;
      }
      busy.current = true;
      const run = async () => {
        try {
          const answer = await actions.run(shown.card, request);
          if (answer.deck) {
            const next = answer.deck;
            setDeck((d) => (d ? { ...d, ...next, cards: d.cards } : d));
          }
          setError("");
          const flag = flagOf(request.flag);
          const flagName = flag && t(FLAG_NAMES[flag].de, FLAG_NAMES[flag].en);
          const said = {
            bury: t("Karte bis morgen zurückgestellt.", "Card buried until tomorrow."),
            unbury: t("Karte zurückgeholt.", "Card unburied."),
            suspend: t("Karte ausgesetzt.", "Card suspended."),
            unsuspend: t("Karte wieder aufgenommen.", "Card unsuspended."),
            flag: flagName ? t(`Markiert: ${flagName}.`, `Flagged: ${flagName}.`) : t("Markierung entfernt.", "Flag removed."),
            reset: t("Karte zurückgesetzt – sie ist wieder neu.", "Card reset – it is new again."),
            due: t("Fälligkeit festgelegt.", "Due date set."),
          } satisfies Record<CardOp, string>;
          setAnnounce(said[request.op]);
          const { id } = answer;
          if (!id) return;
          const entry: FocusDone = { reviewId: id, card: shown.card, rating: 3, wasNew: false, durationMs: 0, action: { id, op: request.op } };
          setHistory((h) => [...h, entry].slice(-UNDO_DEPTH));
          if (request.op === "flag") {
            setShown((s) => (s ? { ...s, card: { ...s.card, flag: request.flag || undefined } } : s));
            return;
          }
          if (LEAVES.has(request.op)) {
            if (queue.length) {
              show(queue[0]);
              setQueue(queue.slice(1));
            } else await load();
          }
        } catch (e) {
          setError(e instanceof Error ? e.message : String(e));
        }
      };
      await run().finally(() => {
        busy.current = false;
      });
    }, [backend, shown, queue, show, load, t]);
  const undo = useCallback(async () => {
    const last = history.at(-1);
    if (!last || busy.current) return;
    busy.current = true;
    if (last.action) {
      try {
        const answer = await backend.actions!.undo(last.action.id);
        if (answer.deck) {
          const next = answer.deck;
          setDeck((d) => (d ? { ...d, ...next, cards: d.cards } : d));
        }
        setHistory((h) => h.slice(0, -1));
        if (last.action.op === "flag") {
          // The flag before: the card as it was when flagged.
          setShown((s) => (s && s.card.rowId === last.card.rowId && s.card.sub === last.card.sub ? { ...s, card: { ...s.card, flag: last.card.flag } } : s));
        } else {
          if (shown && phase === "card") setQueue((q) => [shown.card, ...q.filter((c) => !(c.rowId === shown.card.rowId && c.sub === shown.card.sub))]);
          show(last.card);
        }
        setAnnounce(t("Letzte Aktion rückgängig gemacht.", "Last action undone."));
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
      busy.current = false;
      return;
    }
    try {
      const answer = await backend.undo(last);
      if (answer.deck) {
        const next = answer.deck;
        setDeck((d) => (d ? { ...d, ...next, cards: d.cards } : d));
      }
      setHistory((h) => h.slice(0, -1));
      setRated((r) => r.slice(0, -1));
      setPosition((p) => Math.max(1, p - 1));
      // The card again, unrated; the one shown waits behind it (unless it
      // is that card itself, back in the session – #814).
      if (shown && phase === "card" && !(shown.card.rowId === last.card.rowId && shown.card.sub === last.card.sub)) setQueue((q) => [shown.card, ...q.filter((c) => !(c.rowId === shown.card.rowId && c.sub === shown.card.sub))]);
      show(answer.card ?? last.card);
      setAnnounce(t("Letzte Wertung rückgängig gemacht.", "Last rating undone."));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    busy.current = false;
  }, [backend, history, shown, phase, show, t]);
  // Keys win over the app's shortcuts while the session is open.
  const actions = backend.actions;
  // Switching from touch to keyboard can re-render the shell during the
  // first keydown. Keep the capture listener attached through that event.
  const sessionKey = useEffectEvent((e: KeyboardEvent) => {
    const target = e.target instanceof Element ? e.target : null;
    // Dialogs and menus above the session and form fields keep their keys.
    if (dialog || menuOpen) return;
    if (target?.closest("input, textarea, select, [contenteditable='true']")) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      // The scratchpad first, then the session.
      if (scratch) {
        setScratch(false);
        root.current?.focus();
      } else onClose();
      return;
    }
    if ((e.key === "s" || e.key === "S") && !e.metaKey && !e.ctrlKey && !e.altKey && phase === "card") {
      e.preventDefault();
      e.stopPropagation();
      setScratch((open) => !open);
      return;
    }
    if (phase === "wait" && (e.key === " " || e.key === "Enter") && !target?.closest("button, a")) {
      e.preventDefault();
      return load(true).catch((error) => setError(error instanceof Error ? error.message : String(error)));
    }
    if ((e.key === "z" || e.key === "Z") && !e.altKey && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      return undo();
    }
    // Card actions (#811): @ suspends (also typed with AltGr), Ctrl/⌘+1–4
    // flags – a second time takes the flag away.
    if (actions && phase === "card" && shown) {
      if (e.key === "@") {
        e.preventDefault();
        e.stopPropagation();
        return actOnCard({ op: "suspend" });
      }
      const digit = /^Digit([1-4])$/.exec(e.code);
      if (digit && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        const flag = Number(digit[1]);
        return actOnCard({ op: "flag", flag: shown.card.flag === flag ? 0 : flag });
      }
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (phase !== "card" || !shown) return;
    if (e.key === " " || e.key === "Enter") {
      // Buttons keep Enter and Space.
      if (target?.closest("button, a")) return;
      e.preventDefault();
      e.stopPropagation();
      if (!shown.revealed) reveal();
      else return rate(shown.suggested ?? 3);
      return;
    }
    // Multiple choice: A–E (or the digits before revealing) pick.
    const letter = CHOICE_KEYS.indexOf(e.key.toUpperCase());
    const choice = shown.card.choice;
    if (choice && !shown.revealed && (letter >= 0 || /^[1-5]$/.test(e.key))) {
      const position = letter >= 0 ? letter : Number(e.key) - 1;
      if (position < order.length) {
        e.preventDefault();
        e.stopPropagation();
        pick(order[position]);
      }
      return;
    }
    const rating = RATINGS.find((value) => String(value) === e.key);
    if (rating) {
      e.preventDefault();
      e.stopPropagation();
      return rate(rating);
    }
    if ((e.key === "h" || e.key === "H") && shown.card.hint) {
      e.preventDefault();
      e.stopPropagation();
      setShown({ ...shown, hint: true });
      return;
    }
    if (!actions) return;
    if (e.key === "-") {
      e.preventDefault();
      e.stopPropagation();
      return actOnCard({ op: "bury" });
    } else if ((e.key === "i" || e.key === "I") && !actions.offline()) {
      e.preventDefault();
      e.stopPropagation();
      setDialog("info");
    } else if ((e.key === "e" || e.key === "E") && actions.edit && !actions.offline()) {
      e.preventDefault();
      e.stopPropagation();
      actions.edit(shown.card);
    }
  });
  useSubscription(() => {
    const key = (e: KeyboardEvent) => sessionKey(e);
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, []);
  // Swiping a revealed card (pointer events; the transform is set through
  // the element's style object, which the CSP allows).
  const drag = useRef<{ id: number; x: number; y: number; moved: boolean } | null>(null);
  // Gestures the zoom of an occlusion picture took (pinch, pan, double tap).
  const zoomGate = useRef({ claimed: false });
  const directionOf = (dx: number, dy: number, el: HTMLElement): StudyRating | null => {
    const { width, height } = el.getBoundingClientRect();
    if (Math.abs(dx) >= Math.abs(dy)) return Math.abs(dx) >= width * 0.3 ? (dx < 0 ? 1 : 3) : null;
    return Math.abs(dy) >= Math.min(height, width) * 0.3 ? (dy < 0 ? 4 : 2) : null;
  };
  const resetCard = () => {
    const el = cardRef.current;
    if (el) el.style.transform = "";
    setSwipe(null);
  };
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (zoomGate.current.claimed) {
      // A second finger: the picture zooms, the swipe is off.
      if (drag.current) resetCard();
      drag.current = null;
      return;
    }
    if (e.button !== 0 || !(e.target instanceof Element) || e.target.closest("a, button, input, video, audio, .study-choices")) return;
    // The edges belong to the system and the app (back, sidebar).
    if (e.clientX < EDGE || e.clientX > innerWidth - EDGE || e.clientY < EDGE || e.clientY > innerHeight - EDGE) return;
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current,
      el = cardRef.current;
    if (!d || d.id !== e.pointerId || !el || !shown?.revealed) return;
    if (zoomGate.current.claimed) {
      if (d.moved) resetCard();
      drag.current = null;
      return;
    }
    const dx = e.clientX - d.x,
      dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 8) return;
    if (!d.moved) el.setPointerCapture?.(e.pointerId);
    d.moved = true;
    el.style.transform = `translate(${dx}px, ${dy}px) rotate(${Math.max(-12, Math.min(12, dx / 25))}deg)`;
    setSwipe(directionOf(dx, dy, el));
  };
  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current,
      el = cardRef.current;
    drag.current = null;
    if (!d || d.id !== e.pointerId || !el) return;
    if (zoomGate.current.claimed) {
      if (d.moved) resetCard();
      return;
    }
    if (!d.moved) {
      // A choice card is answered by its options; a tap elsewhere reveals.
      if (!shown?.revealed && !(shown?.card.choice && e.target instanceof Element && e.target.closest(".study-choices"))) reveal();
      return;
    }
    const rating = directionOf(e.clientX - d.x, e.clientY - d.y, el);
    resetCard();
    if (rating && shown?.revealed) return rate(rating);
  };
  const left = deck ? deck.counts.new + deck.counts.learning + deck.counts.review : 0;
  const reviewed = rated.length;
  const labels = { 1: t("Nochmal", "Again"), 2: t("Schwer", "Hard"), 3: t("Gut", "Good"), 4: t("Leicht", "Easy") } satisfies Record<StudyRating, string>;
  const minutes = Math.max(1, Math.round((clockNow - started) / 60_000));
  // The counts: one word for each kind wherever the focus mode names them.
  const kinds = { new: t("Neu", "New"), learning: t("In der Lernphase", "Learning"), review: t("Fällig", "Due||cards") };
  const current = phase === "card" && shown ? kindOf(shown.card) : null;
  const countsLabel = deck
    ? t(
        `Noch ${deck.counts.new} neu, ${deck.counts.learning} in der Lernphase, ${deck.counts.review} fällig`,
        `${deck.counts.new} new, ${deck.counts.learning} learning, ${deck.counts.review} due left`,
      )
    : undefined;
  // "1 / 2": the card shown of the session's cards (ratings, as a card in
  // its learning phase comes again); at the end all of them.
  const step = phase === "card" ? position : reviewed;
  const steps = phase === "card" ? Math.max(position, position - 1 + left) : reviewed + left;
  // The summary: cards (each once), new ones, the share known and the
  // ratings by button.
  const cardsSeen = new Set(rated.map((r) => r.key)).size;
  const newSeen = new Set(rated.filter((r) => r.wasNew).map((r) => r.key)).size;
  const known = reviewed ? rated.filter((r) => r.rating >= 3).length / reviewed : 0;
  const spread = RATINGS.map((r) => ({ rating: r, n: rated.filter((x) => x.rating === r).length }));
  const percent = new Intl.NumberFormat(localeTag(locale), { style: "percent", maximumFractionDigits: 0 });
  const repeats = shown ? backRepeats(shown.card) : false;
  const flag = flagOf(shown?.card.flag);
  const flagNow = flag ? FLAG_NAMES[flag] : null;
  const flagLabel = flagNow ? t(`Markiert: ${t(flagNow.de, flagNow.en)}`, `Flagged: ${t(flagNow.de, flagNow.en)}`) : "";
  return (
    <div className="study-focus position-fixed inset-0 z-1000 flex flex-col [background:var(--bg)] text-foreground outline-none [padding:var(--safe-top,0)_var(--safe-right,0)_var(--safe-bottom,0)_var(--safe-left,0)]" role="dialog" aria-modal="true" aria-label={t(`Lernen: ${title}`, `Study: ${title}`)} tabIndex={-1} ref={focusSession}>
      <header data-window-bar="" className="flex-none flex items-center gap-2.5 px-3.5 py-2.5 study-phone:flex-wrap study-phone:px-2.5 study-phone:py-2">
        <button className="icon-button" onClick={onClose} title={t("Sitzung beenden", "End session") + keyHints.suffix("Escape")} aria-label={t("Sitzung beenden", "End session")}>
          <X size={20} />
        </button>
        <span className="font-semibold overflow-hidden text-ellipsis whitespace-nowrap min-w-0 study-phone:flex-1">{title}</span>
        {deck && (
          // The numbers with their words (on a phone in small type below
          // each); read as one sentence.
          <p className="m-0 ml-auto flex items-baseline flex-wrap justify-end gap-x-0 gap-y-0.5 px-1.5 py-1 rounded-[0.5rem] [background:none] text-secondary-text text-md tabular-nums study-phone:order-3 study-phone:w-full study-phone:justify-center study-phone:gap-x-5.5 study-phone:gap-y-0 study-phone:ml-0 study-phone:py-0.5" title={`${kinds.new} · ${kinds.learning} · ${kinds.review}`}>
            <span className="sr-only">{countsLabel}</span>
            {(["new", "learning", "review"] as const).map((kind, i) => (
              <span
                key={kind}
                className={`study-focus-count ${kind}${current === kind ? " current" : ""} inline-flex items-baseline gap-1 whitespace-nowrap study-phone:flex-col study-phone:items-center study-phone:gap-0`}
                aria-hidden
              >
                {i > 0 && <span className="px-1.75 opacity-60 study-phone:hidden">·</span>}
                <b className={`text-lg font-demibold pb-px border-b-2 ${COUNT_COLOR[kind]} ${current === kind ? "border-b-current" : "border-b-transparent"}`}>{deck.counts[kind]}</b>
                <span className="study-phone:text-muted-foreground study-phone:text-xs study-phone:leading-[1.2]">{kinds[kind]}</span>
              </span>
            ))}
          </p>
        )}
        {actions && (
          <Dropdown.Root open={menuOpen} onOpenChange={setMenuOpen}>
            <Dropdown.Trigger asChild>
              <button className="icon-button study-card-menu" disabled={phase !== "card" || !shown} title={t("Karte …", "Card …")} aria-label={t("Kartenaktionen", "Card actions")}>
                <DotsThree size={20} weight="bold" />
              </button>
            </Dropdown.Trigger>
            <Dropdown.Portal>
              <MenuContent
                collisionPadding={safeCollisionPadding()}
                className="dropdown z-1003"
                align="end"
                sideOffset={4}
                // Back to the session, so its keys work again at once.
                onCloseAutoFocus={(e) => {
                  e.preventDefault();
                  root.current?.focus();
                }}
              >
                {shown && (
                  <CardMenuItems
                    card={{ studied: !!shown.card.memory, flag: shown.card.flag ?? 0 }}
                    run={actOnCard}
                    onInfo={() => setDialog("info")}
                    onEdit={actions.edit ? () => actions.edit!(shown.card) : undefined}
                    onDue={() => setDialog("due")}
                    offline={actions.offline()}
                    withKeys
                  />
                )}
              </MenuContent>
            </Dropdown.Portal>
          </Dropdown.Root>
        )}
        <button
          className="icon-button study-scratch-toggle aria-pressed:text-primary aria-pressed:[background:var(--blue-light)]"
          onClick={() => setScratch((open) => !open)}
          disabled={phase !== "card"}
          aria-pressed={scratch}
          aria-keyshortcuts="S"
          title={t("Notizzettel (S)", "Scratchpad (S)")}
          aria-label={t("Notizzettel", "Scratchpad")}
        >
          <NotePencil size={20} />
        </button>
        <button className="icon-button" onClick={undo} disabled={!history.length} title={t("Letzte Wertung rückgängig (Z)", "Undo last rating (Z)")} aria-label={t("Letzte Wertung rückgängig", "Undo last rating")}>
          <ArrowCounterClockwise size={20} />
        </button>
      </header>
      {dialog === "info" && shown && <CardInfoDialog pageId={pageId} rowId={shown.card.rowId} sub={shown.card.sub} onClose={() => setDialog(null)} />}
      {dialog === "due" && shown && deck && (
        <DueDateDialog
          count={1}
          today={deck.day}
          onClose={() => setDialog(null)}
          onSubmit={async (due) => {
            setDialog(null);
            await actOnCard({ op: "due", due });
          }}
        />
      )}
      <div className="flex-none flex items-center gap-2.5 px-3.5 study-phone:px-3">
        <progress
          className="study-progress [--track:color-mix(in_srgb,var(--text)_14%,transparent)] flex-1 min-w-0 h-1 appearance-none [border:0] rounded-[0.125rem] overflow-hidden [background:var(--track)] block [&::-webkit-progress-bar]:[background:var(--track)] [&::-webkit-progress-bar]:rounded-[0.125rem] [&::-webkit-progress-value]:[background:var(--blue)] [&::-webkit-progress-value]:rounded-[0.125rem] [&::-moz-progress-bar]:[background:var(--blue)] [&::-moz-progress-bar]:rounded-[0.125rem]"
          max={Math.max(1, reviewed + left)} value={reviewed} aria-label={t("Fortschritt", "Progress")} />
        {deck && steps > 0 && (
          <span className="flex-none text-sm text-secondary-text tabular-nums" aria-hidden>
            {step} / {steps}
          </span>
        )}
      </div>
      {notice}
      <div className="sr-only" aria-live="polite">
        {announce}
      </div>
      {error && (
        <p className="text-center px-4 study-error" role="alert">
          {error}
        </p>
      )}
      {note && (
        <p className="study-notice mt-1.5 mx-3.5 mb-0 text-center text-study-good" role="status">
          {note}
        </p>
      )}
      {phase === "loading" && <p className="text-center px-4 muted">{t("Karten werden geladen …", "Loading cards …")}</p>}
      {phase === "card" && shown && deck && (
        <main className={MAIN}>
          <div
            className={`study-card${shown.revealed ? " revealed" : ""} relative w-[min(45rem,100%)] flex-[0_0_auto] my-auto above-sheet:mb-0 display-grid grid-rows-[1fr_auto_1fr] grid-cols-[minmax(0,1fr)] gap-3.5 pt-7 px-7 pb-7.5 study-phone:pt-5.5 study-phone:px-4.5 study-phone:pb-6 border rounded-[0.875rem] shadow-raised touch-none select-text before:content-[''] ${
              scratch ? "min-h-[clamp(20rem,56vh,35rem)] cursor-default" : `min-h-[clamp(12.5rem,36vh,21.25rem)] study-phone:min-h-[clamp(15rem,56vh,32.5rem)] ${shown.revealed ? "cursor-grab" : "cursor-pointer"}`
            } ${
              swipe
                ? `swipe-${swipe} rating-${swipe} ${RATING_BORDER[swipe]} [transition:border-color_120ms,background-color_120ms] [background:color-mix(in_srgb,var(--rating)_12%,var(--surface))]`
                : "border-border [background:var(--surface)] [transition:transform_180ms_ease-out,border-color_120ms] motion-reduce:[transition:none]"
            } [[data-motion=reduced]_&]:[transition:none] motion-off:[transition:none]`}
            ref={cardRef}
            role="region"
            aria-label={t(`Karte ${position} von ${Math.max(position, position - 1 + left)}`, `Card ${position} of ${Math.max(position, position - 1 + left)}`)}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={() => {
              drag.current = null;
              resetCard();
            }}
          >
            {flag && flagLabel && (
              <span className={`study-card-flag flag-${shown.card.flag} absolute top-2.5 right-3 text-[1.125rem] leading-none ${FLAG_COLOR[flag]}`} title={flagLabel}>
                <Flag weight="fill" aria-hidden />
                <span className="sr-only">{flagLabel}</span>
              </span>
            )}
            {/* The question keeps its place when the answer comes: it sits
                in the card's middle row, the answer in the row below. */}
            <div className="flex flex-col gap-3.5 min-w-0">
              {shown.card.context && (
                <div className={CONTEXT}>
                  <Side side={shown.card.context} pageId={pageId} rowId={shown.card.rowId} shareToken={shareToken} />
                </div>
              )}
              {/* A cloze card shows its text once: with gaps, then filled; an
                  image occlusion card its picture, the masks asked opened. */}
              {shown.card.occlusion ? (
                <div className={FRONT}>
                  <OcclusionImage key={shown.reviewId} occlusion={shown.card.occlusion} reveal={shown.revealed} zoom={zoomGate} />
                </div>
              ) : shown.card.kind === "cloze" && shown.revealed ? (
                <div className={`study-back ${FRONT} ${BACK_HR}`} ref={backRef} tabIndex={-1} aria-label={t("Antwort", "Answer")}>
                  {sideTools("back", shown.card.back, backRef)}
                  <Side side={shown.card.back} pageId={pageId} rowId={shown.card.rowId} shareToken={shareToken} />
                </div>
              ) : (
                <div className={FRONT} ref={frontRef}>
                  {sideTools("front", shown.card.front, frontRef)}
                  <Side side={shown.card.front} pageId={pageId} rowId={shown.card.rowId} shareToken={shareToken} />
                </div>
              )}
              {shown.card.typed && (
                <div className="study-typed flex flex-col gap-2.5 items-stretch w-[min(30rem,100%)] mx-auto my-0">
                  <input
                    ref={typedRef}
                    className="study-typed-input text-[1.125rem] py-2.5 px-3 text-center rounded-control"
                    value={shown.typed}
                    readOnly={shown.revealed}
                    aria-label={t("Deine Antwort", "Your answer")}
                    placeholder={t("Antwort eintippen …", "Type the answer …")}
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    enterKeyHint="done"
                    onChange={(e) => setShown({ ...shown, typed: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        e.stopPropagation();
                        if (!shown.revealed) reveal();
                        else return rate(shown.suggested ?? 3);
                      } else if (e.key === "Escape") {
                        // With text, the first Escape only leaves the field.
                        e.stopPropagation();
                        e.preventDefault();
                        if (shown.typed.trim() && !shown.revealed) root.current?.focus();
                        else onClose();
                      }
                    }}
                  />
                </div>
              )}
              {shown.card.choice && (
                <ChoiceOptions options={shown.card.choice.options} order={order} correct={shown.card.choice.correct} picked={shown.revealed ? (shown.picked ?? -1) : null} onPick={pick} />
              )}
            </div>
            <div className="flex flex-col gap-3.5 min-w-0 [align-self:start]">
              {shown.card.hint && !shown.revealed && (
                <div className="study-hint text-center text-secondary-text">
                  {shown.hint ? (
                    <Side side={shown.card.hint} pageId={pageId} rowId={shown.card.rowId} shareToken={shareToken} />
                  ) : (
                    <button className="button compact" onClick={() => setShown({ ...shown, hint: true })}>
                      <Lightbulb aria-hidden /> {t("Hinweis (H)", "Hint (H)")}
                    </button>
                  )}
                </div>
              )}
              {shown.revealed && (
                <div className="flex flex-col gap-3.5 motion-safe:origin-top motion-safe:animate-[study-answer-in_260ms_ease-out] [[data-motion=reduced]_&]:animate-none motion-off:animate-none">
                  {shown.card.typed && shown.result && <TypedVerdict result={shown.result} typed={shown.typed} />}
                  <div className={BACK} ref={shown.card.kind === "cloze" ? undefined : backRef} tabIndex={-1} aria-label={t("Antwort", "Answer")}>
                    {/* A typed or choice card whose back is just the expected
                        answer: shown once (the comparison, the marked option). */}
                    {shown.card.kind !== "cloze" && !shown.card.occlusion && !repeats && (
                      <>
                        <hr />
                        {sideTools("back", shown.card.back, backRef)}
                        <Side side={shown.card.back} pageId={pageId} rowId={shown.card.rowId} shareToken={shareToken} />
                      </>
                    )}
                    {shown.card.occlusion && "text" in shown.card.back && shown.card.back.text && <p className="study-text occlusion-answer m-0 whitespace-pre-wrap font-semibold">{shown.card.back.text}</p>}
                    {shown.card.note && (
                      <div className={EXTRA_IN_BACK}>
                        <Side side={shown.card.note} pageId={pageId} rowId={shown.card.rowId} shareToken={shareToken} />
                      </div>
                    )}
                    {shown.card.extra && (
                      <div className={EXTRA_IN_BACK}>
                        <Side side={shown.card.extra} pageId={pageId} rowId={shown.card.rowId} shareToken={shareToken} />
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
            {/* Blank for every card: mounted again with each one shown. */}
            {scratch && (
              <Scratchpad
                key={`${shown.card.rowId}/${shown.card.sub}/${position}`}
                onClose={() => {
                  setScratch(false);
                  root.current?.focus();
                }}
              />
            )}
          </div>
          {/* While swiping: the rating large in the middle of the screen,
              outside the moving card so it stays in view. */}
          {swipe && (
            <span
              className={`study-swipe-label rating-${swipe} position-fixed top-[45%] left-1/2 z-2 [transform:translate(-50%,-50%)] font-demibold text-[1.875rem] leading-[1.2] py-1.5 px-5.5 rounded-[0.875rem] [border:0.15625rem_solid_currentColor] [background:var(--surface)] shadow-raised pointer-events-none whitespace-nowrap text-rating`}
              aria-hidden
            >
              {labels[swipe]}
            </span>
          )}
          <div className="flex-none w-[min(45rem,100%)] flex flex-col justify-end min-h-14.5 above-sheet:mb-auto study-phone:min-h-16 study-touch:min-h-22.5">
            {!shown.revealed ? (
              <button className={`button primary study-reveal w-full py-3.25 px-3.5 text-lg [&_kbd]:opacity-75 ${KBD}`} onClick={reveal}>
                {shown.card.typed ? t("Prüfen", "Check") : t("Antwort zeigen", "Show answer")} <kbd>{shown.card.typed ? "↵" : t("Leertaste", "Space||key")}</kbd>
              </button>
            ) : (
              <>
                <p className="hidden mt-0 mx-0 mb-2 text-center text-sm text-secondary-text study-touch:block" aria-hidden>
                  {t("← Nochmal · ↑ Leicht · ↓ Schwer · Gut →", "← Again · ↑ Easy · ↓ Hard · Good →")}
                </p>
                <div className="study-ratings display-grid grid-cols-4 gap-2 study-phone:gap-1.5" role="group" aria-label={t("Wie gut wusstest du es?", "How well did you know it?")}>
                  {RATINGS.map((r) => {
                    // Practice (#814): what the rating does in the session.
                    const interval = outcomes
                      ? intervalOfMemory(outcomes[r].memory, clockNow, clock)
                      : practice
                        ? r <= 2
                          ? { short: t("gleich wieder", "again soon"), long: t("gleich wieder in dieser Sitzung", "again soon in this session") }
                          : { short: t("fertig", "done"), long: t("fertig für diese Sitzung", "done for this session") }
                        : null;
                    return (
                      <button
                        key={r}
                        className={`button study-rate rating-${r} flex-col gap-0.5 py-2.5 px-1.5 min-h-14 study-phone:min-h-16 study-phone:py-2 study-phone:px-1 border-rating [&_kbd]:opacity-75 ${KBD} ${
                          shown.suggested === r ? "border-[0.15625rem] [background:color-mix(in_srgb,var(--rating)_14%,transparent)]" : "border-[0.09375rem] [&:hover]:[background:var(--hover)]"
                        }`}
                        onClick={() => rate(r)}
                        aria-label={
                          (interval ? (practice ? `${labels[r]}, ${interval.long}` : t(`${labels[r]}, nächste Wiederholung ${interval.long}`, `${labels[r]}, next review ${interval.long}`)) : labels[r]) +
                          (shown.suggested === r ? t(" (Vorschlag)", " (suggested)") : "")
                        }
                        aria-keyshortcuts={String(r)}
                      >
                        <span className="text-rating font-semibold inline-flex gap-1.5 items-baseline study-phone:text-base">
                          <kbd>{r}</kbd> {labels[r]}
                        </span>
                        {interval && (
                          <span className="text-secondary-text text-md tabular-nums whitespace-nowrap study-phone:text-foreground study-phone:text-lg study-phone:font-semibold" aria-hidden>
                            {interval.short}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </main>
      )}
      {phase === "wait" && deck?.nextDue && (
        <main className={`${MAIN} ${SUMMARY_MAIN} [&>svg]:text-secondary-text`} aria-labelledby="study-wait-title">
          <Hourglass size={34} aria-hidden />
          <h2 id="study-wait-title" className={SUMMARY_TITLE}>
            {(() => {
              const minutes = Math.max(1, Math.ceil((deck.nextDue - clockNow) / 60_000));
              const at = new Date(deck.nextDue).toLocaleTimeString([], clockOptions({ hour: "2-digit", minute: "2-digit" }));
              const wait = minutesText(minutes, format, t);
              return minutes >= 60 ? t(`Nächste Karte um ${at}`, `Next card at ${at}`) : t(`Nächste Karte in ${wait}`, `Next card in ${wait}`);
            })()}
          </h2>
          <p className="muted m-0">
            {t(
              "Nur noch Karten in der Lernphase sind übrig – sie kommen wieder, sobald ihr Abstand vorbei ist. Du kannst warten oder sie früher zeigen.",
              "Only cards in the learning phase are left – they come back once their interval has passed. You can wait or show them sooner.",
            )}
          </p>
          <div className={SUMMARY_ACTIONS}>
            <button className={`button ${SUMMARY_BUTTON}`} onClick={() => { setClockNow(Date.now()); setPhase("done"); }}>
              {t("Sitzung beenden", "End session")}
            </button>
            <button className={`button primary ${SUMMARY_BUTTON} study-phone:-order-1`} autoFocus onClick={() => load(true).catch((e) => setError(e instanceof Error ? e.message : String(e)))}>
              {t("Früher zeigen", "Show sooner")}
            </button>
          </div>
        </main>
      )}
      {phase === "done" && (
        <main className={`${MAIN} ${SUMMARY_MAIN}`} aria-labelledby="study-summary-title">
          <h2 id="study-summary-title" className={SUMMARY_TITLE}>{backend.custom ? t("Sitzung beendet", "Session finished") : deck?.nextDue ? t("Für jetzt geschafft", "Done for now") : t("Geschafft für heute", "Done for today")}</h2>
          {reviewed > 0 && (
            <>
              <ul className="list-none m-0 p-0 display-grid grid-cols-[repeat(auto-fit,minmax(9.375rem,1fr))] gap-2.5 w-[min(40rem,100%)] study-phone:grid-cols-2">
                <li className={SUMMARY_TILE}>
                  <strong className={SUMMARY_NUMBER}>{format(cardsSeen)}</strong>
                  <span className={SUMMARY_WORD}>
                    {cardsSeen === 1 ? t("Karte", "card") : t("Karten", "cards")}
                    {newSeen > 0 && t(` · ${newSeen} neu`, ` · ${newSeen} new`)}
                  </span>
                </li>
                <li className={SUMMARY_TILE}>
                  <strong className={SUMMARY_NUMBER}>{minutesText(minutes, format, t)}</strong>
                  <span className={SUMMARY_WORD}>{t("Lernzeit", "Study time")}</span>
                </li>
                <li className={SUMMARY_TILE}>
                  <strong className={SUMMARY_NUMBER}>{percent.format(known)}</strong>
                  <span className={SUMMARY_WORD}>{t("gewusst (Gut/Leicht)", "known (Good/Easy)")}</span>
                </li>
                {deck?.streak ? (
                  <li className={SUMMARY_TILE}>
                    <strong className={SUMMARY_NUMBER}>
                      <Fire aria-hidden weight="fill" className="text-study-learning" /> {format(deck.streak)}
                    </strong>
                    <span className={SUMMARY_WORD}>{deck.streak === 1 ? t("Lerntag in Folge", "study day in a row") : t("Lerntage in Folge", "study days in a row")}</span>
                  </li>
                ) : null}
              </ul>
              {/* The ratings by button: a bar (drawn, so no style attribute)
                  and the numbers with their words. */}
              <div className="w-[min(40rem,100%)] flex flex-col gap-2">
                <svg className="block w-full h-2 rounded-[0.25rem] overflow-hidden [background:color-mix(in_srgb,var(--text)_14%,transparent)]" viewBox={`0 0 ${reviewed} 1`} preserveAspectRatio="none" aria-hidden>
                  {spread.map((s, i) => {
                    const x = spread.slice(0, i).reduce((sum, p) => sum + p.n, 0);
                    return s.n ? <rect key={s.rating} className={`rating-${s.rating} fill-rating`} x={x} y={0} width={s.n} height={1} /> : null;
                  })}
                </svg>
                <ul className="study-spread-legend list-none m-0 p-0 display-grid grid-cols-4 gap-2 tabular-nums" aria-label={t("Wertungen", "Ratings")}>
                  {spread.map((s) => (
                    <li
                      key={s.rating}
                      className={`rating-${s.rating} flex flex-col items-center gap-0.5 py-2 px-1 rounded-control ${s.n ? "[background:color-mix(in_srgb,var(--rating)_10%,transparent)]" : "[background:none]"}`}
                    >
                      <strong className={`text-[1.125rem] ${s.n ? "font-semibold text-foreground" : "font-medium text-secondary-text"}`}>{format(s.n)}</strong>
                      <span className={`text-sm ${s.n ? "font-semibold text-rating" : "font-medium text-secondary-text"}`}>{labels[s.rating]}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </>
          )}
          {deck?.nextDue && (
            <p className="muted m-0">
              {t(
                `Die nächste Karte in der Lernphase ist um ${new Date(deck.nextDue).toLocaleTimeString([], clockOptions({ hour: "2-digit", minute: "2-digit" }))} dran.`,
                `The next card in the learning phase is up at ${new Date(deck.nextDue).toLocaleTimeString([], clockOptions({ hour: "2-digit", minute: "2-digit" }))}.`,
              )}
            </p>
          )}
          {deck && deck.tomorrow != null && <p className="muted m-0">{t(`Morgen fällig: ${deck.tomorrow}`, `Due tomorrow: ${deck.tomorrow}`)}</p>}
          {backend.custom?.practice && reviewed > 0 && <p className="muted m-0">{t("Geübt, ohne etwas neu zu planen – dein Lernstand ist unverändert.", "Practised without rescheduling – your learning state is unchanged.")}</p>}
          <div className={SUMMARY_ACTIONS}>
            {backend.more && (
              <button
                className={`button ${SUMMARY_BUTTON}`}
                onClick={async () => {
                  try {
                    await backend.more?.();
                    setPhase("loading");
                    await load();
                  } catch (e) {
                    setError(e instanceof Error ? e.message : String(e));
                  }
                }}
              >
                {t("Heute mehr lernen (+10 neue)", "Study more today (+10 new)")}
              </button>
            )}
            {next ? (
              <>
                <button className={`button ${SUMMARY_BUTTON}`} onClick={onClose}>
                  {t("Beenden", "Finish")}
                </button>
                <button className={`button primary ${SUMMARY_BUTTON} study-phone:-order-1`} onClick={next.start} autoFocus>
                  {t(`Weiter mit ${next.title}`, `Continue with ${next.title}`)}
                </button>
              </>
            ) : (
              <button className={`button primary ${SUMMARY_BUTTON} study-phone:-order-1`} onClick={onClose} autoFocus>
                {t("Zurück zum Stapel", "Back to the deck")}
              </button>
            )}
          </div>
        </main>
      )}
    </div>
  );
}
