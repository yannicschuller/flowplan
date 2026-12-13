// The learning state of a public link's practice (docs/specs/flashcards.md
// §7.3), kept only in the visitor's browser: localStorage under
// `flowplan-study:<shareToken>`, never a cookie, nothing sent anywhere.
// Without localStorage (blocked, a private window that refuses it) the
// practice keeps it in memory: a one-off session.
//
// Per deck of the link: the state of each card at the start of today
// (`base`) and today's ratings (`reviews`); a rating of an earlier study day
// is folded into the base on the next start, so the list stays short. The
// queue is built with the app's own functions (modules/study/study-offline.ts
// localQueue: modules/study/study-queue.ts and modules/study/fsrs), as offline in the app.
// Client-safe and pure apart from the storage; tested in
// tests/public-study.test.ts.
import { z } from "zod";
import { fsrsCardId, schedule, type FsrsParams, type Memory } from "./fsrs";
import { localQueue, type OfflineDeck, type PendingReview } from "./study-offline";
import { DEFAULT_DAY_START, studyClock, studyDay } from "./study-day";
import type { StudySettings } from "@/modules/shared/study-schema";
import { progressKey } from "./public-study-key";
import { cardKey } from "./study-queue";

// The ratings of one day kept per deck at most (more is not studied in a day).
export const MAX_DAY_REVIEWS = 5000;

export type DeckProgress = {
  // Card ("rowId\u0000sub") → its state at the start of `day`.
  base: Record<string, Memory>;
  day: string;
  reviews: PendingReview[];
  // "Heute mehr lernen": extra new cards per study day.
  more: Record<string, number>;
};
export type Progress = { v: 1; noted?: boolean; decks: Record<string, DeckProgress> };
const emptyProgress = (): Progress => ({ v: 1, decks: {} });

const memoryFields = z.object({ state: z.literal([1, 2, 3]), due: z.number(), stability: z.number() });
const reviewFields = z.object({ rowId: z.string(), sub: z.string(), rating: z.literal([1, 2, 3, 4]), reviewedAt: z.number() });
const dayText = z.string();
// What localStorage held; anything else is no progress.
export function parseProgress(raw: string | null | undefined): Progress {
  if (!raw) return emptyProgress();
  try {
    const value: unknown = JSON.parse(raw);
    if (!z.util.isObject(value) || value.v !== 1 || !(z.util.isObject(value.decks) || Array.isArray(value.decks))) return emptyProgress();
    const decks: Record<string, DeckProgress> = {};
    for (const [pageId, entry] of Object.entries(value.decks)) {
      if (!z.util.isObject(entry) && !Array.isArray(entry)) continue;
      const d = Array.isArray(entry) ? {} : entry;
      const base = Object.fromEntries(Object.entries(d.base || {}).filter((pair): pair is [string, Memory] => memoryFields.safeParse(pair[1]).success));
      const reviews = Array.isArray(d.reviews) ? d.reviews.filter((review): review is PendingReview => reviewFields.safeParse(review).success) : [];
      const more = Object.fromEntries(Object.entries(d.more || {}).filter((pair): pair is [string, number] => Number.isInteger(pair[1]) && Number(pair[1]) > 0));
      decks[pageId] = { base, day: dayText.safeParse(d.day).data ?? "", reviews: reviews.slice(-MAX_DAY_REVIEWS), more };
    }
    return { v: 1, ...(!!value.noted && { noted: true }), decks };
  } catch {
    return emptyProgress();
  }
}

export type PracticeSettings = Pick<StudySettings, "newPerDay" | "reviewsPerDay" | "retention" | "learningSteps" | "relearningSteps" | "maxInterval" | "buryNew" | "buryReviews" | "typedCompare">;
export const practiceParams = (s: PracticeSettings): FsrsParams => ({ retention: s.retention, learningSteps: s.learningSteps, relearningSteps: s.relearningSteps, maxInterval: s.maxInterval });

// The deck's progress on the study day of `now`: ratings of earlier days
// folded into the base, in the order made.
export function currentDeck(progress: DeckProgress | undefined, params: FsrsParams, now: number, zone: string): DeckProgress {
  const today = studyDay(now, zone, DEFAULT_DAY_START);
  const deck: DeckProgress = progress ? { base: { ...progress.base }, day: progress.day, reviews: [...progress.reviews], more: { ...progress.more } } : { base: {}, day: today, reviews: [], more: {} };
  const sorted = deck.reviews.sort((a, b) => a.reviewedAt - b.reviewedAt || (a.id < b.id ? -1 : 1));
  const kept: PendingReview[] = [];
  for (const r of sorted) {
    if (studyDay(r.reviewedAt, zone, DEFAULT_DAY_START) === today) {
      kept.push(r);
      continue;
    }
    const key = cardKey(r.rowId, r.sub);
    deck.base[key] = schedule(deck.base[key] ?? null, r.rating, r.reviewedAt, params, { zone: r.zone, dayStart: DEFAULT_DAY_START }, fsrsCardId(r.rowId, r.sub)).memory;
  }
  deck.reviews = kept;
  deck.day = today;
  for (const day of Object.keys(deck.more)) if (day !== today) delete deck.more[day];
  return deck;
}

// The session's batch (or only the counts, limit 0) like the server's
// study.queue answer, for modules/study/ui/focus-core.tsx.
export function practiceQueue<Card extends { rowId: string; sub: string }>(
  input: { pageId: string; title: string; settings: PracticeSettings; cards: Card[]; progress: DeckProgress },
  options: { now: number; zone: string; limit: number; ahead?: boolean },
) {
  const { settings, progress } = input;
  const today = studyClock(options.now, options.zone, DEFAULT_DAY_START);
  const limits = { new: settings.newPerDay + (progress.more[today.day] || 0), review: settings.reviewsPerDay };
  const deck: OfflineDeck<Card & { memory: Memory | null }> = {
    pageId: input.pageId,
    title: input.title,
    userId: "",
    zone: options.zone,
    dayStart: DEFAULT_DAY_START,
    day: progress.day,
    now: options.now,
    offline: true,
    configured: true,
    blocked: null,
    settings: { buryNew: settings.buryNew, buryReviews: settings.buryReviews, typedCompare: settings.typedCompare },
    params: practiceParams(settings),
    limits,
    baseLimits: { new: settings.newPerDay, review: settings.reviewsPerDay },
    done: { new: 0, review: 0, all: 0 },
    studiedRows: [],
    views: {},
    total: input.cards.length,
    cards: input.cards.map((c) => ({ ...c, memory: progress.base[cardKey(c.rowId, c.sub)] ?? null })),
  };
  return localQueue(deck, progress.reviews.map((r) => ({ ...r, userId: "", pageId: input.pageId })), options);
}

// localStorage, or memory when the browser refuses it.
export type ProgressStore = { persistent: boolean; read: () => Progress; write: (progress: Progress) => void; clear: () => void };
export function progressStore(token: string, storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null): ProgressStore {
  const key = progressKey(token);
  let memory = emptyProgress();
  let persistent = false;
  // A write the storage refused (full): reads take the memory until a write
  // is stored again.
  let unsaved = false;
  if (storage)
    try {
      const probe = `${key}:probe`;
      storage.setItem(probe, "1");
      storage.removeItem(probe);
      persistent = true;
    } catch {}
  return {
    persistent,
    read: () => {
      if (!persistent || unsaved) return memory;
      try {
        return parseProgress(storage!.getItem(key));
      } catch {
        return memory;
      }
    },
    write: (progress) => {
      memory = progress;
      if (!persistent) return;
      try {
        storage!.setItem(key, JSON.stringify(progress));
        unsaved = false;
      } catch {
        // Full: this session goes on in memory.
        unsaved = true;
      }
    },
    clear: () => {
      memory = emptyProgress();
      unsaved = false;
      try {
        storage?.removeItem(key);
      } catch {}
    },
  };
}
