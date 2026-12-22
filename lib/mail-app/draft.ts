// A saved draft opened again for writing (docs/specs/mail.md, part 3;
// flowplan#1409): a message in the account's Drafts folder, or one flagged
// \Draft, goes back into the editor with its recipients, subject, text,
// attachments and threading, and remembers where it is stored, so the next
// save replaces it and sending removes it. Pure, for tests/mail-app.test.ts.
import type { MailAddress, OutgoingAttachment, ParsedMail } from "../mail/mime";
import { formatAddressForField } from "./addresses";
import { isDraft } from "./inbox";

export type DraftFields = {
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  body: string;
  attachments: OutgoingAttachment[];
  inReplyTo?: string;
  references?: string[];
  saved: { folder: string; uid: number };
  showCc: boolean;
};

const field = (list: MailAddress[]) => list.map((a) => formatAddressForField({ name: a.name ?? "", address: a.address })).join(", ");

// A message to open in the editor rather than the reader: in the account's
// Drafts folder, or flagged \Draft wherever it is.
export function isEditableDraft(envelope: { folder: string; flags: string[] }, draftsPath: string | null | undefined): boolean {
  return isDraft(envelope) || (!!draftsPath && envelope.folder === draftsPath);
}

// The editor's fields from the whole draft (not one opened without its
// attachments: the caller fetches the full message first). The editor
// writes plain text, so an HTML-only draft (from another mail program)
// comes in as its text, and pictures its HTML showed stay as attachments.
export function draftFields(mail: Pick<ParsedMail, "to" | "cc" | "bcc" | "subject" | "text" | "html" | "attachments" | "inReplyTo" | "references">, at: { folder: string; uid: number }, htmlToText: (html: string) => string): DraftFields {
  const text = mail.text || (mail.html ? htmlToText(mail.html) : "");
  const attachments = mail.attachments.map((a, index) => ({
    filename: a.filename ?? `attachment-${index + 1}`,
    contentType: a.mimeType,
    content: a.content,
  }));
  return {
    to: field(mail.to),
    cc: field(mail.cc),
    bcc: field(mail.bcc),
    subject: mail.subject,
    // Line ends as typed, without the newline the message format adds at the end.
    body: text.replace(/\r\n?/g, "\n").replace(/\n+$/, ""),
    attachments,
    inReplyTo: mail.inReplyTo || undefined,
    references: mail.references.length ? [...mail.references] : undefined,
    saved: { folder: at.folder, uid: at.uid },
    showCc: mail.cc.length > 0 || mail.bcc.length > 0,
  };
}
