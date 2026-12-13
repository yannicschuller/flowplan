// "Kommentare nach dem Absenden nicht mehr änderbar" (#1090): a database
// setting (lockComments, lib/database-settings-schema.ts) for the comments
// of its records – the comments below a record (table `comments` with a
// row_id), the record's log. Once sent, nobody edits or deletes them, their
// authors included; a correction is a new comment. Reactions and "resolved"
// stay. Workspace owners may still remove one (comment.remove, e.g. for
// legal reasons): text, attachments and reactions go, a marker "Kommentar
// entfernt von <Name>" keeps its place and the audit log names who removed
// which comment of whom.
//
// Text comments on passages of a record's content (lib/inline-comments.ts)
// are not covered: they are a separate system (inline_threads and
// inline_messages, threads anchored to text that itself stays editable) –
// review notes on the text rather than the record's log.
//
// Client-safe: the texts and the check on settings; the server's check is
// commentLocked() in lib/comment-lock-server.ts.
import type { DatabaseSettings } from "./database-settings-schema";

export const commentsLockedBy = (settings: Pick<DatabaseSettings, "lockComments"> | undefined | null) => settings?.lockComments === true;

// The server's refusals (German; lib/i18n-errors.ts has the English).
export const COMMENT_LOCKED =
  "In dieser Datenbank lassen sich Kommentare nach dem Absenden nicht mehr ändern. Für eine Korrektur schreib einen neuen Kommentar.";
export const COMMENT_REMOVED = "Dieser Kommentar wurde entfernt.";
export const COMMENT_REMOVE_OWNERS = "Nur Eigentümer des Arbeitsbereichs können Kommentare entfernen.";
export const COMMENT_REMOVE_UNLOCKED = "Entfernen gibt es nur für Kommentare, die sich nicht mehr ändern lassen. Hier löscht die Verfasserin oder der Verfasser selbst.";

