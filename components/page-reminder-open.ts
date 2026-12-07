// Opens "Erinnern …" (#810, components/page-reminder.tsx) for a page or a
// record – from the page menu, the record menu or "Meine Erinnerungen".
// The workspace listens and loads the dialog on first use.
export type PageReminderTarget = {
  pageId: string;
  rowId: string | null;
  title: string;
  // The note to start with (a task's text, #973).
  note?: string;
  // One of the person's reminders to change (its id, time and note).
  edit?: { id: string; at: string; note: string };
};
export const PAGE_REMINDER_EVENT = "flowplan:page-reminder";
export const openPageReminder = (target: PageReminderTarget) =>
  window.dispatchEvent(new CustomEvent<PageReminderTarget>(PAGE_REMINDER_EVENT, { detail: target }));
// Sent after a reminder was set, changed or deleted (lists reload).
export const PAGE_REMINDERS_CHANGED = "flowplan:page-reminders-changed";
