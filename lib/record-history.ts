// What a record's History tab (CRM, #1440, components/record-history.tsx)
// reads from the server, for the person who opens it: the entries stored
// with the record (calls, meetings, notes, attached mails), the serial
// mails sent to it, the records of
// other databases with a date that link it (appointments, or tasks when
// their database has a done rule), the tasks in its content, and its last
// contact and next step worked out from what this person may see. Comments
// and changes come from their own routes; live mails only from the
// browser (components/record-mail-live.ts).
import { all } from "./db";
import { requireRow } from "./row-documents";
import { pageRole } from "./permissions";
import { hiddenRowIds } from "./row-access";
import { storedEntries, type RecordEntry } from "./record-entries";
import { linkedDated, type LinkedView } from "./record-contact-server";
import { serialMailHistory, type SerialSend } from "./serial-mail";
import { visibleFields } from "./field-access";
import { requireUnlocked } from "./journal-extras";
import { isContact, lastContact, nextStep, type ContentTask, type LinkedDated, type NextStep } from "./record-contact";
import type { Identity } from "./types";

export type HistoryLinked = LinkedDated & { database: string };
export type RecordHistory = {
  entries: RecordEntry[];
  // Serial mails that went to the record (#1441, lib/serial-mail.ts). They
  // do not count as contact: one mail to many.
  serial: SerialSend[];
  linked: HistoryLinked[];
  tasks: ContentTask[];
  lastContact: string | null;
  nextStep: NextStep | null;
};

export async function recordHistory(user: Identity, pageId: string, rowId: string, now = Date.now()): Promise<RecordHistory> {
  await requireRow(user, pageId, rowId);
  const entries = await storedEntries(rowId);
  const serial = await serialMailHistory(user, pageId, rowId);
  // Linked records only from databases this person may open (behind a PIN
  // or password: unlocked), without the records and properties hidden from
  // them.
  const titles = new Map<string, string>();
  const reader: LinkedView = async (page, fields) => {
    if (!(await pageRole(user, page).catch(() => null))) return null;
    try {
      await requireUnlocked(user, page);
    } catch {
      return null;
    }
    titles.set(page.id, page.title || "");
    return { fields: await visibleFields(user, page, fields), hidden: await hiddenRowIds(user, page) };
  };
  const linked = ((await linkedDated(pageId, reader, new Set([rowId]))).get(rowId) ?? []).map((item) => ({ ...item, database: titles.get(item.pageId) ?? "" }));
  const tasks = (await all<{ text: string; due: string | null; checked: number }>("SELECT text,due,checked FROM doc_tasks WHERE page_id=? AND row_id=? ORDER BY idx", pageId, rowId)).map((t) => ({
    text: t.text,
    due: t.due,
    checked: !!t.checked,
  }));
  const sources = { entries: entries.filter((e) => isContact(e.kind)).map((e) => ({ at: Date.parse(e.at) })), linked, tasks };
  return { entries, serial, linked, tasks, lastContact: lastContact(sources, now), nextStep: nextStep(sources, now) };
}
