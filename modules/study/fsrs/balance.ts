// Load balancing and easy days for FSRS reviews (#815, docs/specs/
// flashcards.md §4). After a rating, a card in review gets the study day
// FSRS chose (modules/study/fsrs schedule, fuzz included); this may move it a little
// within a small window around that day:
// - load balancing: toward days with fewer of the person's reviews due (the
//   weight of a day falls with the square of its load, as in Anki's load
//   balancer), picked with a seeded random number – the same card, count of
//   reviews and loads always give the same day;
// - easy days: weekdays with a reduced load (ISO 1 Monday … 7 Sunday) weigh
//   a tenth as much; without load balancing a card due on an easy day moves
//   to the nearest other day in the window (and stays where it is
//   otherwise).
// Only the due date changes: stability, difficulty, reps, lapses and the
// last review stay exactly as FSRS gave them, so the next review's elapsed
// days (and the memory model) are as without balancing. The log keeps the
// day chosen (review_log.due); replaying a card's log (undo, an older
// offline rating) keeps a logged day that lies in the window of the replayed
// one (keepLoggedDue), so balancing survives replays.
// Client-safe.
import { Temporal } from "@/modules/shared/date-values";
import { addDays, daysBetween, DEFAULT_DAY_START, studyDay, studyDayStart } from "../study-day";
import type { Memory } from "@/modules/shared/study-memory";

type BalanceOptions = { loadBalance: boolean; easyDays: readonly number[] };
// Weight of an easy day against an ordinary one.
const EASY_DAY_WEIGHT = 0.1;

// Half the window (days) around an interval: none under 3 days, then about
// 15 % (under a week), 10 % (under 20 days), 5 % – at least one day, at most
// a week.
export function balanceWindow(interval: number) {
  if (interval < 3) return 0;
  const share = interval < 7 ? 0.15 : interval < 20 ? 0.1 : 0.05;
  return Math.max(1, Math.min(7, Math.round(interval * share)));
}

// ISO weekday of a study day (1 Monday … 7 Sunday).
export const weekdayOf = (day: string) => Temporal.PlainDate.from(day).dayOfWeek;

// FNV-1a and one round of Mulberry32: a number in [0, 1) from a seed.
export function seededUnit(seed: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  let t = (h + 0x6d2b79f5) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

// The days a card due `interval` days after `today` may move to.
export function balanceDays(today: string, interval: number, maxInterval = 36500) {
  const d = balanceWindow(interval);
  const from = Math.max(1, interval - d),
    to = Math.max(from, Math.min(maxInterval, interval + d));
  const out: string[] = [];
  for (let i = from; i <= to; i++) out.push(addDays(today, i));
  return out;
}

// The day among `days` for a card first due on `planned`; `load` gives the
// reviews already due on a day. Deterministic in `seed`.
export function pickDay(planned: string, days: string[], load: (day: string) => number, options: BalanceOptions, seed: string) {
  if (!days.length) return planned;
  const easy = new Set(options.easyDays);
  const isEasy = (day: string) => easy.has(weekdayOf(day));
  if (!options.loadBalance) {
    if (!isEasy(planned)) return planned;
    const others = days.filter((d) => !isEasy(d));
    if (!others.length) return planned;
    // The nearest other day (the earlier one on a tie).
    return others.reduce((best, d) => {
      const a = Math.abs(daysBetween(planned, d)),
        b = Math.abs(daysBetween(planned, best));
      return a < b || (a === b && d < best) ? d : best;
    });
  }
  const weights = days.map((d) => (isEasy(d) ? EASY_DAY_WEIGHT : 1) / (Math.max(0, load(d)) + 1) ** 2);
  const total = weights.reduce((s, w) => s + w, 0);
  if (!(total > 0)) return planned;
  let r = seededUnit(seed) * total;
  for (let i = 0; i < days.length; i++) {
    r -= weights[i];
    if (r < 0) return days[i];
  }
  return days[days.length - 1];
}

const active = (options: BalanceOptions) => options.loadBalance || options.easyDays.length > 0;

// The memory with its due day balanced (only a card in review whose
// interval has a window); `today` is the study day of the rating.
export function balanceMemory(
  memory: Memory,
  today: string,
  load: (day: string) => number,
  options: BalanceOptions,
  { cardId, zone, dayStart = DEFAULT_DAY_START, maxInterval = 36500 }: { cardId: string; zone: string; dayStart?: number; maxInterval?: number },
): Memory {
  if (memory.state !== 2 || !memory.dueDay || !active(options)) return memory;
  const interval = daysBetween(today, memory.dueDay);
  if (!balanceWindow(interval)) return memory;
  const day = pickDay(memory.dueDay, balanceDays(today, interval, maxInterval), load, options, `${cardId}${memory.reps}`);
  return day === memory.dueDay ? memory : { ...memory, dueDay: day, due: studyDayStart(day, zone, dayStart) };
}

// A replayed review whose logged due day lies in the window of the replayed
// one: the logged day (it was balanced when the rating was made).
export function keepLoggedDue(memory: Memory, loggedDue: number | null | undefined, zone: string, dayStart = DEFAULT_DAY_START): Memory {
  if (memory.state !== 2 || !memory.dueDay || loggedDue == null || !Number.isFinite(loggedDue) || loggedDue <= 0) return memory;
  const logged = studyDay(loggedDue, zone, dayStart);
  if (logged === memory.dueDay) return memory;
  const reviewed = studyDay(memory.lastReview, zone, dayStart);
  const d = balanceWindow(daysBetween(reviewed, memory.dueDay));
  if (!d || logged <= reviewed || Math.abs(daysBetween(memory.dueDay, logged)) > d) return memory;
  return { ...memory, dueDay: logged, due: studyDayStart(logged, zone, dayStart) };
}
