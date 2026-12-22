// What a record's History tab (CRM, #1440, modules/screens/ui/record-history.tsx)
// reads from the server, for the person who opens it: the entries stored
// with the record (calls, meetings, notes, attached mails), the serial
// mails sent to it, the records of
// other databases with a date that link it (appointments, or tasks when
// their database has a done rule), the tasks in its content, and its last
// contact and next step worked out from what this person may see. Comments
// and changes come from their own routes; live mails only from the
// browser (modules/mail/ui/record-mail-live.ts).
import { all } from "@/modules/platform/db";
import { requireRow } from "@/modules/record-access/require-row";
import { pageRole } from "@/modules/workspaces/permissions";
import { hiddenRowIds } from "@/modules/record-access/row-access";
import { storedEntries, type RecordEntry } from "@/modules/databases/record-entries";
import { linkedDated, type LinkedView } from "@/modules/databases/record-contact-server";
import { serialMailHistory, type SerialSend } from "./serial-mail";
import { visibleFields } from "@/modules/record-access/visible-fields";
import { requireUnlocked } from "@/modules/workspaces/page-lock-check";
import { isContact, lastContact, nextStep, type ContentTask, type LinkedDated, type NextStep } from "@/modules/shared/record-contact";
import type { Identity } from "@/modules/shared/types";

export type HistoryLinked = LinkedDated & { database: string };
export type RecordHistory = {
  entries: RecordEntry[];
  // Serial mails that went to the record (#1441, modules/mail/serial-mail.ts). They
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
    try {
      if (!(await pageRole(user, page))) return null;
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
