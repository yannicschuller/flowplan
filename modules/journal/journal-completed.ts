// "An diesem Tag erledigt" (#169): the database records that became done on
// a journal day – and the document tasks ticked off that day (#208, from any
// page, the own task page of My tasks included; completedTasks below) – computed from the status log the sprint charts use
// (row_status_log, written by modules/workflows/status-log.ts recordStatusChange) –
// nothing is copied into the day. A record counts on the day of its latest
// change to done, and only while it is still done by its database's done
// rule: ticking it off again takes it out of the list. Only records the
// reader may see: readable databases outside locked journals and encrypted
// spaces, no private records of others, no hidden title or status field.
//
// "Nur meine" (the default) narrows the list to the reader's records: those
// they made done themselves (row_status_log.user_id, schema 96; an
// automation counts for the person who set it up) and those a person
// property assigns to them, whoever ticked them off. Entries from before
// schema 96 have no user and count as the reader's only by the assignment.
// The choice is the reader's per journal (page_view_prefs.completed_mine).
//
// Flashcards studied that day (docs/specs/flashcards.md §11.2) are a third
// kind, "study": one line per deck with the reader's own count ("32 Karten
// gelernt in Spanisch A1") from their review_log – the calendar day in the
// reader's zone, not the study day starting at 04:00 (decided: the journal
// is a calendar). Always the reader's own, under "Alle" as well: nobody
// sees another person's learning (modules/study/study-stats.ts studiedOn).
//
// The list itself (completedOn, completedMineChoice and their types) lives
// in ./journal-completed-list.ts, cut out so the AI's completed list need
// not load this file's day and settings machinery; it is re-exported here.
import { z } from "zod";
import { sql } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { pageViewPrefsTable } from "@/modules/platform/db-schema/page-view-prefs";
import { HttpError } from "@/modules/platform/http-error";
import { requirePage } from "@/modules/workspaces/permissions";
import { journalSettings } from "./journal-options";
import { requireUnlocked } from "@/modules/page-locks/page-locks";
import { dayOrDraft } from "@/modules/journal/journal-day-state";
import { completedMineChoice, completedOn, type CompletedList } from "./journal-completed-list";
import type { Identity } from "@/modules/shared/types";

export {
  COMPLETED_LIMIT,
  completedMineChoice,
  completedOn,
  dayBounds,
  type CompletedList,
  type CompletedRecord,
} from "./journal-completed-list";

const choiceInput = z.object({ pageId: z.uuid(), mine: z.boolean() });

// The command `journal.completedMine`: { pageId (the journal), mine }. Like
// the property bar (modules/document-model/page-view-prefs.ts) a way of looking: anyone who may
// open the journal may choose, for themselves, on all their devices.
export async function setCompletedMine(user: Identity, body: Partial<z.input<typeof choiceInput>>) {
  const b = choiceInput.parse(body);
  const journal = await requirePage(user, b.pageId);
  if (journal.kind !== "journal") throw new HttpError(400, "Kein Journal.");
  await orm
    .insert(pageViewPrefsTable)
    .values({ user_id: user.id, page_id: journal.id, completed_mine: b.mine ? 1 : 0, updated_at: Date.now() })
    .onConflictDoUpdate({
      target: [pageViewPrefsTable.user_id, pageViewPrefsTable.page_id],
      set: { completed_mine: sql`excluded.completed_mine`, updated_at: sql`excluded.updated_at` },
    });
  return { mine: b.mine };
}

// GET /api/journals/<day>/completed: a stored day or today's draft
// (modules/journal/journal-days.ts), empty when the journal switched the list off.
// `mine` undefined: the reader's choice for the journal, "Nur meine" when
// they never chose.
export async function journalDayCompleted(user: Identity, pageId: string, zone: string, mine?: boolean): Promise<CompletedList> {
  const draft = await dayOrDraft(user, pageId);
  let journalId: string, workspaceId: string, date: string, dayId: string | undefined;
  if (draft) {
    await requireUnlocked(user, draft.journal);
    [journalId, workspaceId, date] = [draft.journal.id, draft.journal.workspace_id, draft.date];
  } else {
    const day = await requirePage(user, pageId);
    if (!day.journal_date || !day.parent_id) throw new HttpError(400, "Kein Journaltag.");
    await requireUnlocked(user, day);
    [journalId, workspaceId, date, dayId] = [day.parent_id, day.workspace_id, day.journal_date, day.id];
  }
  const only = mine ?? (await completedMineChoice(user, journalId)) ?? true;
  if (!(await journalSettings(journalId)).options.completed) return { items: [], more: 0, mine: only, all: 0 };
  return await completedOn(user, workspaceId, date, zone, { dayId, mine: only });
}
