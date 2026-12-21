// What a record's History tab (CRM, #1440, components/record-history.tsx)
// reads from the server, for the person who opens it: the entries stored
// with the record (calls, meetings, notes, attached mails), the records of
// other databases with a date that link it (appointments, or tasks when
// their database has a done rule), the tasks in its content, and its last
// contact and next step worked out from what this person may see. Comments
// and changes come from their own routes; live mails only from the
// browser (components/record-mail-live.ts).
import { all, one } from "./db";
import { requireRow } from "./row-documents";
import { pageRole } from "./permissions";
import { hiddenRowIds } from "./row-access";
import { storedEntries, type RecordEntry } from "./record-entries";
import { linkedDated } from "./record-contact-server";
import { lastContact, nextStep, type ContentTask, type LinkedDated, type NextStep } from "./record-contact";
import type { Identity, Page } from "./types";

export type HistoryLinked = LinkedDated & { database: string };
export type RecordHistory = {
  entries: RecordEntry[];
  linked: HistoryLinked[];
  tasks: ContentTask[];
  lastContact: string | null;
  nextStep: NextStep | null;
};

export async function recordHistory(user: Identity, pageId: string, rowId: string, now = Date.now()): Promise<RecordHistory> {
  await requireRow(user, pageId, rowId);
  const entries = await storedEntries(rowId);
  // Linked records only from databases this person may open, without the
  // records hidden from them.
  const readable = new Map<string, { title: string; hidden: Set<string> } | null>();
  const linked: HistoryLinked[] = [];
  for (const item of (await linkedDated(pageId, new Set([rowId]))).get(rowId) ?? []) {
    if (!readable.has(item.pageId)) {
      const page = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", item.pageId);
      const role = page ? await pageRole(user, page).catch(() => null) : null;
      readable.set(item.pageId, page && role ? { title: page.title || "", hidden: await hiddenRowIds(user, page) } : null);
    }
    const db = readable.get(item.pageId);
    if (db && !db.hidden.has(item.rowId)) linked.push({ ...item, database: db.title });
  }
  const tasks = (await all<{ text: string; due: string | null; checked: number }>("SELECT text,due,checked FROM doc_tasks WHERE page_id=? AND row_id=? ORDER BY idx", pageId, rowId)).map((t) => ({
    text: t.text,
    due: t.due,
    checked: !!t.checked,
  }));
  const sources = { entries: entries.map((e) => ({ at: Date.parse(e.at) })), linked, tasks };
  return { entries, linked, tasks, lastContact: lastContact(sources, now), nextStep: nextStep(sources, now) };
}
