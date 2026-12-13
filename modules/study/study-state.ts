// A person's learning state of a card (card_states) and what feeds it: the
// ratings that count (review_log) and the manual changes (card_events).
// - The state is the fold of the log (modules/study/study-actions.ts
//   foldCard): undo marks an entry undone and replays the rest.
// - No row means a new card without marks; a new card with a mark
//   (suspended, buried, a flag, a leech; schema 105, 148) keeps a row of
//   state 0 so the mark has a place.
// - Study data is private: only `user_id = the person` is ever read.
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { and, eq, gte, inArray, isNotNull, isNull, ne, not, or, sql } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { reviewLogTable } from "@/modules/platform/db-schema/review-log";
import { cardEventsTable } from "./db-schema/card-events";
import { cardStatesTable } from "./db-schema/card-states";
import { isLeech, type FoldEvent } from "./study-actions";
import { addDays } from "./study-day";
import { ratings, type Memory } from "./fsrs";
import type { DeckOptions } from "@/modules/shared/study-schema";
import type { Identity, Page } from "@/modules/shared/types";

// Undo reaches back this far (§6.4), for ratings and card actions.
export const UNDO_WINDOW = 24 * 3_600_000;

export type MemoryRow = {
  state: number | null;
  step: number | null;
  due: number | null;
  due_day: string | null;
  stability: number | null;
  difficulty: number | null;
  reps: number | null;
  lapses: number | null;
  last_review: number | null;
};
// The columns of card_states that memoryOf() reads.
export const MEMORY = {
  state: cardStatesTable.state,
  step: cardStatesTable.step,
  due: cardStatesTable.due,
  due_day: cardStatesTable.due_day,
  stability: cardStatesTable.stability,
  difficulty: cardStatesTable.difficulty,
  reps: cardStatesTable.reps,
  lapses: cardStatesTable.lapses,
  last_review: cardStatesTable.last_review,
};
function memoryState(state: number): Memory["state"] {
  if (state === 1 || state === 2 || state === 3) return state;
  throw new Error("Invalid stored card state");
}
export const memoryOf = (s: MemoryRow): Memory | null =>
  s.state
    ? {
        state: memoryState(s.state),
        step: Number(s.step),
        due: Number(s.due),
        dueDay: s.due_day,
        stability: Number(s.stability),
        difficulty: Number(s.difficulty),
        reps: Number(s.reps),
        lapses: Number(s.lapses),
        lastReview: Number(s.last_review),
      }
    : null;

export type StateRow = MemoryRow & {
  suspended: number;
  buried_day: string | null;
  flag: number;
  leech: number;
  orphaned_at: number | null;
};
export const STATE_COLUMNS = {
  ...MEMORY,
  suspended: cardStatesTable.suspended,
  buried_day: cardStatesTable.buried_day,
  flag: cardStatesTable.flag,
  leech: cardStatesTable.leech,
  orphaned_at: cardStatesTable.orphaned_at,
};
// or() of fixed conditions is never undefined.
const MARKED = or(eq(cardStatesTable.suspended, 1), ne(cardStatesTable.flag, 0), ne(cardStatesTable.leech, 0), isNotNull(cardStatesTable.buried_day))!;
export const theCard = (userId: string, rowId: string, sub: string) => and(eq(cardStatesTable.user_id, userId), eq(cardStatesTable.row_id, rowId), eq(cardStatesTable.sub, sub));
export const VERSION_UP = sql`${cardStatesTable.version} + 1`;
// The person's row of the card, locked for the change that follows.
export const stateOf = async (userId: string, rowId: string, sub: string): Promise<StateRow | null> => {
  const [row] = await orm.select(STATE_COLUMNS).from(cardStatesTable).where(theCard(userId, rowId, sub)).limit(1).for("update");
  return row ?? null;
};

export async function storeState(user: Identity, page: Page, rowId: string, sub: string, memory: Memory | null) {
  if (!memory) {
    await orm
      .update(cardStatesTable)
      .set({
        state: 0,
        step: 0,
        due: 0,
        due_day: null,
        stability: 0,
        difficulty: 0,
        reps: 0,
        lapses: 0,
        last_review: 0,
        orphaned_at: null,
        version: VERSION_UP,
        updated_at: Date.now(),
      })
      .where(and(theCard(user.id, rowId, sub), MARKED));
    await orm.delete(cardStatesTable).where(and(theCard(user.id, rowId, sub), not(MARKED)));
    return;
  }
  await orm
    .insert(cardStatesTable)
    .values({
      user_id: user.id,
      workspace_id: page.workspace_id,
      page_id: page.id,
      row_id: rowId,
      sub,
      state: memory.state,
      step: memory.step,
      due: memory.due,
      due_day: memory.dueDay,
      stability: memory.stability,
      difficulty: memory.difficulty,
      reps: memory.reps,
      lapses: memory.lapses,
      last_review: memory.lastReview,
      suspended: 0,
      updated_at: Date.now(),
    })
    .onConflictDoUpdate({
      target: [cardStatesTable.user_id, cardStatesTable.row_id, cardStatesTable.sub],
      set: {
        workspace_id: sql`excluded.workspace_id`,
        page_id: sql`excluded.page_id`,
        state: sql`excluded.state`,
        step: sql`excluded.step`,
        due: sql`excluded.due`,
        due_day: sql`excluded.due_day`,
        stability: sql`excluded.stability`,
        difficulty: sql`excluded.difficulty`,
        reps: sql`excluded.reps`,
        lapses: sql`excluded.lapses`,
        last_review: sql`excluded.last_review`,
        orphaned_at: null,
        version: VERSION_UP,
        updated_at: sql`excluded.updated_at`,
      },
    });
}
// A row of state 0 for a card never studied, so a mark has a place; a
// person's own state of the card is kept.
export async function ensureRow(user: Identity, page: Page, rowId: string, sub: string, suspended: 0 | 1 = 0) {
  await orm
    .insert(cardStatesTable)
    .values({
      user_id: user.id,
      workspace_id: page.workspace_id,
      page_id: page.id,
      row_id: rowId,
      sub,
      state: 0,
      step: 0,
      due: 0,
      due_day: null,
      stability: 0,
      difficulty: 0,
      reps: 0,
      lapses: 0,
      last_review: 0,
      suspended,
      updated_at: Date.now(),
    })
    .onConflictDoNothing({ target: [cardStatesTable.user_id, cardStatesTable.row_id, cardStatesTable.sub] });
}
// A new card without any mark needs no row.
export const tidy = async (userId: string, rowId: string, sub: string) =>
  await orm.delete(cardStatesTable).where(and(theCard(userId, rowId, sub), eq(cardStatesTable.state, 0), not(MARKED)));

// A card's ratings that count (not undone), for the fold.
export async function ratingsOf(userId: string, rowId: string, sub: string) {
  const rows = await orm
    .select({ id: reviewLogTable.id, rating: reviewLogTable.rating, reviewed_at: reviewLogTable.reviewed_at, zone: reviewLogTable.zone, due: reviewLogTable.due })
    .from(reviewLogTable)
    .where(and(eq(reviewLogTable.user_id, userId), eq(reviewLogTable.row_id, rowId), eq(reviewLogTable.sub, sub), isNull(reviewLogTable.undone_at)));
  return rows.map((l) => {
    const value = Number(l.rating);
    const rating = ratings.find((r) => r === value);
    if (rating === undefined) throw new Error("Invalid stored review rating");
    return { id: l.id, rating, reviewedAt: Number(l.reviewed_at), zone: l.zone, due: l.due == null ? null : Number(l.due) };
  });
}
// The resets and due dates of a card (not undone), for the fold.
export async function foldEvents(userId: string, rowId: string, sub: string): Promise<FoldEvent[]> {
  const rows = await orm
    .select({ id: cardEventsTable.id, kind: cardEventsTable.kind, at: cardEventsTable.at, value: cardEventsTable.value })
    .from(cardEventsTable)
    .where(
      and(eq(cardEventsTable.user_id, userId), eq(cardEventsTable.row_id, rowId), eq(cardEventsTable.sub, sub), inArray(cardEventsTable.kind, ["reset", "due"]), isNull(cardEventsTable.undone_at)),
    );
  return rows.map((r) => {
    let value: Pick<FoldEvent, "day" | "zone"> = {};
    try {
      value = r.value ? JSON.parse(r.value) : {};
    } catch (error) {
      console.warn("study: unreadable card event value", r.id, error);
    }
    return { id: r.id, kind: r.kind === "reset" ? "reset" : "due", at: Number(r.at), day: value.day, zone: value.zone };
  });
}

// A plain copy of the row (numbers as numbers) for card_events.before.
export const snapshot = (s: StateRow | null) =>
  s
    ? {
        state: Number(s.state),
        step: Number(s.step),
        due: Number(s.due),
        due_day: s.due_day,
        stability: Number(s.stability),
        difficulty: Number(s.difficulty),
        reps: Number(s.reps),
        lapses: Number(s.lapses),
        last_review: Number(s.last_review),
        suspended: Number(s.suspended),
        buried_day: s.buried_day,
        flag: Number(s.flag || 0),
        leech: Number(s.leech || 0),
      }
    : null;
export type Snapshot = ReturnType<typeof snapshot>;
const eventText = z.string();
export async function logEvent(user: Identity, page: Page, rowId: string, sub: string, batch: string, kind: string, value: Parameters<typeof eventText.safeParse>[0], before: Snapshot, day: string) {
  const text = eventText.safeParse(value);
  await orm.insert(cardEventsTable).values({
    id: randomUUID(),
    user_id: user.id,
    workspace_id: page.workspace_id,
    page_id: page.id,
    row_id: rowId,
    sub,
    batch,
    kind,
    value: value === undefined || value === null ? null : text.success ? text.data : JSON.stringify(value),
    before: JSON.stringify(before),
    at: Date.now(),
    day,
  });
}

// ---- Leeches (#811) ----

// After a lapse: a leech by the options' rule – marked, and suspended with
// the action "suspend". Logged with the rating's id (undone with it).
export async function markLeech(user: Identity, page: Page, rowId: string, sub: string, lapses: number, options: DeckOptions, reviewId: string, day: string) {
  if (!isLeech(lapses, options.leechThreshold)) return null;
  const before = await stateOf(user.id, rowId, sub);
  if (!before) return null;
  const suspend = options.leechAction === "suspend";
  await orm
    .update(cardStatesTable)
    .set({ leech: 1, ...(suspend && { suspended: 1 }), version: VERSION_UP, updated_at: Date.now() })
    .where(theCard(user.id, rowId, sub));
  await logEvent(user, page, rowId, sub, reviewId, "leech", options.leechAction, snapshot(before), day);
  return { action: options.leechAction, suspended: suspend };
}
export async function undoLeech(user: Identity, reviewId: string) {
  for (const e of await orm
    .select({ id: cardEventsTable.id, row_id: cardEventsTable.row_id, sub: cardEventsTable.sub, before: cardEventsTable.before })
    .from(cardEventsTable)
    .where(and(eq(cardEventsTable.user_id, user.id), eq(cardEventsTable.batch, reviewId), eq(cardEventsTable.kind, "leech"), isNull(cardEventsTable.undone_at)))) {
    const before: Snapshot = JSON.parse(e.before || "null");
    await orm
      .update(cardStatesTable)
      .set({ leech: before?.leech ?? 0, suspended: before?.suspended ?? 0, updated_at: Date.now() })
      .where(theCard(user.id, e.row_id, e.sub));
    await tidy(user.id, e.row_id, e.sub);
    await orm.update(cardEventsTable).set({ undone_at: Date.now() }).where(eq(cardEventsTable.id, e.id));
  }
}

// The streak (#study's "Serie", the end of a focus session): consecutive
// study days with a rating up to today – today counts once
// studied; studied yesterday but not yet today keeps the streak.
// Without a workspace: across all of the person's workspaces.
export async function studyStreak(user: Identity, workspaceId: string | null, today: string, pageId?: string) {
  const rows = await orm
    .selectDistinct({ day: reviewLogTable.day })
    .from(reviewLogTable)
    .where(
      and(
        eq(reviewLogTable.user_id, user.id),
        workspaceId ? eq(reviewLogTable.workspace_id, workspaceId) : undefined,
        isNull(reviewLogTable.undone_at),
        gte(reviewLogTable.day, addDays(today, -800)),
        pageId ? eq(reviewLogTable.page_id, pageId) : undefined,
      ),
    );
  const days = new Set(rows.map((d) => d.day));
  let day = days.has(today) ? today : addDays(today, -1);
  let streak = 0;
  while (days.has(day)) {
    streak++;
    day = addDays(day, -1);
  }
  return streak;
}
