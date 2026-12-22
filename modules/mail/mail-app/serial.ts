// Serial mail to a database view (#1441, docs/specs/mail.md "Serial mail"):
// the mail of one recipient from the template – placeholders filled from
// the record (./placeholders.ts), the account's signature, and the required
// unsubscribe line with the recipient's own link at the end. Pure, for
// tests/serial-mail.test.ts; modules/mail/ui/serial-mail-dialog.tsx sends.
import type { Row } from "@/modules/shared/types";
import { fillPlaceholders, foldPlaceholder, oneLine, recordValues, type PlaceholderContext, type PlaceholderField } from "./placeholders";

export const SERIAL_MAX = 200;
export const PAUSE_DEFAULT = 10;
export const PAUSE_MIN = 2;
export const PAUSE_MAX = 600;
// Consecutive failures that end a run (the account or server is the problem).
export const FAILURES_STOP = 3;

export type SerialTemplate = { subject: string; text: string; footer: string; signature: string };
export type SerialRecord = { rowId: string; title: string; address: string; cells: Row["cells"] };
export type SerialMail = { subject: string; text: string; unknown: string[]; empty: string[] };

export const clampPause = (seconds: number) => (Number.isFinite(seconds) ? Math.min(PAUSE_MAX, Math.max(PAUSE_MIN, Math.round(seconds))) : PAUSE_DEFAULT);

// The names placeholders may use: the database's properties.
export const knownNames = (fields: PlaceholderField[]) => new Set(fields.map((f) => foldPlaceholder(f.name)).filter(Boolean));

// The mail one recipient gets. `link`: their unsubscribe link (a stand-in
// in the preview).
export function serialMail(template: SerialTemplate, fields: PlaceholderField[], record: SerialRecord, ctx: PlaceholderContext, link: string): SerialMail {
  const values = recordValues(fields, record.cells, ctx);
  const subject = fillPlaceholders(template.subject, values);
  const body = fillPlaceholders(template.text, values);
  const signature = template.signature.trim();
  const footer = oneLine(template.footer);
  const text = `${body.text.replace(/\s+$/, "")}${signature ? `\n\n-- \n${signature}` : ""}\n\n${footer}\n${link}\n`;
  return {
    subject: oneLine(subject.text),
    text,
    unknown: [...new Set([...subject.unknown, ...body.unknown])],
    empty: [...new Set([...subject.empty, ...body.empty])],
  };
}

// What stops a run before it starts, as codes for the dialog's texts.
export type SerialProblem = "no-recipients" | "too-many" | "no-subject" | "no-text" | "no-footer" | "unknown-placeholders";
export function serialProblems(template: SerialTemplate, fields: PlaceholderField[], count: number): SerialProblem[] {
  const out: SerialProblem[] = [];
  if (!count) out.push("no-recipients");
  if (count > SERIAL_MAX) out.push("too-many");
  if (!template.subject.trim()) out.push("no-subject");
  if (!template.text.trim()) out.push("no-text");
  if (!oneLine(template.footer)) out.push("no-footer");
  const probe = fillPlaceholders(`${template.subject}\n${template.text}`, null, knownNames(fields));
  if (probe.unknown.length) out.push("unknown-placeholders");
  return out;
}
