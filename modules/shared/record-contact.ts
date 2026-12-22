// "Letzter Kontakt" and "Nächster Schritt" (CRM, #1440): two property
// types the server fills in (modules/databases/record-contact-server.ts), each a date
// value, usable in filters, sorting and views like a date.
//
// - Last contact: the newest of the record's calls, meetings and attached
//   mails (modules/databases/record-entries.ts) and of the appointments linked to it that
//   have begun – records of another database with a date that
//   link the record and are no tasks. Live mails do not count: the server
//   never sees them (attach one to count it). Notes, comments and changes
//   of the record are no contact.
// - Next step: the earliest open task linked to the record – a task in its
//   content with a due date, a record of a task database (one with a done
//   rule) that links it and has a date – or coming appointment.
// Pure; the server gathers the sources.
import { validDateValue, hasOffset, isTimed } from "./date-values";

export const CONTACT_TYPES = ["last_contact", "next_step"] as const;
export type ContactType = (typeof CONTACT_TYPES)[number];
export const isContactType = (type: string): type is ContactType => CONTACT_TYPES.some((t) => t === type);

// A record of another database that links this one and has a date.
export type LinkedDated = { pageId: string; rowId: string; title: string; date: string; task: boolean; done: boolean };
// A task in the record's content (doc_tasks).
export type ContentTask = { text: string; due: string | null; checked: boolean };
// Whether a stored entry (modules/databases/record-entries.ts) is a contact with them.
export const isContact = (kind: string) => kind !== "note";
export type ContactSources = { entries: { at: number }[]; linked: LinkedDated[]; tasks: ContentTask[] };
export type NextStep = { date: string; title: string; kind: "task" | "appointment"; pageId?: string; rowId?: string };

// The instant a date value stands for: with an offset as written, a time
// without one and a day alone in UTC (the server's day; good enough to
// order and to tell past from coming).
export function instantOf(value: string): number {
  if (!validDateValue(value)) return NaN;
  if (hasOffset(value)) return Date.parse(value);
  if (isTimed(value)) return Date.parse(`${value}Z`);
  return Date.parse(`${value}T00:00:00Z`);
}
// Whether a date value lies before now: a day alone once it is over.
function begun(value: string, now: number) {
  const at = instantOf(value);
  if (!Number.isFinite(at)) return false;
  return isTimed(value) ? at <= now : at + 864e5 <= now;
}
const stamp = (ms: number) => `${new Date(ms).toISOString().slice(0, 19)}Z`;

export function lastContact(sources: ContactSources, now = Date.now()): string | null {
  let best: { at: number; value: string } | null = null;
  for (const e of sources.entries) if (e.at <= now && (!best || e.at > best.at)) best = { at: e.at, value: stamp(e.at) };
  for (const l of sources.linked) {
    if (l.task || !begun(l.date, now)) continue;
    const at = instantOf(l.date);
    if (!best || at > best.at) best = { at, value: l.date };
  }
  return best?.value ?? null;
}

export function nextStep(sources: ContactSources, now = Date.now()): NextStep | null {
  const steps: NextStep[] = [];
  const consider = (step: NextStep) => {
    if (Number.isFinite(instantOf(step.date))) steps.push(step);
  };
  for (const task of sources.tasks) if (!task.checked && task.due && validDateValue(task.due)) consider({ date: task.due, title: task.text, kind: "task" });
  for (const l of sources.linked) {
    if (l.task) {
      if (!l.done) consider({ date: l.date, title: l.title, kind: "task", pageId: l.pageId, rowId: l.rowId });
    } else if (!begun(l.date, now)) consider({ date: l.date, title: l.title, kind: "appointment", pageId: l.pageId, rowId: l.rowId });
  }
  // The earliest; of two at the same time the one found first.
  return steps.reduce<NextStep | null>((best, step) => (!best || instantOf(step.date) < instantOf(best.date) ? step : best), null);
}
