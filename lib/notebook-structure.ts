// What an open notebook holds of its page besides the ink: paper, sheets in
// their order, contents and attachments. The same state reaches the view
// twice – as the answer to an own command and with the page's data, which is
// loaded again while the notebook is open – and not always in the order the
// server read it: `updatedAt` (lib/notebook.ts touchNotebook) says which is
// the newer one.
import type { NotebookAttachment, NotebookSheet } from "./notebook";
import type { OutlineEntry } from "./notebook-organize-model";
import type { Paper } from "./notebook-paper";

export type NotebookStructure = { paper: Paper; sheets: NotebookSheet[]; outline: OutlineEntry[]; attachments: NotebookAttachment[]; updatedAt: number };
type Said = { paper: Paper; sheets: NotebookSheet[]; outline?: OutlineEntry[]; attachments?: NotebookAttachment[]; updatedAt?: number };

// A sheet without its ink (that is the editor's).
const bare = ({ id, position, paper, background, title, bookmark, links, tapes }: NotebookSheet): NotebookSheet => ({ id, position, paper, background, title, bookmark, links, tapes });
// Unchanged parts stay the same object: nothing drawn from them is drawn anew.
const keep = <T>(before: T | undefined, next: T): T => (before !== undefined && JSON.stringify(before) === JSON.stringify(next) ? before : next);

// The state after the server said `said`: `before` itself when that is older.
export function notebookStructure(said: Said, before?: NotebookStructure): NotebookStructure {
  const updatedAt = said.updatedAt ?? 0;
  if (before && updatedAt < before.updatedAt) return before;
  const known = new Map(before?.sheets.map((s) => [s.id, s]));
  return {
    updatedAt,
    paper: keep(before?.paper, said.paper),
    sheets: keep(before?.sheets, said.sheets.map((s) => keep(known.get(s.id), bare(s)))),
    outline: keep(before?.outline, said.outline ?? before?.outline ?? []),
    attachments: keep(before?.attachments, said.attachments ?? before?.attachments ?? []),
  };
}
// The sheet to be at after `current` went: the next one still there, else the last.
export function sheetAfterGone(before: { id: string }[], sheets: { id: string }[], current: string): string {
  const there = new Set(sheets.map((s) => s.id));
  if (there.has(current)) return current;
  const rest = before.slice(before.findIndex((s) => s.id === current) + 1);
  return (rest.find((s) => there.has(s.id)) ?? sheets.at(-1))?.id ?? "";
}
