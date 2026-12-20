// Whether an open dialog or sheet reaches down to "Tastatur ausblenden"
// (modules/app-shell/ui/hide-keyboard-button.tsx), so it keeps a strip free at its
// end (html.hide-keyboard-fab-shown): the button sat on a dialog's main
// button and on the send button of a comment's reply (#1354). One check
// for every sheet: dialogs, the comment thread, menus and the panels that
// are dragged down (data-sheet-drag, modules/ui/ui/sheet-gesture.ts).
export const KEYBOARD_SHEETS = ".modal, .comment-popover-sheet, .menu-sheet, .cell-popover-sheet, [data-sheet-drag]";

/**
 * `bottoms`: the lower edges of the sheets on screen (null: not shown);
 * `fabTop`: the button's upper edge; `shown`: whether the strip is kept
 * now – then a sheet must end clearly above the button (by half the
 * strip) before it goes, so the strip does not flip on and off.
 */
export function sheetReachesFab(bottoms: readonly (number | null)[], fabTop: number, shown: boolean, strip: number): boolean {
  const slack = shown ? strip / 2 : 0;
  return bottoms.some((bottom) => bottom !== null && bottom - slack > fabTop - 8);
}
