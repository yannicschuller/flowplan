// "Textkommentare (n)" below a document or a record's content (#1284): shown
// only while there is something to open. New text comments start from the
// selection (the text menu, the toolbar's speech bubble, ⌘/Ctrl ⌥/Alt M),
// so the button appears with the first open thread and goes with the last.
// It also stays while its panel is open (a link to a thread, "New" without
// a selection), so the panel can be closed where it was opened.
//
// Resolved threads: on a page they stay in the page's comments (the speech
// bubble, filter "Resolved", modules/comments/ui/comment-hub.tsx), which open them
// here. A record has no such overview, so there the button stays while any
// thread exists – the count is always the open ones.
export function textCommentsButtonShown({
  open,
  threads,
  overview,
}: {
  // The panel is open.
  open: boolean;
  threads: readonly { resolved?: number | boolean | null }[];
  // The page's comments list the resolved threads too (pages, not records).
  overview: boolean;
}): boolean {
  if (open) return true;
  if (threads.some((t) => !t.resolved)) return true;
  return !overview && threads.length > 0;
}
