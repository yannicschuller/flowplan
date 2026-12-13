// What the AI's journal summary and the journal's review read of a journal's
// days: a day's tracker entry, the plain text, word count and photos of a day,
// the review of a week or month (journalReview) and the tasks still open on
// the latest day (stillOpenTasks). Cut verbatim out of
// modules/journal/journal-extras.ts and modules/journal/journal-summary.ts,
// which re-export or import it, so modules/ai reads them without the journal's
// PIN, template and calendar machinery.
import { z } from "zod";
import * as Y from "yjs";
import { Node as PMNode } from "@tiptap/pm/model";
import { yDocToProsemirrorJSON } from "y-prosemirror";
import { eq } from "drizzle-orm";
import { all, one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { journalEntriesTable } from "@/modules/platform/db-schema/journal-entries";
import { documentSchema } from "@/modules/document-model/document-schema";
import { taskStatusOf } from "@/modules/document-model/task-status";
import { htmlState } from "@/modules/document-model/document-server";
import { HttpError } from "@/modules/platform/http-error";
import { journalSettings } from "./journal-options";
import { openTasks } from "./journal-open-tasks";
import type { Page } from "@/modules/shared/types";

let cachedSchema: Awaited<ReturnType<typeof documentSchema>> | undefined;
const schema = () => (cachedSchema ??= documentSchema());

export type EntryData = {
  values: Record<string, number | boolean>;
  place: string;
  lat: number | null;
  lon: number | null;
};
export async function dayEntry(dayId: string): Promise<EntryData> {
  const [row] = await orm
    .select({ data: journalEntriesTable.data, place: journalEntriesTable.place, lat: journalEntriesTable.lat, lon: journalEntriesTable.lon })
    .from(journalEntriesTable)
    .where(eq(journalEntriesTable.page_id, dayId))
    .limit(1);
  let values: Record<string, number | boolean> = {};
  try {
    values = row ? JSON.parse(row.data) : {};
  } catch {}
  return { values, place: row?.place || "", lat: row?.lat ?? null, lon: row?.lon ?? null };
}
export const imagePattern = /<img[^>]*\ssrc="(\/api\/files\/[0-9a-f-]{36})"/i;
export function plainText(html: string) {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&amp;|&lt;|&gt;|&quot;|&#39;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
export function words(html: string) {
  const text = plainText(html);
  return text ? text.split(" ").length : 0;
}
async function loadDoc(pageId: string) {
  const [row] = await orm.select({ state: documentsTable.state, html: documentsTable.html }).from(documentsTable).where(eq(documentsTable.page_id, pageId)).limit(1);
  const ydoc = new Y.Doc();
  Y.applyUpdate(ydoc, row?.state || htmlState(row?.html || ""));
  const doc = PMNode.fromJSON(schema(), yDocToProsemirrorJSON(ydoc, "default"));
  ydoc.destroy();
  return { doc, html: row?.html || "" };
}
export async function journalReview(journal: Page, from: string, to: string) {
  if (from > to) throw new HttpError(400, "Der Zeitraum ist ungültig.");
  const span = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 864e5;
  if (span > 92) throw new HttpError(400, "Höchstens drei Monate auf einmal.");
  const settings = await journalSettings(journal.id);
  // Raw SQL: the rows are read as a Page (modules/shared/types), a shape the table's schema does not give.
  const days = await all<Page>(
    "SELECT * FROM pages WHERE parent_id=? AND journal_date BETWEEN ? AND ? AND deleted_at IS NULL ORDER BY journal_date",
    journal.id,
    from,
    to,
  );
  const done: { text: string; date: string; dayId: string }[] = [];
  const images: { src: string; date: string; dayId: string }[] = [];
  const places = new Set<string>();
  let wordCount = 0;
  let open = 0;
  const trackerValues = new Map<string, { date: string; value: number | boolean }[]>();
  for (const day of days) {
    const date = day.journal_date!;
    const { doc, html } = await loadDoc(day.id);
    wordCount += words(html);
    doc.descendants((node) => {
      if (node.type.name !== "taskItem") return true;
      const text = node.firstChild?.textContent.trim() || node.textContent.trim();
      // Done, not cancelled (#201): cancelled tasks are closed without being done.
      if (taskStatusOf(node.attrs) === "done" && text) done.push({ text, date, dayId: day.id });
      return !node.attrs.checked;
    });
    if (date === days.at(-1)?.journal_date)
      doc.descendants((node) => {
        if (node.type.name === "taskItem" && !node.attrs.checked) open++;
        return true;
      });
    for (const match of html.matchAll(new RegExp(imagePattern, "gi")))
      if (images.length < 24) images.push({ src: match[1], date, dayId: day.id });
    const entry = await dayEntry(day.id);
    if (entry.place) places.add(entry.place);
    for (const [key, value] of Object.entries(entry.values))
      trackerValues.set(key, [...(trackerValues.get(key) || []), { date, value }]);
  }
  return {
    from,
    to,
    days: days.map((d) => ({ id: d.id, date: d.journal_date!, title: d.title })),
    words: wordCount,
    done,
    open,
    images,
    places: [...places],
    trackers: settings.trackers.map((tracker) => {
      const values = trackerValues.get(tracker.id) || [];
      const numbers = values.map(({ value }) => value === true ? 1 : value === false ? 0 : value);
      return {
        ...tracker,
        count: values.length,
        average: numbers.length ? numbers.reduce((a, b) => a + b, 0) / numbers.length : null,
        values,
      };
    }),
  };
}

// Tasks written down up to the month's end that are still open now. Open
// tasks move on to each new day (modules/journal/journal.ts), so they live on the
// journal's latest day, marked with the day they were first written; copied
// on instead (#469), the originals left behind are closed and not counted.
const journalSince = z.string().catch("");
export async function stillOpenTasks(journal: Page, from: string, to: string) {
  // Raw SQL: read as a Page.
  const latest = await one<Page>(
    "SELECT * FROM pages WHERE parent_id=? AND journal_date>=? AND deleted_at IS NULL ORDER BY journal_date DESC LIMIT 1",
    journal.id,
    from,
  );
  if (!latest) return [];
  const [row] = await orm.select({ state: documentsTable.state, html: documentsTable.html }).from(documentsTable).where(eq(documentsTable.page_id, latest.id)).limit(1);
  const ydoc = new Y.Doc();
  Y.applyUpdate(ydoc, row?.state || htmlState(row?.html || ""));
  const doc = PMNode.fromJSON(schema(), yDocToProsemirrorJSON(ydoc, "default"));
  ydoc.destroy();
  return openTasks(doc).flatMap((task) => {
    const since = journalSince.parse(task.attrs.journalSince) || latest.journal_date!;
    const text = task.firstChild?.textContent.trim() || task.textContent.trim();
    return text && since <= to ? [{ text, since, dayId: latest.id, date: latest.journal_date! }] : [];
  });
}
