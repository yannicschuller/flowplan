// Journals: a page that keeps one sub page per day. When a new day starts,
// its page is created and the open tasks of the last day move over to it –
// or, with the journal option "Offene Aufgaben: kopieren" (#469), are
// copied there, the originals staying on their day marked as carried over
// (closed, modules/document-model/task-status.ts isContinuedTask), so they are neither open
// nor counted twice nor carried again.
// A day that got no entry of its own (only carried tasks) and under which
// "An diesem Tag erledigt" lists nothing goes to the trash, so the journal
// holds only days on which something happened; opening its date again
// brings it back from there.
import { journalDayEvent } from "@/modules/workflows/hooks";
import { dayTitle as localDayTitle, type DayTitleFormat } from "./journal-title";
import { contentLocale } from "@/modules/platform/content-locale";
import * as Y from "yjs";
import type { Node as PMNode } from "@tiptap/pm/model";
import { z } from "zod";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { all, audit, one, nowText } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { auditTable } from "@/modules/platform/db-schema/audit";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { journalDraftsTable } from "./db-schema/journal-drafts";
import { stateHtml } from "@/modules/document-model/document-server";
import { createPage } from "@/modules/workspaces/seed";
import { pageRole } from "@/modules/workspaces/permissions";
import { HttpError } from "@/modules/platform/http-error";
import type { Identity, Page } from "@/modules/shared/types";
import { documentChanged } from "@/modules/document-model/document-live";
import { indexPageTasks } from "@/modules/tasks/doc-tasks";
import { journalSettings, templateNodes, templateTaskTexts } from "./journal-extras";
import { emptyJournalDay } from "./journal-empty-day";
import { draftId as journalDraftId, ensureDraft, rememberDay, rememberTemplate, seededDayState } from "./journal-day-state";
import { shiftDate } from "@/modules/shared/journal-nav";
import { journalDocumentSchema, loadDocument, storeDocument, openTasks, carryTasks, withContinuedTasks, withoutOpenTasks, carryMode, carriedPlace, dayDocument } from "./journal-document";

export const journalDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(
    (value) => {
      // zod runs the refine even after the regex failed: no toISOString on an invalid date.
      const d = new Date(`${value}T00:00:00Z`);
      return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
    },
    "Ungültiges Datum.",
  );
export const dayTitle = (date: string, format: DayTitleFormat = "long", pattern = "") => localDayTitle(date, contentLocale(), format, pattern);
// The title a new day of `journalId` gets ("Titel des Tages", #560, #571).
export async function journalDayTitle(journalId: string, date: string) {
  const { options } = await journalSettings(journalId);
  return dayTitle(date, options.dayTitleFormat, options.dayTitleCustom);
}
// How far back a new day judges the days before it again (#547): those
// dated in the last week – a day emptied since, one brought back from the
// trash by opening its date, one judged without the person's time zone –
// and those made in the last week, whatever their date (a past day from
// the day picker, made before it was written in).
export const TIDY_DAYS = 7;
// Taken back out of the trash by a person: kept on purpose, never tidied
// away by the journal again ("Leere Tage suchen" still lists it).
const restoredByPerson = async (day: Page) =>
  !!(await orm.select({ one: sql`1` }).from(auditTable).where(and(eq(auditTable.action, "page.restore"), eq(auditTable.resource_id, day.id))).limit(1)).length;
// The automatic side of the one rule (modules/journal/journal-empty-day.ts emptyJournalDay):
// the day goes to the trash when the rule says empty and no person brought
// it back from there.
async function tidyDay(user: Identity, day: Page, today: string, zone?: string) {
  if (await restoredByPerson(day)) return false;
  if (!(await emptyJournalDay(user, day, today, zone))) return false;
  await trashDay(user, day);
  return true;
}
// When the page of a new day is made – opening the journal, a workflow, a
// widget, a capture or the app's offline entry: rollJournal in every case –
// the journal judges its other days by the one rule (#547), those of the
// last week (TIDY_DAYS). `made`: the new day; `spare`: days left alone this
// time – the day before for a workflow (it may still append to it), the
// day rollJournal has just judged.
async function sweepEmptyDays(user: Identity, journal: Page, today: string, made: string, spare: (string | undefined)[], zone?: string) {
  // Raw SQL: the rows are read as a Page (modules/shared/types), a shape the table's schema does not give.
  const days = await all<Page>(
    `SELECT p.* FROM pages p LEFT JOIN journal_day_meta m ON m.page_id=p.id
     WHERE p.parent_id=? AND p.journal_date IS NOT NULL AND p.journal_date<? AND p.deleted_at IS NULL AND p.id<>?
       AND (p.journal_date>=? OR m.created_at>=?)
     ORDER BY p.journal_date`,
    journal.id,
    today,
    made,
    shiftDate(today, -TIDY_DAYS),
    Date.now() - TIDY_DAYS * 86400e3,
  );
  let trashed = 0;
  for (const day of days) if (!spare.includes(day.id) && (await tidyDay(user, day, today, zone))) trashed++;
  return trashed;
}
// The daily run (modules/journal/journal-tidy.ts, #547): the same sweep without a new
// day being made – for journals nobody opens. `today`: the first day left
// alone, with every day after it; the caller makes sure it is not later
// than the day before today in the journal's time zone (see there).
export async function tidyJournalDays(user: Identity, journal: Page, today: string) {
  if (journal.kind !== "journal") throw new HttpError(400, "Diese Seite ist kein Journal.");
  journalDate.parse(today);
  return await sweepEmptyDays(user, journal, today, "", []);
}
// The audit entry that marks a day the journal moved to the trash by itself
// (detail: its deleted_at). Only such a day comes back when its date is
// opened again; one a person deleted stays in the trash.
const AUTO_TRASH = "journal.dayTrashed";
async function trashDay(user: Identity, day: Page) {
  const at = nowText();
  await orm.update(pagesTable).set({ deleted_at: at, public_token: null }).where(eq(pagesTable.id, day.id));
  await audit(user.id, AUTO_TRASH, day.id, at);
}
// A day of the date in the trash that the journal put there itself: back
// out of the trash (its open tasks had moved on before – or, copied, were
// marked as carried over (#469) – so nothing doubles).
async function restoreAutoTrashed(day: Page | undefined) {
  if (!day?.deleted_at) return false;
  const trashedHere = await orm
    .select({ one: sql`1` })
    .from(auditTable)
    .where(and(eq(auditTable.action, AUTO_TRASH), eq(auditTable.resource_id, day.id), eq(auditTable.detail, day.deleted_at)))
    .limit(1);
  if (!trashedHere.length) return false;
  await orm.update(pagesTable).set({ deleted_at: null }).where(eq(pagesTable.id, day.id));
  day.deleted_at = null;
  return true;
}

// What a new day starts with: the open tasks of the last day before it
// (without the template's own tasks, which come back by themselves) and
// the template. Reads only; rollJournal moves (or copies) the tasks.
export async function dayStart(journal: Page, today: string) {
  // Raw SQL: the row is read as a Page (modules/shared/types), a shape the table's schema does not give.
  const previous = await one<Page>(
    "SELECT * FROM pages WHERE parent_id=? AND journal_date<? AND deleted_at IS NULL ORDER BY journal_date DESC LIMIT 1",
    journal.id,
    today,
  );
  const daily = await templateTaskTexts(journal.id);
  let carried: PMNode[] = [];
  let before: { ydoc: Y.Doc; doc: PMNode } | null = null;
  if (previous) {
    before = await loadDocument(previous.id);
    carried = carryTasks(
      openTasks(before.doc).filter((task) => !daily.has(task.textContent.trim())),
      previous.journal_date!,
    );
  }
  const { options } = await journalSettings(journal.id);
  const doc = dayDocument(carried, await templateNodes(journal.id, journalDocumentSchema()), carriedPlace(options));
  return { previous, before, carried, daily, doc, mode: carryMode(options) };
}

// Makes sure the journal has a page for `today`. Runs inside the command
// transaction; returns the id of today's page and whether anything changed.
// A journal set to "beim ersten Schreiben" (modules/journal/journal-days.ts) only gets
// the page with `write` (the first keystroke, task, tracker value or file);
// until then the answer names the draft that stands in for it.
export async function rollJournal(
  user: Identity,
  journal: Page,
  today: string,
  now = new Date().toISOString().slice(0, 10),
  // Today's page is in the trash and a fresh one is wanted.
  recreate = false,
  // `keep`: the day before stays even when nobody wrote in it (the
  // workflow step "An Journaltag anhängen", ensureJournalDay); the older
  // days are judged all the same (sweepEmptyDays). `zone`: the person's
  // time zone, for "An diesem Tag erledigt" (modules/journal/journal-days.ts
  // emptyJournalDay).
  options: { write?: boolean; keep?: boolean; zone?: string } = {},
): Promise<{
  // Today's page – or, while it is a draft, the draft's id (it opens like
  // a page, GET /api/pages/<id>).
  dayId: string;
  changed: boolean;
  trashed?: boolean;
  draft?: boolean;
  generation?: string;
}> {
  if (journal.kind !== "journal")
    throw new HttpError(400, "Diese Seite ist kein Journal.");
  // A client clock far off the server's would create the wrong days.
  if (today < shiftDate(now, -1) || today > shiftDate(now, 1))
    throw new HttpError(400, "Das Datum passt nicht zur Serverzeit.");
  // Raw SQL: read as a Page.
  const existing = await one<Page>(
    // Also a day moved to the trash: that was a decision, not a gap.
    "SELECT * FROM pages WHERE parent_id=? AND journal_date=?",
    journal.id,
    today,
  );
  const generationOf = async (pageId: string) =>
    String((await orm.select({ generation: documentsTable.generation }).from(documentsTable).where(eq(documentsTable.page_id, pageId)).limit(1))[0]?.generation || "1");
  // Tidied away by the journal itself (another device a day ahead): back.
  if (await restoreAutoTrashed(existing))
    return {
      dayId: existing!.id,
      changed: true,
      ...(!!options.write && { generation: await generationOf(existing!.id) }),
    };
  if (existing && existing.deleted_at && recreate) {
    // The deleted page stays in the trash as an ordinary page.
    await orm.update(pagesTable).set({ journal_date: null }).where(eq(pagesTable.id, existing.id));
  } else if (existing) {
    // Today was made another way first – by a workflow, which leaves the
    // day before alone –: the day before is judged now (#547).
    if (!options.keep && !existing.deleted_at) {
      // Raw SQL: read as a Page.
      const previous = await one<Page>(
        "SELECT * FROM pages WHERE parent_id=? AND journal_date<? AND deleted_at IS NULL ORDER BY journal_date DESC LIMIT 1",
        journal.id,
        today,
      );
      if (previous) await tidyDay(user, previous, today, options.zone);
    }
    return {
      dayId: existing.id,
      changed: false,
      trashed: !!existing.deleted_at,
      ...(!!options.write && { generation: await generationOf(existing.id) }),
    };
  }
  // Created on the first write: nothing is stored yet, carried tasks stay
  // where they are; the draft id is the same for every device.
  if (!options.write && (await journalSettings(journal.id)).options.create === "write")
    return { dayId: await ensureDraft(journal.id, today), changed: false, draft: true };
  const { previous, before, carried, daily, doc, mode } = await dayStart(journal, today);
  if (previous && before) {
    const { ydoc, doc: previousDoc } = before;
    if (carried.length) {
      const isDaily = (task: PMNode) => daily.has(task.textContent.trim());
      await storeDocument(
        previous.id,
        ydoc,
        // Copied (#469): the originals stay, marked as carried over to today.
        mode === "copy" ? withContinuedTasks(previousDoc, today, isDaily) : withoutOpenTasks(previousDoc, isDaily),
      );
      // The moved tasks now live in the new day ("Meine Aufgaben"); copied
      // ones are only there (continued originals are not indexed).
      await indexPageTasks(previous.id, false);
    }
    ydoc.destroy();
    // An empty day goes to the trash (restorable like any page, never
    // deleted for good here) – judged as it is now, after its open tasks
    // moved on (or were copied, marked as carried over), by the rule of
    // "Leere Tage suchen" (#547): a day that only held carried tasks is
    // empty in both modes, one whose own task moved on (not copied) too.
    if (!options.keep) await tidyDay(user, previous, today, options.zone);
  }
  const { dayId, generation } = await storeNewDay(user, journal, today, doc);
  // After the new day is stored: the tasks it took over are there. A
  // workflow leaves the day before alone (it may still append to it).
  await sweepEmptyDays(user, journal, today, dayId, [previous?.id], options.zone);
  return { dayId, changed: true, ...(!!options.write && { generation }) };
}
// Stores a new day page with `doc` and announces it (page tree, My tasks,
// workflows with a journal-day trigger).
async function storeNewDay(user: Identity, journal: Page, today: string, doc: PMNode) {
  // A day that was a draft keeps its id and gets exactly the state the
  // draft showed (modules/journal/journal-days.ts), so what was typed there merges.
  const draft = await journalDraftId(journal.id, today);
  const dayId = await createPage(
    journal.workspace_id,
    journal.space_id,
    user.id,
    await journalDayTitle(journal.id, today),
    "document",
    journal.id,
    undefined,
    ...(draft && !(await orm.select({ one: sql`1` }).from(pagesTable).where(eq(pagesTable.id, draft)).limit(1)).length ? [draft] : []),
  );
  const seeded = seededDayState(dayId, doc);
  // Newest day first in the page tree.
  await orm
    .update(pagesTable)
    .set({ journal_date: today, icon: "day", position: -Number(today.replaceAll("-", "")) })
    .where(eq(pagesTable.id, dayId));
  await orm
    .update(documentsTable)
    .set({ state: Y.encodeStateAsUpdate(seeded.ydoc), html: stateHtml(seeded.ydoc), generation: seeded.generation })
    .where(eq(documentsTable.page_id, dayId));
  if (draft) await orm.delete(journalDraftsTable).where(and(eq(journalDraftsTable.journal_id, journal.id), eq(journalDraftsTable.date, today)));
  await rememberDay(dayId, journal.id, await rememberTemplate(journal.id), seeded.hash);
  documentChanged(dayId);
  seeded.ydoc.destroy();
  await indexPageTasks(dayId, false);
  // Workflows with a journal-day trigger (modules/workflows/hooks.ts).
  await journalDayEvent(dayId, journal, today, user.id);
  return { dayId, generation: seeded.generation };
}
// The day of a journal for a date, made when it is missing (#250, the
// workflow step "An Journaltag anhängen"). The newest day is made as
// opening the journal makes it (rollJournal: the open tasks of the day
// before, placed by the journal's setting, and the template; "create on
// first write" counts as written). A day before an existing later one gets
// the template only: open tasks have moved past it already. A day in the
// trash stays there – unless the journal put it there itself (an empty day,
// rollJournal): that one comes back. Days after `today` are not made. The
// day before `today` keeps its page even when it only held carried tasks
// (they move on – or are copied – as usual): a workflow running just after
// midnight must not make yesterday disappear. When it makes the newest
// day, older empty days go to the trash as with any new day
// (sweepEmptyDays, #547).
export async function ensureJournalDay(user: Identity, journal: Page, date: string, today: string): Promise<{ dayId: string; created: boolean }> {
  if (journal.kind !== "journal") throw new HttpError(400, "Diese Seite ist kein Journal.");
  journalDate.parse(date);
  // Raw SQL: read as a Page.
  const existing = await one<Page>("SELECT * FROM pages WHERE parent_id=? AND journal_date=?", journal.id, date);
  if (await restoreAutoTrashed(existing)) return { dayId: existing!.id, created: true };
  if (existing?.deleted_at) throw new HttpError(409, "Dieser Tag liegt im Papierkorb.");
  if (existing) return { dayId: existing.id, created: false };
  if (date > today) throw new HttpError(400, "Ein künftiger Tag lässt sich noch nicht erstellen.");
  const later = await orm
    .select({ one: sql`1` })
    .from(pagesTable)
    .where(and(eq(pagesTable.parent_id, journal.id), gt(pagesTable.journal_date, date), isNull(pagesTable.deleted_at)))
    .limit(1);
  if (!later.length) {
    const rolled = await rollJournal(user, journal, date, date, false, { write: true, keep: true });
    return { dayId: rolled.dayId, created: rolled.changed };
  }
  const { dayId } = await storeNewDay(user, journal, date, dayDocument([], await templateNodes(journal.id, journalDocumentSchema())));
  return { dayId, created: true };
}
// A day chosen in the day picker (#288, journal.roll with `day`): the page
// of that date when there is one, else a new one with the journal's
// template only – no open tasks are carried over, they belong to the newest
// day. Today goes the usual way (rollJournal); days after `today` (the
// client's local day, checked against the server clock) are refused, and a
// day in the trash stays there – one the journal put there itself (an empty
// day, rollJournal) comes back.
export async function openJournalDay(
  user: Identity,
  journal: Page,
  date: string,
  today: string,
  now = new Date().toISOString().slice(0, 10),
  zone?: string,
): Promise<{ dayId: string; changed: boolean; trashed?: boolean; draft?: boolean }> {
  if (journal.kind !== "journal") throw new HttpError(400, "Diese Seite ist kein Journal.");
  journalDate.parse(date);
  if (today < shiftDate(now, -1) || today > shiftDate(now, 1))
    throw new HttpError(400, "Das Datum passt nicht zur Serverzeit.");
  if (date > today) throw new HttpError(400, "Ein künftiger Tag lässt sich noch nicht erstellen.");
  if (date === today) return await rollJournal(user, journal, today, now, false, { zone });
  // Raw SQL: read as a Page.
  const existing = await one<Page>("SELECT * FROM pages WHERE parent_id=? AND journal_date=?", journal.id, date);
  if (await restoreAutoTrashed(existing)) return { dayId: existing!.id, changed: true };
  if (existing?.deleted_at) throw new HttpError(409, "Dieser Tag liegt im Papierkorb.");
  if (existing) return { dayId: existing.id, changed: false };
  // Not judged now: it is about to be written in. The next new day judges
  // it with the others made in the last week (sweepEmptyDays).
  const { dayId } = await storeNewDay(user, journal, date, dayDocument([], await templateNodes(journal.id, journalDocumentSchema())));
  return { dayId, changed: true };
}
// All journals of a workspace the user may edit.
export async function rollJournals(user: Identity, workspaceId: string, today: string, zone?: string) {
  let changed = false;
  // Raw SQL: the rows are read as a Page (modules/shared/types), a shape the table's schema does not give.
  for (const journal of await all<Page>(
    "SELECT * FROM pages WHERE workspace_id=? AND kind='journal' AND deleted_at IS NULL",
    workspaceId,
  )) {
    const role = await pageRole(user, journal);
    if (role !== "editor" && role !== "owner") continue;
    // Journals that create a day on the first write wait for it.
    if ((await rollJournal(user, journal, today, undefined, false, { zone })).changed) changed = true;
  }
  return changed;
}
