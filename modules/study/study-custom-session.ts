// study.custom (#814, docs/specs/flashcards.md §6.7): the cards of a custom
// study session – forgotten cards, reviewing ahead, previewing new cards,
// cramming by a search – with their content, in the order they come
// (selection: modules/study/study-custom.ts).
// - Read access is enough, as for studying; only the person's own state is
//   read.
// - This command never writes anything: no learning state, no log, no
//   limits. Whether the session's ratings reschedule is in `reschedule`:
//   preview and cram never do (the answer says false whatever was asked) –
//   the client keeps those ratings to itself; forgotten and ahead do by
//   default, each rating then an ordinary study.review.
import { z } from "zod";
import { and, eq, gte, isNull } from "drizzle-orm";
import type { CommandRunner } from "@/modules/platform/command-runner";
import { orm } from "@/modules/platform/orm";
import { reviewLogTable } from "@/modules/platform/db-schema/review-log";
import { studyClock } from "./study-day";
import { CUSTOM_LIMITS, CUSTOM_MODES, reschedules, selectCustom } from "./study-custom";
import { cardKey } from "./study-queue";
import { MAX_QUERY, parseCardQuery } from "./study-search";
import { deckOf, drainStudyCards, requireDeck } from "./study-deck";
import { effective, zoneFor, zoneInput } from "./study-personal";
import { allowSessionRead, contentOf } from "./study-session";
import { listedCards } from "./study-cards";
import type { Identity } from "@/modules/shared/types";

const DAY = 86_400_000;
const customInput = z.object({
  pageId: z.string().uuid(),
  viewId: z.string().max(100).optional(),
  zone: zoneInput,
  mode: z.enum(CUSTOM_MODES),
  days: z.number().int().min(CUSTOM_LIMITS.days.min).max(CUSTOM_LIMITS.days.max).optional(),
  limit: z.number().int().min(CUSTOM_LIMITS.cards.min).max(CUSTOM_LIMITS.cards.max).optional(),
  query: z.string().max(MAX_QUERY).optional(),
  reschedule: z.boolean().optional(),
});

export async function studyCustom(user: Identity, raw: Parameters<CommandRunner>[1]) {
  const input = customInput.parse(raw);
  allowSessionRead(user);
  const deck = await deckOf(user, input.pageId);
  const settings = requireDeck(deck);
  await drainStudyCards(deck.page.id);
  const now = Date.now();
  const clock = await zoneFor(user, input.zone);
  const today = studyClock(now, clock.zone, clock.dayStart);
  const mine = await effective(user, deck.page.id, settings, today.day);
  const mode = input.mode;
  const days = input.days ?? (mode === "forgotten" || mode === "ahead" ? CUSTOM_LIMITS.days.default[mode] : 1);
  // Forgotten: the cards rated Again (not undone) within the last `days` days.
  const forgotten =
    mode === "forgotten"
      ? new Set(
          (
            await orm
              .selectDistinct({ row_id: reviewLogTable.row_id, sub: reviewLogTable.sub })
              .from(reviewLogTable)
              .where(
                and(
                  eq(reviewLogTable.user_id, user.id),
                  eq(reviewLogTable.page_id, deck.page.id),
                  eq(reviewLogTable.rating, 1),
                  isNull(reviewLogTable.undone_at),
                  gte(reviewLogTable.reviewed_at, now - days * DAY),
                ),
              )
          ).map((r) => cardKey(r.row_id, r.sub)),
        )
      : undefined;
  // The content of the cards (text, tags, type) only when the search looks at it.
  const text = mode === "cram" && parseCardQuery(input.query || "").terms.some((t) => t.kind === "text" || t.kind === "tag" || t.kind === "type");
  const listed = await listedCards(user, deck, settings, { viewId: input.viewId, today, clock, text });
  const selected = selectCustom(listed.cards, { mode, days, limit: input.limit ?? CUSTOM_LIMITS.cards.default, query: input.query, forgotten, day: today.day });
  const reschedule = reschedules(mode, input.reschedule);
  const pool = listed.cards.filter((c) => !c.suspended);
  const cards = selected.length ? await contentOf(deck, settings, selected, pool, today.day, mine.groups) : [];
  const states = { new: 0, learning: 0, review: 0 };
  for (const c of cards) states[!c.memory ? "new" : c.memory.state === 2 ? "review" : "learning"]++;
  return {
    pageId: deck.page.id,
    title: deck.page.title,
    userId: user.id,
    zone: clock.zone,
    dayStart: clock.dayStart,
    day: today.day,
    dayEnd: today.end,
    now,
    configured: true as const,
    blocked: listed.blocked,
    settings,
    params: mine.params,
    custom: { mode, days, reschedule, ...(mode === "cram" && { query: input.query?.trim() || "" }) },
    counts: states,
    total: cards.length,
    cards,
  };
}
