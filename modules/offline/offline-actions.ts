// What works without a connection and what does not (#333). Offline the
// device edits what its offline copy holds: documents (modules/offline/offline-*.ts,
// the editor's IndexedDB), database records – also new ones – through the
// offline queue (modules/offline/offline-queue.ts) and today's journal entry
// (modules/journal/journal-offline.ts). New documents, databases, whiteboards and
// notebooks, pages from built-in templates and uploads in documents are
// made on the device and wait in the same queue (#370, modules/offline/offline-create.ts)
// – the "New page" dialog does that itself, without sending page.create.
// Creating anything else needs the server: these commands are not sent
// offline; the person gets a calm note instead of a failed request
// (modules/ui/ui/ui.tsx needsConnection, OfflineNotice).
import { z } from "zod";

export const onlineOnlyActions: ReadonlySet<string> = new Set([
  "page.create",
  "page.duplicate",
  "page.import",
  "space.create",
  "workspace.create",
  "workspace.import",
  "collection.create",
  "collection.duplicate",
  "synced.create",
  "notebook.import",
  "notebook.attach",
  "rows.import",
  "rows.import.match",
  "rows.import.relations",
  "rows.linkCheck",
  "workflow.import",
  "citation.import",
  "bookmarks.import",
  "vcard.import",
  "publication.copy",
  // The space's publication dialog reads its answer (modules/publishing/space-publication.ts).
  "space.publication",
  "space.publish",
  // An answer of a database's form: its checks and defaults are the server's.
  "form.submit",
]);
const actionName = z.string();
export const needsServer = (body: { action?: unknown }) => {
  const action = actionName.safeParse(body.action);
  return action.success && onlineOnlyActions.has(action.data);
};
// Requests other than commands that need the server: flashcards made by
// the AI (modules/ai/flashcards.ts), the Anki import (an upload and a job of
// the server), the export of a deck (CSV, .apkg) and the link check (#1176). Rating flashcards is
// not among them – study.review and study.reviews wait on the device
// (modules/study/study-offline.ts, docs/specs/flashcards.md §10.4).
export const onlineOnlyRequests: readonly RegExp[] = [/^\/api\/ai\/flashcards\//, /^\/api\/pages\/[^/?]+\/link-check$/, /^\/api\/import\/source(\/|\?|$)/, /^\/api\/pages\/[^/?]+\/study\/export(\?|$)/];
export const needsServerRequest = (url: string) => onlineOnlyRequests.some((pattern) => pattern.test(url));
