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
// - The intervals under the buttons come from lib/fsrs, its fuzz seeded with
//   the card and its count of reviews – the same the backend computes for
//   the rating.
// - A rating does not wait for its answer: the next card comes at once, the
//   ratings go out one after the other (./rating-queue.ts), and the counts
//   are reckoned here until the last answer says them. Undo, card actions,
//   the next batch and the end of the session wait for what is still on its
//   way. A rating that is refused brings its card back.
// - The answer time is measured while the tab is visible, capped at 60 s.
// - A dialog (aria-modal): the app's back gesture ends the session
//   (lib/app-back.ts); motion follows the person's setting.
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
import { clockOptions } from "@/lib/clock";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { loadView } from "../load-view";
import dynamic from "next/dynamic";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import * as PageMenu from "../page-menu";
import { useMedia } from "../use-media";
import { SHEET_MEDIA } from "@/lib/sheet-media";
import { ArrowCounterClockwise, CircleNotch, DotsThree, Fire, Flag, Hourglass, Lightbulb, NotePencil, X } from "@phosphor-icons/react";
import { useLocale, useT } from "../i18n";
import { localeTag } from "@/lib/i18n";
import { CHOICE_KEYS, ChoiceOptions, Side, TypedVerdict, choiceOrder, type StudySide } from "./card-parts";
import { OcclusionImage } from "./occlusion-image";
import { singleKeyOff } from "@/lib/keymap";
import type { OcclusionCard } from "@/lib/study-content";
import { compareTyped, type TypedResult } from "@/lib/study-compare";
import { fsrsCardId, intervalOf, preview, type FsrsParams, type Memory, type StudyRating } from "@/lib/fsrs";
import { intervalText, minutesText } from "@/lib/study-interval";
import { countsAfter } from "@/lib/study-queue";
import type { DeckOptions, TypedCompare } from "@/lib/study-schema";
import { FLAG_NAMES, type CardOp } from "@/lib/study-actions";
import { safeCollisionPadding } from "../safe-area";
import { CardMenuItems, type CardOpRequest } from "./card-menu";
import { SideTools, speak, stopSpeaking } from "./speak";
import { speaksAuto, speechLang, speechText } from "@/lib/study-speech";
import { useKeyboardHints } from "@/lib/keyboard-hints";
import { useDialogFocus } from "../dialog-focus";
import { forCard, PRESSABLE, useCardPress } from "../layer-host";
import { useRatingQueue } from "./rating-queue";

// The scratchpad brings the ink engine: loaded when it is first opened.
const Scratchpad = dynamic(() => loadView(() => import("./scratchpad")), { ssr: false });

// The card info and the due date dialog (./card-dialogs.tsx): loaded when opened.
const CardInfoDialog = dynamic(() => loadView(() => import("./card-dialogs").then((m) => m.CardInfoDialog)), { ssr: false });
const DueDateDialog = dynamic(() => loadView(() => import("./card-dialogs").then((m) => m.DueDateDialog)), { ssr: false });

export type { StudySide } from "./card-parts";
export type StudyCard = {
  rowId: string;
  sub: string;
  kind: string;
  memory: Memory | null;
  front: StudySide;
  back: StudySide;
  hint?: StudySide;
  extra?: StudySide;
  // Cloze cards: the other side – above (context) or after revealing (note).
  context?: StudySide;
  note?: StudySide;
  typed?: { answer: string };
  choice?: { options: string[]; correct: number };
  // Image occlusion: the picture, its masks and the ones asked.
  occlusion?: OcclusionCard;
  // The weights of the card's part of the deck (#344), if it has its own.
  weights?: number[];
  // The person's flag (1–4) and leech mark (#811).
  flag?: number;
  leech?: boolean;
};
type Counts = { new: number; learning: number; review: number };
// `offline`: built on the device (components/study/offline.ts), `pending`:
// ratings of the deck waiting for the connection.
type Base = { pageId: string; title: string; userId?: string; zone: string; dayStart: number; day: string; dayEnd: number; now: number; offline?: boolean; pending?: number };
export type StudyFit = { logLoss: number; rmse: number; items: number };
export type StudyModel = { source: "default" | "deck" | "all"; at: number | null; reviews: number | null; fit: { before: StudyFit; after: StudyFit } | null; groups?: number };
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

export const studyZoneNow = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
};
const EDGE = 24;
const MAX_DURATION = 60_000;
const UNDO_DEPTH = 20;
// The next batch is asked for with this many cards left.
const ASK_AHEAD = 5;
// Waiting longer than this for the next card says so.
const SHOW_WAIT = 400;
// Closing waits this long for the last ratings, so the deck behind the
// session counts them.
const CLOSE_WAIT = 1500;

// The interval on a button: short ("10 Tage") and long ("in 10 Tagen"),
// lib/study-interval.ts.
function useNumberFormat() {
  const format = new Intl.NumberFormat(localeTag(useLocale()), { maximumFractionDigits: 1 });
  return (n: number) => format.format(n);
}

const sidePlain = (side: StudySide) => ("html" in side ? new DOMParser().parseFromString(side.html, "text/html").body.textContent || "" : side.text);
const sameText = (a: string, b: string) => a.replace(/\s+/g, " ").trim().toLowerCase() === b.replace(/\s+/g, " ").trim().toLowerCase();
// A typed or multiple choice card: the back says nothing beyond the
// expected answer shown already (the comparison, the marked option).
const backRepeats = (card: StudyCard) => {
  const expected = card.typed?.answer ?? (card.choice ? card.choice.options[card.choice.correct] : undefined);
  return expected !== undefined && sameText(sidePlain(card.back), expected);
};
// The kind of a card in the counts: new, in the learning phase, due.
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
export type FocusDone = { reviewId: string; card: StudyCard; rating: StudyRating; wasNew: boolean; durationMs: number; offline?: boolean; action?: { id: string; op: CardOp } };
// The session's ratings for its summary (not capped like the undo history).
type Rated = { id: string; key: string; rating: StudyRating; wasNew: boolean };
// A rating on its way; `reviewedAt`: when it was made.
export type FocusReview = { card: StudyCard; rating: StudyRating; reviewId: string; durationMs: number; reviewedAt: number };
const keyOf = (card: StudyCard) => `${card.rowId}:${card.sub}`;
// Where a session's cards come from and its ratings go. `load`: the next
// batch (`ahead`: learning cards due later today too); `rate` and `undo`
// answer with the deck's new counts (or null to keep them); `more`:
// "Heute mehr lernen" (none: no button); `batch`: how many cards one load
// brings at most – the next ones are then asked for before the last is
// reached; `keep`: ratings still on their way while the page may go away.
export type FocusBackend = {
  load: (ahead: boolean) => Promise<StudyOverview>;
  rate: (review: FocusReview) => Promise<{ deck: Ready | null; offline?: boolean }>;
  batch?: number;
  keep?: (reviews: FocusReview[]) => void;
  undo: (last: FocusDone) => Promise<{ deck: Ready | null; card?: StudyCard | null }>;
  more?: () => Promise<void>;
  // A custom study session (#814): `practice` – ratings change no learning
  // state (lib/study-custom.ts).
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
  next,
  backend,
  notice,
  shareToken,
  sending,
}: {
  pageId: string;
  title: string;
  onClose: () => void;
  next?: { title: string; start: () => void };
  backend: FocusBackend;
  // Shown under the progress bar (waiting ratings, the note of a public link).
  notice?: ReactNode;
  // Documents of a public link: their embeds through the share.
  shareToken?: string;
  // Settles once every rating so far is through, also after the session.
  sending?: React.RefObject<Promise<unknown>>;
}) {
  const keyHints = useKeyboardHints();
  const backendRef = useRef(backend);
  backendRef.current = backend;
  const t = useT();
  const locale = useLocale();
  const format = useNumberFormat();
  const intervalOfMemory = (memory: Memory, now: number, clock: { zone: string; dayStart: number }) => {
    const { unit, value } = intervalOf(memory, now, clock);
    return intervalText(unit, value, format, t);
  };
  const [deck, setDeck] = useState<Ready | null>(null),
    [shown, setShown] = useState<Shown | null>(null),
    [phase, setPhase] = useState<"loading" | "card" | "wait" | "done">("loading"),
    [history, setHistory] = useState<FocusDone[]>([]),
    [rated, setRated] = useState<Rated[]>([]),
    [error, setError] = useState(""),
    [announce, setAnnounce] = useState(""),
    [swipe, setSwipe] = useState<StudyRating | null>(null),
    [position, setPosition] = useState(1),
    // A dialog of the card actions above the session (#811).
    [closing, setClosing] = useState(false),
    [dialog, setDialog] = useState<null | "info" | "due">(null),
    [note, setNote] = useState(""),
    [menuOpen, setMenuOpen] = useState(false),
    sheetMenu = useMedia(SHEET_MEDIA),
    // The scratchpad (#812): open until closed, blank with every card.
    [scratch, setScratch] = useState(false),
    [undoTurn, setUndoTurn] = useState(0);
  const busy = useRef<false | "save" | "flag" | "undo" | "close">(false),
    // Undo asked for while a rating, an action or another undo is still being
    // saved: done as soon as it is (`undoTurn`), not dropped.
    undoSoon = useRef(false),
    // So is a rating while the card's flag is being saved, which waits for
    // the ratings before it: the card stays, and may be rated at once.
    rateSoon = useRef<{ reviewId: string; rating: StudyRating } | null>(null),
    root = useRef<HTMLDivElement>(null),
    cardRef = useRef<HTMLDivElement>(null),
    backRef = useRef<HTMLDivElement>(null),
    frontRef = useRef<HTMLDivElement>(null),
    typedRef = useRef<HTMLInputElement>(null),
    closeRef = useRef(onClose),
    // The cards after the one shown; the one shown and the ratings so far as
    // of now, for what waited for an answer.
    queue = useRef<StudyCard[]>([]),
    shownNow = useRef<Shown | null>(null),
    historyNow = useRef<FocusDone[]>([]),
    // The review whose card still shows although it is rated (the next one is
    // on its way), and a refused one's id by card: sent under it again, it
    // never counts twice.
    answered = useRef(""),
    refused = useRef(new Map<string, string>()),
    // The last batch was full, and the next one is asked for.
    batchFull = useRef(false),
    asking = useRef(false),
    started = useRef(Date.now()),
    // The answer time: visible time since the card was shown.
    timer = useRef<{ spent: number; since: number | null }>({ spent: 0, since: null });
  closeRef.current = onClose;
  const putHistory = useCallback((change: (history: FocusDone[]) => FocusDone[]) => {
    historyNow.current = change(historyNow.current);
    setHistory(historyNow.current);
  }, []);
  const ratings = useRatingQueue(backendRef, sending);
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => void (open.current = false);
  }, []);
  // The deck's new state; its counts only when they know every rating.
  const adopt = useCallback(
    (answer: Ready) => {
      const behind = ratings.waiting().length > 0;
      setDeck((d) => (d ? { ...d, ...answer, cards: d.cards, ...(behind ? { counts: d.counts } : {}) } : d));
    },
    [ratings],
  );
  const zone = useMemo(studyZoneNow, []);
  const startTimer = () => (timer.current = { spent: 0, since: document.visibilityState === "visible" ? performance.now() : null });
  // What is said before the question of the next card ("Last rating undone.").
  const lead = useRef("");
  const show = useCallback((card: StudyCard | undefined, waiting = false, said = "") => {
    lead.current = said;
    if (!card) {
      shownNow.current = null;
      setShown(null);
      setPhase(waiting ? "wait" : "done");
      return;
    }
    const reviewId = refused.current.get(keyOf(card)) ?? crypto.randomUUID();
    refused.current.delete(keyOf(card));
    shownNow.current = { card, reviewId, revealed: false, hint: false, typed: "", result: null, picked: null, suggested: null };
    setShown(shownNow.current);
    setPhase("card");
    startTimer();
  }, []);
  // The next batch: learning cards due soon first, then reviews and new
  // cards within today's limits. `ahead`: learning cards due later today
  // too ("Früher zeigen").
  const load = useCallback(
    async (ahead = false) => {
      await ratings.settled();
      const batch = await backendRef.current.load(ahead);
      if (!batch.configured) {
        closeRef.current();
        return;
      }
      batchFull.current = batch.cards.length >= (backendRef.current.batch ?? Infinity);
      setDeck(batch);
      queue.current = batch.cards.slice(1);
      show(batch.cards[0], !!batch.nextDue);
    },
    [show, ratings],
  );
  // With a few cards left: the next batch behind them, without the cards
  // here and those rated since it was asked for. An error is no matter: the
  // last card asks again.
  const askAhead = useCallback(() => {
    if (!batchFull.current || asking.current || queue.current.length > ASK_AHEAD) return;
    asking.current = true;
    void ratings
      .inOrder(async () => {
        if (!open.current) return;
        const batch = await backendRef.current.load(false);
        if (!batch.configured) return;
        batchFull.current = batch.cards.length >= (backendRef.current.batch ?? Infinity);
        const here = new Set([...queue.current, ...(shownNow.current ? [shownNow.current.card] : []), ...ratings.waiting().map((r) => r.card)].map(keyOf));
        queue.current = [...queue.current, ...batch.cards.filter((c) => !here.has(keyOf(c)))];
        adopt(batch);
      })
      .catch(() => undefined)
      .finally(() => (asking.current = false));
  }, [ratings, adopt]);
  // The next card: at once from the batch, else with the next one – once what
  // was rated is through, as it counts there.
  const forward = useCallback(
    async (said = "") => {
      if (!queue.current.length) await ratings.settled();
      const [card, ...rest] = queue.current;
      if (!card) return await load();
      queue.current = rest;
      show(card, false, said);
      askAhead();
    },
    [load, show, askAhead, ratings],
  );
  // What the next card waits for: after a moment the session says so. When
  // nothing came, the card before is back (rating it again tries again).
  const patiently = useCallback(async (work: () => Promise<unknown>) => {
    const slow = setTimeout(() => setPhase("loading"), SHOW_WAIT);
    try {
      await work();
    } finally {
      clearTimeout(slow);
      setPhase((p) => (p === "loading" ? "card" : p));
    }
  }, []);
  // Waiting for a learning card: on time (20 minutes ahead, as the queue
  // takes them), the next batch comes by itself.
  const [clockNow, setClockNow] = useState(() => Date.now());
  useEffect(() => {
    if (phase !== "wait" || !deck?.nextDue) return;
    const tick = setInterval(() => setClockNow(Date.now()), 15_000);
    const due = setTimeout(() => void load().catch((e) => setError((e as Error).message)), Math.max(1000, deck.nextDue - 20 * 60_000 - Date.now()));
    return () => {
      clearInterval(tick);
      clearTimeout(due);
    };
  }, [phase, deck?.nextDue, load]);
  useEffect(() => {
    load().catch((e) => {
      setError((e as Error).message);
      setPhase("done");
    });
  }, [load]);
  useDialogFocus(root);
  useEffect(() => {
    const visibility = () => {
      const now = performance.now();
      const state = timer.current;
      if (document.visibilityState === "visible") state.since ??= now;
      else if (state.since !== null) {
        state.spent += now - state.since;
        state.since = null;
      }
    };
    document.addEventListener("visibilitychange", visibility);
    return () => document.removeEventListener("visibilitychange", visibility);
  }, []);
  const compare = deck?.settings?.typedCompare;
  // Revealing checks a typed answer and keeps what it suggests.
  const reveal = useCallback(() => {
    setShown((s) => {
      if (!s || s.revealed) return s;
      if (s.card.typed) {
        const result = compareTyped(s.typed, s.card.typed.answer, compare);
        return { ...s, revealed: true, result, suggested: result.suggested };
      }
      return { ...s, revealed: true };
    });
  }, [compare]);
  const pick = useCallback((index: number) => {
    setShown((s) => {
      if (!s || s.revealed || !s.card.choice || s.picked !== null) return s;
      return { ...s, picked: index, revealed: true, suggested: index === s.card.choice.correct ? 3 : 1 };
    });
  }, []);
  const order = useMemo(() => (shown?.card.choice ? choiceOrder(shown.card.choice.options, shown.reviewId) : []), [shown?.card.choice, shown?.reviewId]);
  // The question of each card is said, and the card has the focus (a typed
  // one its field): the button or the answer that had it is gone. Not taken
  // from the bar above, where "Undo" may be pressed again.
  useEffect(() => {
    if (!shown || shown.revealed) return;
    const { card } = shown;
    const question = speechOf(card.front) || (card.occlusion ? t(`Bereich ${card.occlusion.index} von ${card.occlusion.total} verdeckt`, `Area ${card.occlusion.index} of ${card.occlusion.total} covered`) : "");
    setAnnounce(`${lead.current} ${t(`Frage: ${question}`, `Question: ${question}`)}`.trim().slice(0, 400));
    const now = document.activeElement;
    if (card.typed) typedRef.current?.focus();
    else if (!now || now === document.body || now === root.current || now.closest(".study-focus-main")) cardRef.current?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown?.reviewId]);
  useEffect(() => {
    if (!shown?.revealed) return;
    // A typed or choice card whose back only repeats the answer has none.
    (backRef.current ?? cardRef.current)?.focus({ preventScroll: !backRef.current });
    // Image occlusion: the labels of the masks asked, else which area opened.
    const occlusion = shown.card.occlusion;
    const answer = speechOf(shown.card.back) || (occlusion ? t(`Bereich ${occlusion.index} von ${occlusion.total} aufgedeckt`, `Area ${occlusion.index} of ${occlusion.total} revealed`) : "");
    setAnnounce(t(`Antwort: ${answer}`, `Answer: ${answer}`).slice(0, 400));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown?.revealed, shown?.reviewId]);
  // Reading aloud (#815, ./speak.tsx): each side in its language; the deck
  // options say whether the question and the answer are read by themselves.
  const uiLang = localeTag(locale);
  const speechOf = (side: StudySide) => speechText(side, (html) => new DOMParser().parseFromString(html, "text/html").body.textContent || "");
  useEffect(() => {
    if (!shown || !deck) return;
    const side = shown.revealed ? "back" : "front";
    if (speaksAuto(deck.options, side)) speak(speechOf(side === "back" ? shown.card.back : shown.card.front), speechLang(deck.options, side, uiLang));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown?.reviewId, shown?.revealed]);
  useEffect(() => () => stopSpeaking(), []);
  const sideTools = (which: "front" | "back", side: StudySide, holder: React.RefObject<HTMLDivElement | null>) =>
    deck && shown ? (
      <SideTools
        text={speechOf(side)}
        lang={speechLang(deck.options, which, uiLang)}
        holder={holder}
        autoplayAudio={!!deck.options?.audioAutoplay}
        showKey={`${shown.reviewId}:${which}`}
        label={which === "front" ? t("Vorderseite", "the front") : t("Rückseite", "the back")}
      />
    ) : null;
  const clock = deck ? { zone: deck.zone, dayStart: deck.dayStart } : { zone, dayStart: 4 };
  const outcomes = useMemo(
    // A card of a part of the deck with weights of its own (#344): its intervals.
    () => (deck && shown && !backendRef.current.custom?.practice ? preview(shown.card.memory, Date.now(), shown.card.weights ? { ...deck.params, weights: shown.card.weights } : deck.params, clock, fsrsCardId(shown.card.rowId, shown.card.sub)) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [deck?.params, deck?.zone, deck?.dayStart, shown?.reviewId, shown?.revealed],
  );
  // `waited`: it was given while the card's flag was being saved.
  const rate = useCallback(
    async (rating: StudyRating, waited = false) => {
      // A second press in the same moment is no answer to the next card.
      if (!shown?.revealed || !deck || shownNow.current?.reviewId !== shown.reviewId) return;
      if (busy.current) {
        if (busy.current === "flag") rateSoon.current = { reviewId: shown.reviewId, rating };
        return;
      }
      setNote("");
      const { card, reviewId } = shown;
      const state = timer.current;
      const durationMs = Math.min(MAX_DURATION, Math.round(state.spent + (state.since === null ? 0 : performance.now() - state.since)));
      const wasNew = !card.memory;
      const record = () => {
        putHistory((h) => [...h, { reviewId, card, rating, wasNew, durationMs }].slice(-UNDO_DEPTH));
        setRated((r) => [...r, { id: reviewId, key: keyOf(card), rating, wasNew }]);
        setPosition((p) => p + 1);
        // That the flag failed stays said.
        if (!waited) setError("");
      };
      const send = (refusal: (e: Error & { status?: number }) => void) =>
        ratings.send(
          { card, rating, reviewId, durationMs, reviewedAt: Date.now() },
          ({ deck: answer, offline }) => {
            if (answer) adopt(answer);
            // A leech (#811): said until the next rating (not the next
            // answer), the card list shows it later.
            const leech = (answer as { review?: { leech?: { suspended: boolean } } } | null)?.review?.leech;
            if (leech)
              setNote(
                leech.suspended
                  ? t("Lernbremse: Diese Karte vergisst du immer wieder – sie ist jetzt ausgesetzt. Formuliere sie in der Kartenliste um.", "Leech: you keep forgetting this card – it is suspended now. Rephrase it from the card list.")
                  : t("Lernbremse: Diese Karte vergisst du immer wieder. Formuliere sie um oder teile sie auf.", "Leech: you keep forgetting this card. Rephrase it or split it up."),
              );
            if (offline) putHistory((h) => h.map((done) => (done.reviewId === reviewId ? { ...done, offline } : done)));
          },
          refusal,
        );
      if (queue.current.length) {
        const memory = outcomes?.[rating].memory;
        if (memory) setDeck((d) => (d ? { ...d, counts: countsAfter(d.counts, card.memory, memory, Date.now(), d.dayEnd) } : d));
        record();
        void send((e) => {
          // It does not count, and its card comes back next – unless it is gone.
          setError(e.message);
          putHistory((h) => h.filter((done) => done.reviewId !== reviewId));
          setRated((r) => r.filter((done) => done.id !== reviewId));
          setPosition((p) => Math.max(1, p - 1));
          if (e.status === 404) return;
          refused.current.set(keyOf(card), reviewId);
          queue.current = [card, ...queue.current.filter((c) => keyOf(c) !== keyOf(card))];
        });
        // After it in the line, so a batch asked for now knows this rating.
        void forward();
        return;
      }
      // The last card of the batch: what comes next depends on this rating.
      busy.current = "save";
      try {
        await patiently(async () => {
          if (answered.current !== reviewId) {
            // Refused: nothing to take back, least of all the rating before it.
            const refusal = (e: Error) => {
              undoSoon.current = false;
              setError(e.message);
            };
            if (!(await send(refusal))) return;
            answered.current = reviewId;
            record();
          }
          await forward();
        });
      } catch (e) {
        undoSoon.current = false;
        setError((e as Error).message);
      } finally {
        busy.current = false;
        if (undoSoon.current) setUndoTurn((n) => n + 1);
      }
    },
    [shown, deck, outcomes, ratings, adopt, putHistory, forward, patiently, t],
  );
  const close = useCallback(() => {
    // A rating that waits for the flag goes into the line behind it.
    const soon = rateSoon.current;
    if (soon) {
      rateSoon.current = null;
      busy.current = false;
      void rate(soon.rating, true);
    }
    if (!ratings.waiting().length) return closeRef.current();
    busy.current = "close";
    setClosing(true);
    void Promise.race([ratings.settled(), new Promise((done) => setTimeout(done, CLOSE_WAIT))]).then(() => open.current && closeRef.current());
  }, [ratings, rate]);
  // A card action (#811) on the card shown: logged for undo like a rating;
  // a card that leaves the session makes way for the next one.
  const actOnCard = useCallback(
    async (request: CardOpRequest) => {
      const actions = backendRef.current.actions;
      if (!shown || busy.current || !actions) return;
      if (actions.offline()) {
        setError(t("Kartenaktionen brauchen eine Verbindung.", "Card actions need a connection."));
        return;
      }
      busy.current = request.op === "flag" ? "flag" : "save";
      try {
        const answer = await ratings.inOrder(() => actions.run(shown.card, request));
        if (answer.deck) adopt(answer.deck);
        setError("");
        const flagName = (n: number) => t(FLAG_NAMES[n as 1].de, FLAG_NAMES[n as 1].en);
        const said: Record<CardOp, string> = {
          bury: t("Karte bis morgen zurückgestellt.", "Card buried until tomorrow."),
          unbury: t("Karte zurückgeholt.", "Card unburied."),
          suspend: t("Karte ausgesetzt.", "Card suspended."),
          unsuspend: t("Karte wieder aufgenommen.", "Card unsuspended."),
          flag: request.flag ? t(`Markiert: ${flagName(request.flag)}.`, `Flagged: ${flagName(request.flag)}.`) : t("Markierung entfernt.", "Flag removed."),
          reset: t("Karte zurückgesetzt – sie ist wieder neu.", "Card reset – it is new again."),
          due: t("Fälligkeit festgelegt.", "Due date set."),
        };
        if (!LEAVES.has(request.op) || !answer.id || !queue.current.length) setAnnounce(said[request.op]);
        if (!answer.id) {
          undoSoon.current = false;
          return;
        }
        putHistory((h) => [...h, { reviewId: answer.id!, card: shown.card, rating: 3 as StudyRating, wasNew: false, durationMs: 0, action: { id: answer.id!, op: request.op } }].slice(-UNDO_DEPTH));
        if (request.op === "flag") {
          setShown((s) => (s ? { ...s, card: { ...s.card, flag: request.flag || undefined } } : s));
          return;
        }
        if (LEAVES.has(request.op)) await patiently(() => forward(said[request.op]));
      } catch (e) {
        undoSoon.current = false;
        setError((e as Error).message);
      } finally {
        busy.current = false;
        if (undoSoon.current || rateSoon.current) setUndoTurn((n) => n + 1);
      }
    },
    [shown, forward, patiently, adopt, putHistory, ratings, t],
  );
  const undo = useCallback(async () => {
    // A rating that still waits was last: it is not given. Unless this is the
    // undo that waited before it.
    if (rateSoon.current && (busy.current || !undoSoon.current)) {
      rateSoon.current = null;
      return;
    }
    if (busy.current) {
      if (busy.current !== "close") undoSoon.current = true;
      return;
    }
    undoSoon.current = false;
    const wanted = historyNow.current.at(-1);
    if (!wanted) return;
    // Taking a flag back leaves the card too: a rating waits for it.
    busy.current = wanted.action?.op === "flag" ? "flag" : "undo";
    await ratings.settled();
    // As it is now: kept on the device meanwhile, or refused – then its card
    // is back already.
    const last = historyNow.current.find((done) => done.reviewId === wanted.reviewId);
    const ended = () => {
      busy.current = false;
      if (undoSoon.current || rateSoon.current) setUndoTurn((n) => n + 1);
    };
    if (!last) return ended();
    // The card again; the one shown waits behind it (unless it is that card
    // itself, back in the session – #814).
    const back = (card: StudyCard, said: string) => {
      const now = phase === "card" ? shownNow.current?.card : undefined;
      queue.current = [...(now ? [now] : []), ...queue.current.filter((c) => !now || keyOf(c) !== keyOf(now))].filter((c) => keyOf(c) !== keyOf(card));
      show(card, false, said);
    };
    if (last.action) {
      const undone = t("Letzte Aktion rückgängig gemacht.", "Last action undone.");
      try {
        const answer = await backendRef.current.actions!.undo(last.action.id);
        if (answer.deck) adopt(answer.deck);
        putHistory((h) => h.slice(0, -1));
        if (last.action.op === "flag") {
          // The flag before: the card as it was when flagged.
          setShown((s) => (s && s.card.rowId === last.card.rowId && s.card.sub === last.card.sub ? { ...s, card: { ...s.card, flag: last.card.flag } } : s));
          setAnnounce(undone);
        } else back(last.card, undone);
      } catch (e) {
        undoSoon.current = false;
        setError((e as Error).message);
      } finally {
        ended();
      }
      return;
    }
    try {
      const answer = await backendRef.current.undo(last);
      if (answer.deck) adopt(answer.deck);
      putHistory((h) => h.slice(0, -1));
      setRated((r) => r.slice(0, -1));
      setPosition((p) => Math.max(1, p - 1));
      // Unrated.
      back(answer.card ?? last.card, t("Letzte Wertung rückgängig gemacht.", "Last rating undone."));
    } catch (e) {
      undoSoon.current = false;
      setError((e as Error).message);
    } finally {
      ended();
    }
  }, [phase, show, adopt, putHistory, ratings, t]);
  useEffect(() => {
    if (undoSoon.current && !busy.current) void undo();
  }, [undoTurn, undo]);
  useEffect(() => {
    const soon = rateSoon.current;
    if (!soon || busy.current) return;
    rateSoon.current = null;
    if (soon.reviewId === shown?.reviewId) void rate(soon.rating, true);
  }, [undoTurn, rate, shown?.reviewId]);
  // Keys win over the app's shortcuts while the session is open. Renewed with
  // the card shown, not a moment later: a quick Z takes back what is seen.
  const actions = backend.actions;
  useLayoutEffect(() => {
    const key = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      // Dialogs and menus above the session and form fields keep their keys.
      if (dialog || menuOpen || forCard(root.current, e)) return;
      if (target?.closest?.("input, textarea, select, [contenteditable='true'], .find-bar")) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        // The scratchpad first, then the session.
        if (scratch) {
          setScratch(false);
          root.current?.focus();
        } else close();
        return;
      }
      if (singleKeyOff(e)) return;
      if ((e.key === "s" || e.key === "S") && !e.metaKey && !e.ctrlKey && !e.altKey && phase === "card") {
        e.preventDefault();
        e.stopPropagation();
        setScratch((open) => !open);
        return;
      }
      if (phase === "wait" && (e.key === " " || e.key === "Enter") && !target?.closest?.(PRESSABLE)) {
        e.preventDefault();
        void load(true).catch((error) => setError((error as Error).message));
        return;
      }
      if ((e.key === "z" || e.key === "Z") && !e.altKey && !e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        void undo();
        return;
      }
      // Card actions (#811): @ suspends (also typed with AltGr), Ctrl/⌘+1–4
      // flags – a second time takes the flag away.
      if (actions && phase === "card" && shown) {
        if (e.key === "@") {
          e.preventDefault();
          e.stopPropagation();
          void actOnCard({ op: "suspend" });
          return;
        }
        const digit = /^Digit([1-4])$/.exec(e.code);
        if (digit && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
          e.preventDefault();
          e.stopPropagation();
          const flag = Number(digit[1]);
          void actOnCard({ op: "flag", flag: shown.card.flag === flag ? 0 : flag });
          return;
        }
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (phase !== "card" || !shown) return;
      if (e.key === " " || e.key === "Enter") {
        // Buttons keep Enter and Space.
        if (target?.closest?.(PRESSABLE)) return;
        e.preventDefault();
        e.stopPropagation();
        // A key held down is no answer to the cards after it.
        if (e.repeat) return;
        if (!shown.revealed) reveal();
        else void rate(shown.suggested ?? 3);
        return;
      }
      // Multiple choice: A–E (or the digits before revealing) pick.
      const letter = CHOICE_KEYS.indexOf(e.key.toUpperCase());
      const choice = shown.card.choice;
      if (choice && !shown.revealed && (letter >= 0 || /^[1-5]$/.test(e.key))) {
        const position = letter >= 0 ? letter : Number(e.key) - 1;
        if (position < order.length && !e.repeat) {
          e.preventDefault();
          e.stopPropagation();
          pick(order[position]);
        }
        return;
      }
      if (["1", "2", "3", "4"].includes(e.key)) {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) void rate(Number(e.key) as StudyRating);
        return;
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
        void actOnCard({ op: "bury" });
      } else if ((e.key === "i" || e.key === "I") && !actions.offline()) {
        e.preventDefault();
        e.stopPropagation();
        setDialog("info");
      } else if ((e.key === "e" || e.key === "E") && actions.edit && !actions.offline()) {
        e.preventDefault();
        e.stopPropagation();
        actions.edit(shown.card);
      }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [phase, shown, reveal, rate, undo, order, pick, load, actions, actOnCard, dialog, menuOpen, scratch, close]);
  // Swiping a revealed card (pointer events; the transform is set through
  // the element's style object, which the CSP allows).
  const drag = useRef<{ id: number; x: number; y: number; moved: boolean } | null>(null);
  const cardOpen = useCardPress(root);
  // Gestures the zoom of an occlusion picture took (pinch, pan, double tap).
  const zoomGate = useRef({ claimed: false }).current;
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
    if (zoomGate.claimed) {
      // A second finger: the picture zooms, the swipe is off.
      if (drag.current) resetCard();
      drag.current = null;
      return;
    }
    if (e.button !== 0 || (e.target as HTMLElement).closest(`${PRESSABLE}, input, video, audio, .study-choices`)) return;
    // The edges belong to the system and the app (back, sidebar).
    if (e.clientX < EDGE || e.clientX > innerWidth - EDGE || e.clientY < EDGE || e.clientY > innerHeight - EDGE) return;
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current,
      el = cardRef.current;
    if (!d || d.id !== e.pointerId || !el || !shown?.revealed) return;
    if (zoomGate.claimed) {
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
    if (zoomGate.claimed) {
      if (d.moved) resetCard();
      return;
    }
    if (!d.moved) {
      // A choice card is answered by its options; a tap elsewhere reveals,
      // unless it closed a mentioned person's card.
      if (!cardOpen.current && !shown?.revealed && !(shown?.card.choice && (e.target as HTMLElement).closest(".study-choices"))) reveal();
      return;
    }
    const rating = directionOf(e.clientX - d.x, e.clientY - d.y, el);
    resetCard();
    if (rating && shown?.revealed) void rate(rating);
  };
  const left = deck ? deck.counts.new + deck.counts.learning + deck.counts.review : 0;
  const practice = !!backend.custom?.practice;
  const reviewed = rated.length;
  const labels: Record<StudyRating, string> = { 1: t("Nochmal", "Again"), 2: t("Schwer", "Hard"), 3: t("Gut", "Good"), 4: t("Leicht", "Easy") };
  const minutes = Math.max(1, Math.round((Date.now() - started.current) / 60_000));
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
  // its learning phase comes again), also while its rating is on its way; at
  // the end all of them.
  const atCard = !!shown && rated.at(-1)?.id !== shown.reviewId;
  const step = atCard ? position : reviewed;
  const steps = atCard ? Math.max(position, position - 1 + left) : reviewed + left;
  // The summary: cards (each once), new ones, the share known and the
  // ratings by button.
  const cardsSeen = new Set(rated.map((r) => r.key)).size;
  const newSeen = new Set(rated.filter((r) => r.wasNew).map((r) => r.key)).size;
  const known = reviewed ? rated.filter((r) => r.rating >= 3).length / reviewed : 0;
  const spread = ([1, 2, 3, 4] as const).map((r) => ({ rating: r, n: rated.filter((x) => x.rating === r).length }));
  const percent = new Intl.NumberFormat(localeTag(locale), { style: "percent", maximumFractionDigits: 0 });
  const repeats = shown ? backRepeats(shown.card) : false;
  const ownBack = !!shown && shown.card.kind !== "cloze" && !shown.card.occlusion && !repeats;
  const maskText = shown?.card.occlusion && "text" in shown.card.back ? shown.card.back.text : "";
  const flagNow = shown?.card.flag && shown.card.flag >= 1 && shown.card.flag <= 4 ? FLAG_NAMES[shown.card.flag as 1] : null;
  const flagLabel = flagNow ? t(`Markiert: ${t(flagNow.de, flagNow.en)}`, `Flagged: ${t(flagNow.de, flagNow.en)}`) : "";
  return (
    <div className="study-focus" role="dialog" aria-modal="true" aria-label={t(`Lernen: ${title}`, `Study: ${title}`)} tabIndex={-1} ref={root}>
      <header className="study-focus-bar">
        <button className="icon-button" onClick={close} disabled={closing} aria-busy={closing || undefined} title={t("Sitzung beenden", "End session") + keyHints.suffix("Escape")} aria-label={t("Sitzung beenden", "End session")}>
          {closing ? <CircleNotch size={20} className="spin" aria-hidden /> : <X size={20} />}
        </button>
        <span className="study-focus-title">{title}</span>
        {deck && (
          // The numbers with their words (on a phone in small type below
          // each); read as one sentence.
          <p className="study-focus-counts" title={`${kinds.new} · ${kinds.learning} · ${kinds.review}`}>
            <span className="sr-only">{countsLabel}</span>
            {(["new", "learning", "review"] as const).map((kind, i) => (
              <span key={kind} className={`study-focus-count ${kind}${current === kind ? " current" : ""}`} aria-hidden>
                {i > 0 && <span className="study-focus-sep">·</span>}
                <b>{deck.counts[kind]}</b>
                <span className="study-focus-word">{kinds[kind]}</span>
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
              <PageMenu.Content
                sheet={sheetMenu}
                collisionPadding={safeCollisionPadding()}
                className="dropdown study-over"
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
                    run={(request) => void actOnCard(request)}
                    onInfo={() => setDialog("info")}
                    onEdit={actions.edit ? () => actions.edit!(shown.card) : undefined}
                    onDue={() => setDialog("due")}
                    offline={actions.offline()}
                    withKeys
                  />
                )}
              </PageMenu.Content>
            </Dropdown.Portal>
          </Dropdown.Root>
        )}
        <button
          className="icon-button study-scratch-toggle"
          onClick={() => setScratch((open) => !open)}
          disabled={phase !== "card"}
          aria-pressed={scratch}
          aria-keyshortcuts={keyHints.aria("S")}
          title={t("Notizzettel", "Scratchpad") + keyHints.suffix("S")}
          aria-label={t("Notizzettel", "Scratchpad")}
        >
          <NotePencil size={20} />
        </button>
        <button className="icon-button" onClick={() => void undo()} disabled={!history.length} title={t("Letzte Wertung rückgängig", "Undo last rating") + keyHints.suffix("Z")} aria-label={t("Letzte Wertung rückgängig", "Undo last rating")}>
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
      <div className="study-progress-row">
        <progress className="study-progress" max={Math.max(1, reviewed + left)} value={reviewed} aria-label={t("Fortschritt", "Progress")} />
        {deck && steps > 0 && (
          <span className="study-progress-text" aria-hidden>
            {step} / {steps}
          </span>
        )}
      </div>
      {notice}
      <div className="sr-only" aria-live="polite">
        {announce}
      </div>
      {error && (
        <p className="study-error study-focus-error" role="alert">
          {error}
        </p>
      )}
      {note && (
        <p className="study-notice study-focus-note" role="status">
          {note}
        </p>
      )}
      {/* After a card: its rating or action is on its way, too. */}
      {phase === "loading" && <p className="study-focus-loading muted">{shown ? t("Einen Moment …", "One moment …") : t("Karten werden geladen …", "Loading cards …")}</p>}
      {phase === "card" && shown && deck && (
        <section className="study-focus-main">
          <div
            className={`study-card${shown.revealed ? " revealed" : ""}${swipe ? ` swipe-${swipe} rating-${swipe}` : ""}${scratch ? " with-scratchpad" : ""}`}
            ref={cardRef}
            tabIndex={-1}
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
            {flagLabel && (
              <span className={`study-card-flag flag-${shown.card.flag}`} title={flagLabel}>
                <Flag weight="fill" aria-hidden />
                <span className="sr-only">{flagLabel}</span>
              </span>
            )}
            {/* The question keeps its place when the answer comes: it sits
                in the card's middle row, the answer in the row below. */}
            <div className="study-question">
              {shown.card.context && (
                <div className="study-context">
                  <Side side={shown.card.context} pageId={pageId} rowId={shown.card.rowId} shareToken={shareToken} />
                </div>
              )}
              {/* A cloze card shows its text once: with gaps, then filled; an
                  image occlusion card its picture, the masks asked opened. */}
              {shown.card.occlusion ? (
                <div className="study-side study-front">
                  <OcclusionImage occlusion={shown.card.occlusion} reveal={shown.revealed} zoom={zoomGate} />
                </div>
              ) : shown.card.kind === "cloze" && shown.revealed ? (
                <div className="study-side study-front study-back" ref={backRef} tabIndex={-1} role="group" aria-label={t("Antwort", "Answer")}>
                  {sideTools("back", shown.card.back, backRef)}
                  <Side side={shown.card.back} pageId={pageId} rowId={shown.card.rowId} shareToken={shareToken} />
                </div>
              ) : (
                <div className="study-side study-front" ref={frontRef}>
                  {sideTools("front", shown.card.front, frontRef)}
                  <Side side={shown.card.front} pageId={pageId} rowId={shown.card.rowId} shareToken={shareToken} />
                </div>
              )}
              {shown.card.typed && (
                <div className="study-typed">
                  <input
                    ref={typedRef}
                    className="study-typed-input"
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
                        else void rate(shown.suggested ?? 3);
                      } else if (e.key === "Escape") {
                        // With text, the first Escape only leaves the field.
                        e.stopPropagation();
                        e.preventDefault();
                        if (shown.typed.trim() && !shown.revealed) root.current?.focus();
                        else close();
                      }
                    }}
                  />
                </div>
              )}
              {shown.card.choice && (
                <ChoiceOptions options={shown.card.choice.options} order={order} correct={shown.card.choice.correct} picked={shown.revealed ? (shown.picked ?? -1) : null} onPick={pick} />
              )}
            </div>
            <div className="study-answer-area">
              {shown.card.hint && !shown.revealed && (
                <div className="study-hint">
                  {shown.hint ? (
                    <Side side={shown.card.hint} pageId={pageId} rowId={shown.card.rowId} shareToken={shareToken} />
                  ) : (
                    <button className="button compact" title={keyHints.keys("H") || undefined} onClick={() => setShown({ ...shown, hint: true })}>
                      <Lightbulb aria-hidden /> {t("Hinweis", "Hint")}
                    </button>
                  )}
                </div>
              )}
              {shown.revealed && (
                <div className="study-answer-in">
                  {shown.card.typed && shown.result && <TypedVerdict result={shown.result} typed={shown.typed} />}
                  {(ownBack || maskText || shown.card.note || shown.card.extra) && <div className="study-side study-back" ref={shown.card.kind === "cloze" ? undefined : backRef} tabIndex={-1} role="group" aria-label={t("Antwort", "Answer")}>
                    {/* A typed or choice card whose back is just the expected
                        answer: shown once (the comparison, the marked option). */}
                    {ownBack && (
                      <>
                        <hr />
                        {sideTools("back", shown.card.back, backRef)}
                        <Side side={shown.card.back} pageId={pageId} rowId={shown.card.rowId} shareToken={shareToken} />
                      </>
                    )}
                    {maskText && <p className="study-text occlusion-answer">{maskText}</p>}
                    {shown.card.note && (
                      <div className="study-extra">
                        <Side side={shown.card.note} pageId={pageId} rowId={shown.card.rowId} shareToken={shareToken} />
                      </div>
                    )}
                    {shown.card.extra && (
                      <div className="study-extra">
                        <Side side={shown.card.extra} pageId={pageId} rowId={shown.card.rowId} shareToken={shareToken} />
                      </div>
                    )}
                  </div>}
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
            <span className={`study-swipe-label rating-${swipe}`} aria-hidden>
              {labels[swipe]}
            </span>
          )}
          <div className="study-answer-bar">
            {!shown.revealed ? (
              <button className="button primary study-reveal" onClick={reveal}>
                {shown.card.typed ? t("Prüfen", "Check") : t("Antwort zeigen", "Show answer")} <kbd>{shown.card.typed ? "↵" : t("Leertaste", "Space||key")}</kbd>
              </button>
            ) : (
              <>
                {/* Touch screens: which way rates what. */}
                <p className="study-swipe-hint" aria-hidden>
                  {t("← Nochmal · ↑ Leicht · ↓ Schwer · Gut →", "← Again · ↑ Easy · ↓ Hard · Good →")}
                </p>
                <div className="study-ratings" role="group" aria-label={t("Wie gut wusstest du es?", "How well did you know it?")}>
                  {([1, 2, 3, 4] as const).map((r) => {
                    // Practice (#814): what the rating does in the session.
                    const interval = outcomes
                      ? intervalOfMemory(outcomes[r].memory, Date.now(), clock)
                      : practice
                        ? r <= 2
                          ? { short: t("gleich wieder", "again soon"), long: t("gleich wieder in dieser Sitzung", "again soon in this session") }
                          : { short: t("fertig", "done"), long: t("fertig für diese Sitzung", "done for this session") }
                        : null;
                    return (
                      <button
                        key={r}
                        className={`button study-rate rating-${r}${shown.suggested === r ? " suggested" : ""}`}
                        onClick={() => void rate(r)}
                        aria-keyshortcuts={keyHints.aria(String(r))}
                      >
                        <span className="study-rate-label">
                          {keyHints.keys(String(r)) && <kbd aria-hidden>{r}</kbd>} {labels[r]}
                          <span className="sr-only">
                            {interval && (practice ? `, ${interval.long}` : t(`, nächste Wiederholung ${interval.long}`, `, next review ${interval.long}`))}
                            {shown.suggested === r && t(" (Vorschlag)", " (suggested)")}
                          </span>
                        </span>
                        {interval && (
                          <span className={`study-rate-interval${practice ? " in-words" : ""}`} aria-hidden>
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
        </section>
      )}
      {phase === "wait" && deck?.nextDue && (
        <section className="study-focus-main study-summary study-wait" aria-labelledby="study-wait-title">
          <Hourglass size={34} aria-hidden />
          <h2 id="study-wait-title">
            {(() => {
              const minutes = Math.max(1, Math.ceil((deck.nextDue - clockNow) / 60_000));
              const at = new Date(deck.nextDue).toLocaleTimeString([], clockOptions({ hour: "2-digit", minute: "2-digit" }));
              const wait = minutesText(minutes, format, t);
              return minutes >= 60 ? t(`Nächste Karte um ${at}`, `Next card at ${at}`) : t(`Nächste Karte in ${wait}`, `Next card in ${wait}`);
            })()}
          </h2>
          <p className="muted">
            {t(
              "Nur noch Karten in der Lernphase sind übrig – sie kommen wieder, sobald ihr Abstand vorbei ist. Du kannst warten oder sie früher zeigen.",
              "Only cards in the learning phase are left – they come back once their interval has passed. You can wait or show them sooner.",
            )}
          </p>
          <div className="study-summary-actions">
            <button className="button" onClick={() => setPhase("done")}>
              {t("Sitzung beenden", "End session")}
            </button>
            <button className="button primary" autoFocus onClick={() => void load(true).catch((e) => setError((e as Error).message))}>
              {t("Früher zeigen", "Show sooner")}
            </button>
          </div>
        </section>
      )}
      {phase === "done" && (
        <section className="study-focus-main study-summary" aria-labelledby="study-summary-title">
          <h2 id="study-summary-title">{backend.custom ? t("Sitzung beendet", "Session finished") : deck?.nextDue ? t("Für jetzt geschafft", "Done for now") : t("Geschafft für heute", "Done for today")}</h2>
          {reviewed > 0 && (
            <>
              <ul className="study-summary-tiles">
                <li className="study-summary-tile">
                  <strong>{format(cardsSeen)}</strong>
                  <span>
                    {cardsSeen === 1 ? t("Karte", "card") : t("Karten", "cards")}
                    {newSeen > 0 && t(` · ${newSeen} neu`, ` · ${newSeen} new`)}
                  </span>
                </li>
                <li className="study-summary-tile">
                  <strong>{minutesText(minutes, format, t)}</strong>
                  <span>{t("Lernzeit", "Study time")}</span>
                </li>
                <li className="study-summary-tile">
                  <strong>{percent.format(known)}</strong>
                  <span>{t("gewusst (Gut/Leicht)", "known (Good/Easy)")}</span>
                </li>
                {deck?.streak ? (
                  <li className="study-summary-tile">
                    <strong>
                      <Fire aria-hidden weight="fill" className="study-streak-icon" /> {format(deck.streak)}
                    </strong>
                    <span>{deck.streak === 1 ? t("Lerntag in Folge", "study day in a row") : t("Lerntage in Folge", "study days in a row")}</span>
                  </li>
                ) : null}
              </ul>
              {/* The ratings by button: a bar (drawn, so no style attribute)
                  and the numbers with their words. */}
              <div className="study-summary-spread">
                <svg className="study-spread-bar" viewBox={`0 0 ${reviewed} 1`} preserveAspectRatio="none" aria-hidden>
                  {spread.map((s, i) => {
                    const x = spread.slice(0, i).reduce((sum, p) => sum + p.n, 0);
                    return s.n ? <rect key={s.rating} className={`rating-${s.rating}`} x={x} y={0} width={s.n} height={1} /> : null;
                  })}
                </svg>
                <ul className="study-spread-legend" aria-label={t("Wertungen", "Ratings")}>
                  {spread.map((s) => (
                    <li key={s.rating} className={`rating-${s.rating}${s.n ? "" : " is-zero"}`}>
                      <strong>{format(s.n)}</strong>
                      <span>{labels[s.rating]}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </>
          )}
          {deck?.nextDue && (
            <p className="muted">
              {t(
                `Die nächste Karte in der Lernphase ist um ${new Date(deck.nextDue).toLocaleTimeString([], clockOptions({ hour: "2-digit", minute: "2-digit" }))} dran.`,
                `The next card in the learning phase is up at ${new Date(deck.nextDue).toLocaleTimeString([], clockOptions({ hour: "2-digit", minute: "2-digit" }))}.`,
              )}
            </p>
          )}
          {deck && typeof deck.tomorrow === "number" && <p className="muted">{t(`Morgen fällig: ${deck.tomorrow}`, `Due tomorrow: ${deck.tomorrow}`)}</p>}
          {backend.custom?.practice && reviewed > 0 && <p className="muted">{t("Geübt, ohne etwas neu zu planen – dein Lernstand ist unverändert.", "Practised without rescheduling – your learning state is unchanged.")}</p>}
          <div className="study-summary-actions">
            {backend.more && (
              <button
                className="button"
                onClick={async () => {
                  try {
                    await backendRef.current.more?.();
                    setPhase("loading");
                    await load();
                  } catch (e) {
                    setError((e as Error).message);
                  }
                }}
              >
                {t("Heute mehr lernen (+10 neue)", "Study more today (+10 new)")}
              </button>
            )}
            {next ? (
              <>
                <button className="button" onClick={() => closeRef.current()}>
                  {t("Beenden", "Finish")}
                </button>
                <button className="button primary" onClick={next.start} autoFocus>
                  {t(`Weiter mit ${next.title}`, `Continue with ${next.title}`)}
                </button>
              </>
            ) : (
              <button className="button primary" onClick={() => closeRef.current()} autoFocus>
                {t("Zurück zum Stapel", "Back to the deck")}
              </button>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
