// What the comments' parts share: class lists (Tailwind unit U4+) and what
// counts as a click outside an open card. `comment` stays
// on a comment: tests find it, and the rules of app/globals.css for its
// text (.comment p, .comment strong, .comment small …) also style the
// comment body of modules/editor-kit, so they are not converted.
export const COMMENT = "comment mb-5.5 flex gap-2.25";
// A system line of a ticket import (#1285): closer, muted, like the record's
// activity. Its text rules (.comment.comment-system p/strong/small) are in
// app/comment-content.css, beside the .comment ones they override.
export const COMMENT_SYSTEM = "comment comment-system mb-3 flex gap-1.5 text-secondary-text";
// The column beside the avatar (a comment, a thread's message).
export const COMMENT_MAIN = "min-w-0 flex-1";
// The parts of a margin card or popover (#450): the first row of a thread's
// actions leaves room for the close button in the corner. That row is the
// first div of a card or popover body (a draft is a form, it has none); the
// selector does not name .inline-comment-actions, since a class containing
// "-actions" turns on the chrome rule of app/globals.css ([class*="-actions"]:
// no text selection, default cursor) for the whole card.
export const COMPACT_FIRST_ACTIONS =
  "[&>div:first-of-type]:min-h-6.5 [&>div:first-of-type]:gap-1.5 [&>div:first-of-type]:pr-7";

// Whether a pointer down on `target` leaves the open margin card or popover
// `card`: not inside it, a highlight (which opens its own thread), a dialog
// or list of the card (the emoji picker, people to mention, a menu) or the
// text comments' own panel, button and preview.
export function outsideCard(card: Element, target: Element): boolean {
  return (
    !card.contains(target) &&
    !target.closest("[data-comment-thread], .modal, [role=dialog], [role=listbox], [role=menu], .inline-comment-panel, .inline-comment-tools, .comment-preview")
  );
}
