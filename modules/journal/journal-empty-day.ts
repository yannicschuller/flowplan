import { and, eq, ne, sql, type SQL } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { orm } from "@/modules/platform/orm";
import { commentsTable } from "@/modules/platform/db-schema/comments";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { favoritesTable } from "@/modules/platform/db-schema/favorites";
import { filesTable } from "@/modules/platform/db-schema/files";
import { inlineThreadsTable } from "@/modules/platform/db-schema/inline-threads";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { publicationPagesTable } from "@/modules/platform/db-schema/publication-pages";
import { publicationsTable } from "@/modules/platform/db-schema/publications";
import { rowDocumentsTable } from "@/modules/platform/db-schema/row-documents";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { shareLinkPagesTable } from "@/modules/platform/db-schema/share-link-pages";
import { shareLinksTable } from "@/modules/platform/db-schema/share-links";
import { validZone } from "@/modules/shared/date-values";
import { hasOwnEntry, hasEntryData, journalSettings, onlyTemplate, readableText, templateNodesOf, templateTaskTexts } from "./journal-extras";
import { dayDoc, openTasks } from "./journal-document";
import { automaticDayTitle } from "./journal-title";
import type { Identity, Page } from "@/modules/shared/types";
import { flatMapAsync, someAsync } from "@/modules/shared/each-async";
import { dayTemplateHtml } from "./journal-day-state";

const like = (value: string) => `%${value.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
type JournalSettings = Awaited<ReturnType<typeof journalSettings>>;
// Whether "An diesem Tag erledigt" lists something below the day (tasks
// ticked off and records done that day in other pages, modules/journal/journal-
// completed.ts) – the list as `user` sees it: by their choice "Nur meine" /
// "Alle" for the journal, "Nur meine" until they chose. Nothing when the
// journal switched the list off. The day in the person's time zone;
// without one, in any time zone (from 14 hours before UTC midnight to 12
// hours after the next), so it rather stays.
async function completedThatDay(user: Identity, day: Page, settings: JournalSettings, zone?: string) {
  if (!settings.options.completed) return false;
  const { completedOn, completedMineChoice } = await import("./journal-completed");
  const mine = (await completedMineChoice(user, day.parent_id!)) ?? true;
  const midnight = Date.parse(`${day.journal_date}T00:00:00Z`);
  const known = !!zone && validZone(zone);
  const list = await completedOn(user, day.workspace_id, day.journal_date!, known ? zone! : "UTC", {
    dayId: day.id,
    mine,
    limit: 1,
    ...(!known && { window: { start: midnight - 14 * 3600e3, end: midnight + 36 * 3600e3 } }),
  });
  return list.items.length > 0;
}
// The one rule for an empty day (#547), for the automatic tidying
// (modules/journal/journal.ts sweepEmptyDays, when a later day begins, and once a day,
// modules/journal/journal-tidy.ts) and "Leere Tage suchen" alike, so that a day the search lists is also one the journal
// tidies away by itself. A day before `today`, as it is now: nothing beyond
// the template (the one it was created from or today's) and carried tasks,
// no open task that is not the template's own (it would get lost), no
// tracker value or place, title and icon as created (spaces and capitals
// aside), no cover, lock or publication, no files, comments, sub pages,
// favourites, sharing or links from other pages, and nothing under "An
// diesem Tag erledigt" as `user` sees it in `zone` – that list keeps a day
// only with the journal's "Tage mit erledigten Aufgaben behalten" on
// (option `keepCompleted`, off by default). A task written on the
// day that moved on to a later one leaves nothing behind there (copied on,
// its original stays, and so does the day). `settings`: the journal's,
// read once for all its days.
export async function emptyJournalDay(user: Identity, day: Page, today: string, zone?: string, settings?: JournalSettings) {
  if (!day.journal_date || !day.parent_id || day.journal_date >= today || day.deleted_at) return false;
  if (day.locked || day.public_token || day.cover || day.icon !== "day") return false;
  settings ??= await journalSettings(day.parent_id);
  if (!automaticDayTitle(day.title, day.journal_date, settings.options.dayTitleCustom)) return false;
  if (await hasEntryData(day.id)) return false;
  const used = async (table: PgTable, where: SQL | undefined) => !!(await orm.select({ one: sql`1` }).from(table).where(where).limit(1)).length;
  if (
    await used(pagesTable, eq(pagesTable.parent_id, day.id)) ||
    await used(commentsTable, eq(commentsTable.page_id, day.id)) ||
    await used(inlineThreadsTable, eq(inlineThreadsTable.page_id, day.id)) ||
    await used(filesTable, eq(filesTable.page_id, day.id)) ||
    await used(favoritesTable, eq(favoritesTable.page_id, day.id)) ||
    await used(shareLinksTable, eq(shareLinksTable.root_id, day.id)) ||
    await used(shareLinkPagesTable, eq(shareLinkPagesTable.page_id, day.id)) ||
    await used(publicationsTable, eq(publicationsTable.page_id, day.id)) ||
    await used(publicationPagesTable, eq(publicationPagesTable.page_id, day.id))
  )
    return false;
  // Linked from anywhere in the workspace (whatever the person may read).
  // LIKE with ESCAPE: SQLite has no escape character of its own.
  const needle = like(`#page=${day.id}`);
  const linked = await orm
    .select({ one: sql`1` })
    .from(documentsTable)
    .innerJoin(pagesTable, eq(pagesTable.id, documentsTable.page_id))
    .where(and(eq(pagesTable.workspace_id, day.workspace_id), ne(pagesTable.id, day.id), sql`${documentsTable.html} like ${needle} escape '\\'`))
    .limit(1);
  if (linked.length) return false;
  const inRecord = await orm
    .select({ one: sql`1` })
    .from(rowsTable)
    .innerJoin(pagesTable, eq(pagesTable.id, rowsTable.page_id))
    .leftJoin(rowDocumentsTable, eq(rowDocumentsTable.row_id, rowsTable.id))
    .where(
      and(
        eq(pagesTable.workspace_id, day.workspace_id),
        sql`(coalesce(${rowDocumentsTable.html}, '') like ${needle} escape '\\' or coalesce(${rowsTable.content}, '') like ${needle} escape '\\' or ${rowsTable.cells} like ${like(day.id)} escape '\\')`,
      ),
    )
    .limit(1);
  if (inRecord.length) return false;
  const doc = await dayDoc(day.id);
  const created = await dayTemplateHtml(day.id);
  const templates = [templateNodesOf(settings.template), ...(created ? [templateNodesOf(created)] : [])];
  // Open tasks that are not the template's own would get lost.
  const daily = new Set((await flatMapAsync(templates, async (nodes) => [...await templateTaskTexts(day.parent_id!, nodes)])).map(readableText));
  if (openTasks(doc).some((task) => !daily.has(readableText(task.textContent)))) return false;
  const own = hasOwnEntry(doc, day.journal_date) && !(await someAsync(templates, async (nodes) => await onlyTemplate(day.parent_id!, doc, day.journal_date!, nodes)));
  return !own && !(settings.options.keepCompleted && await completedThatDay(user, day, settings, zone));
}
