// Journal days beyond "one page per day" (#49): a day that is only created
// when somebody writes in it, which template a day was created from, the
// "@heute" / "@2026-10-27" links and removing empty days by hand.
//
// "Seite des Tages erstellen: beim ersten Schreiben" (journal option
// `create: "write"`): opening today shows a draft – the template and the
// tasks the last day would hand over – that is not stored. The draft has an
// id of its own (one per journal and date, the same on every device), and
// its document state is built deterministically from what it shows (Yjs
// client id and generation derived from the content, seededDayState). The
// first keystroke, ticked task, tracker value or file sends "journal.roll"
// with `write: true`: the server creates the day under the draft's id with
// exactly that state (modules/journal/journal.ts rollJournal), so what was typed in the
// draft merges like any other edit. A second device starting at the same
// moment gets the same page; if what the day starts with changed meanwhile
// (another generation), it opens the stored day instead of merging.
import * as Y from "yjs";
import { z } from "zod";
import { and, eq, isNull } from "drizzle-orm";
import { all, audit, one, nowText } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { journalDraftsTable } from "./db-schema/journal-drafts";
import { HttpError } from "@/modules/platform/http-error";
import { pageRole } from "@/modules/workspaces/permissions";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import { validZone } from "@/modules/shared/date-values";
import { journalSettings, type EntryData, type Tracker, type JournalOptions } from "./journal-extras";
import { journalLocked, lockedPageIds } from "@/modules/page-locks/page-locks";
import { dayStart, journalDate, journalDayTitle, rollJournal } from "./journal";
import type { Identity, Page, PageCounts, Role } from "@/modules/shared/types";
import { filterAsync } from "@/modules/shared/each-async";
import { shiftDate } from "@/modules/shared/journal-nav";
import { seededDayState } from "./journal-day-state";
import { emptyJournalDay } from "./journal-empty-day";

// ---- The draft as a page (GET /api/pages/<draft id>) ----

type DraftPageData = {
  page: Page;
  role: Role;
  comments: never[];
  snapshots: never[];
  present: never[];
  backlinks: never[];
  images: never[];
  shareLinks: never[];
  html: string;
  generation: string;
} & (
  | { locked: { journalId: string }; state: null }
  | {
      draft: { journalId: string; date: string };
      state: string;
      journalDay: { journalId: string; date: string; trackers: Tracker[]; options: JournalOptions; entry: EntryData };
    }
);
export type DraftResult = { existing: string } | { data: DraftPageData };
export async function journalDraftPage(user: Identity, pageId: string, now = new Date().toISOString().slice(0, 10)): Promise<DraftResult | null> {
  const [row] = await orm
    .select({ id: journalDraftsTable.id, journal_id: journalDraftsTable.journal_id, date: journalDraftsTable.date })
    .from(journalDraftsTable)
    .where(eq(journalDraftsTable.id, pageId))
    .limit(1);
  if (!row) return null;
  // Raw SQL: the row is read as a Page (modules/shared/types), a shape the table's schema does not give.
  const journal = await one<Page>("SELECT * FROM pages WHERE id=? AND kind='journal' AND deleted_at IS NULL", row.journal_id);
  const role = journal ? (await pageRole(user, journal)) : null;
  if (!journal || !role) throw new HttpError(404, "Seite nicht gefunden.");
  const [day] = await orm
    .select({ id: pagesTable.id })
    .from(pagesTable)
    .where(and(eq(pagesTable.parent_id, journal.id), eq(pagesTable.journal_date, row.date), isNull(pagesTable.deleted_at)))
    .limit(1);
  if (day) return { existing: day.id };
  // A draft only stands in for today (as the client's clock may see it).
  if (row.date < shiftDate(now, -1) || row.date > shiftDate(now, 1))
    throw new HttpError(404, "Für diesen Tag gibt es keinen Eintrag.");
  const page: Page = {
    id: row.id,
    workspace_id: journal.workspace_id,
    space_id: journal.space_id,
    parent_id: journal.id,
    title: await journalDayTitle(journal.id, row.date),
    icon: "day",
    cover: "",
    kind: "document",
    position: -Number(row.date.replaceAll("-", "")),
    deleted_at: null,
    created_by: user.id,
    updated_at: new Date().toISOString(),
    locked: 0,
    public_token: null,
    full_width: journal.full_width || 0,
    font: journal.font || "sans",
    journal_date: row.date,
    synced: 0,
  };
  const empty = { comments: [], snapshots: [], present: [], backlinks: [], images: [], shareLinks: [] };
  if (await journalLocked(user, journal))
    return { data: { page, role, locked: { journalId: journal.id }, ...empty, html: "", state: null, generation: "1" } };
  if (await isEncryptedPage(journal)) throw new HttpError(409, "Für verschlüsselte Seiten nicht verfügbar.");
  const { before, doc } = await dayStart(journal, row.date);
  before?.ydoc.destroy();
  const seeded = seededDayState(row.id, doc);
  const state = Buffer.from(Y.encodeStateAsUpdate(seeded.ydoc)).toString("base64");
  seeded.ydoc.destroy();
  const settings = await journalSettings(journal.id);
  return {
    data: {
      page,
      role,
      ...empty,
      draft: { journalId: journal.id, date: row.date },
      journalDay: {
        journalId: journal.id,
        date: row.date,
        trackers: settings.trackers,
        options: settings.options,
        entry: { values: {}, place: "", lat: null, lon: null },
      },
      state,
      // The editor renders the state; the HTML only fills a first paint.
      html: "",
      generation: seeded.generation,
    },
  };
}
// ---- "@heute", "@gestern", "@2026-10-27" ----

// The journal such a link goes to: the readable, unlocked journal in the
// space of the page being written in, else the one written in last.
export async function linkJournal(user: Identity, workspaceId: string, fromPageId?: string | null) {
  // Raw SQL: the rows are read as a Page (modules/shared/types), a shape the table's schema does not give.
  const from = fromPageId ? (await one<Page>("SELECT * FROM pages WHERE id=?", fromPageId)) : undefined;
  const journals = await filterAsync(await all<Page & { last: string | null }>(
    `SELECT p.*,(SELECT MAX(journal_date) FROM pages d WHERE d.parent_id=p.id AND d.deleted_at IS NULL) last
     FROM pages p WHERE p.workspace_id=? AND p.kind='journal' AND p.deleted_at IS NULL`,
    workspaceId,
  ), async (j) => await pageRole(user, j) && !(await journalLocked(user, j)) && !(await isEncryptedPage(j)));
  if (from?.kind === "journal" && journals.some((j) => j.id === from.id)) return journals.find((j) => j.id === from.id)!;
  if (from?.journal_date && from.parent_id && journals.some((j) => j.id === from.parent_id))
    return journals.find((j) => j.id === from.parent_id)!;
  const recent = (list: typeof journals) =>
    [...list].sort((a, b) => (b.last || "").localeCompare(a.last || "") || b.updated_at.localeCompare(a.updated_at))[0];
  return (from && recent(journals.filter((j) => j.space_id === from.space_id))) || recent(journals) || null;
}
// What "@heute" and friends insert: the day's page, today's draft (a
// journal set to "beim ersten Schreiben") or nothing for a day without an
// entry. Today follows what opening the journal does: it may create the day.
export async function journalDayLink(
  user: Identity,
  workspaceId: string,
  input: { date: string; today: string; fromPageId?: string | null },
  now = new Date().toISOString().slice(0, 10),
) {
  const date = journalDate.parse(input.date);
  const today = journalDate.parse(input.today);
  const journal = await linkJournal(user, workspaceId, input.fromPageId);
  if (!journal) throw new HttpError(404, "Kein Journal gefunden.");
  // Raw SQL: read as a Page.
  const day = await one<Page>(
    "SELECT * FROM pages WHERE parent_id=? AND journal_date=? AND deleted_at IS NULL",
    journal.id,
    date,
  );
  const answer = (dayId: string, title: string, draft = false) => ({
    journalId: journal.id,
    journalTitle: journal.title,
    dayId,
    date,
    title,
    draft,
  });
  if (day && await pageRole(user, day)) return answer(day.id, day.title);
  const role = await pageRole(user, journal);
  if (date !== today || (role !== "editor" && role !== "owner"))
    throw new HttpError(404, "Für diesen Tag gibt es keinen Eintrag.");
  const rolled = await rollJournal(user, journal, today, now);
  if (rolled.draft) return answer(rolled.dayId, await journalDayTitle(journal.id, date), true);
  if (rolled.trashed) throw new HttpError(404, "Für diesen Tag gibt es keinen Eintrag.");
  const [rolledDay] = await orm.select({ title: pagesTable.title }).from(pagesTable).where(eq(pagesTable.id, rolled.dayId)).limit(1);
  return answer(rolled.dayId, String(rolledDay?.title || (await journalDayTitle(journal.id, date))));
}

// A time zone a client sent, when it is one (else undefined: any zone).
const zoneInput = z.string().max(100);
export function journalZone(value: Parameters<typeof zoneInput.safeParse>[0]) {
  const zone = zoneInput.safeParse(value);
  return zone.success && validZone(zone.data) ? zone.data : undefined;
}
// "Leere Tage suchen": the journal's empty days (emptyJournalDay), with "An
// diesem Tag erledigt" as `user` sees it in `zone`.
export async function emptyJournalDays(user: Identity, journal: Page, today: string, zone?: string) {
  if (journal.kind !== "journal") throw new HttpError(400, "Diese Seite ist kein Journal.");
  journalDate.parse(today);
  const settings = await journalSettings(journal.id);
  // Raw SQL: the rows are read as a Page (modules/shared/types), a shape the table's schema does not give.
  return (await filterAsync(await all<Page>(
    "SELECT * FROM pages WHERE parent_id=? AND journal_date IS NOT NULL AND deleted_at IS NULL ORDER BY journal_date DESC",
    journal.id,
  ), async (day) => await emptyJournalDay(user, day, today, zone, settings)))
    .map((day) => ({ id: day.id, date: day.journal_date!, title: day.title }));
}
// Moves the chosen days to the trash – only those still empty – from the
// preview a person confirmed.
export async function removeEmptyJournalDays(user: Identity, journal: Page, ids: string[], today: string, zone?: string) {
  const wanted = new Set(ids);
  const removed = (await emptyJournalDays(user, journal, today, zone)).filter((day) => wanted.has(day.id));
  for (const day of removed) {
    await orm.update(pagesTable).set({ deleted_at: nowText(), public_token: null }).where(eq(pagesTable.id, day.id));
  }
  if (removed.length) await audit(user.id, "journal.removeEmpty", journal.id, String(removed.length));
  return { removed: removed.length, ids: removed.map((day) => day.id) };
}

// ---- Counting ----

// Pages and journal days apart, of the pages a person sees (bootstrap);
// days behind a PIN that was not entered stay out of the count.
export async function pageCounts(user: Identity, workspaceId: string, pages: Page[]): Promise<PageCounts> {
  const locked = await lockedPageIds(user, workspaceId);
  const counts: PageCounts = { pages: 0, days: 0, spaces: {} };
  for (const page of pages) {
    if (page.deleted_at || page.synced) continue;
    const day = !!page.journal_date;
    if (day && locked.has(page.id)) continue;
    const space = (counts.spaces[page.space_id] ||= { pages: 0, days: 0 });
    if (day) {
      counts.days++;
      space.days++;
    } else {
      counts.pages++;
      space.pages++;
    }
  }
  return counts;
}
