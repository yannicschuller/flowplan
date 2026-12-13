// Docked menus hang from the bar so the horizontal scroller cannot clip them.
export const ARRANGE_ANCHOR =
  "relative inline-flex wb-dock:[.wb-style-scroll_&]:static wb-dock:[.wb-style-scroll_&>button]:flex-none " +
  "[&>button]:inline-flex [&>button]:items-center [&>button]:gap-1 [&>button]:text-sm";

// Link, tag, table and colour dialogs have their own widths. The colour picker
// also supplies its own padding. Keep the nested form and swatch button styles.
const MENU_FRAME =
  "wb-arrange-menu absolute top-[calc(100%+0.375rem)] left-0 z-7 flex flex-col rounded-md border border-border bg-background bg-position-[initial] shadow-raised animate-ask-menu-in " +
  "[&_small]:px-1.5 [&_small]:pt-1.5 [&_small]:pb-0.5 [&_small]:text-2xs [&_small]:font-[650] [&_small]:tracking-[0.06em] [&_small]:uppercase [&_small]:text-muted-foreground " +
  "[&_button:not(.primary):hover]:[background:var(--hover)] [&_button:not(.primary:hover):focus-visible]:[background:var(--hover)] " +
  "hover-none:[&_button.primary:hover]:[background:var(--hover)] " +
  "[&>button:disabled]:cursor-not-allowed [&>button:disabled]:opacity-55";

const MENU = `${MENU_FRAME} [&_button]:text-left [&_button]:text-md`;
const BUTTONS = "[&_button:not(.ink-swatch)]:px-2.5 [&_button:not(.ink-swatch)]:py-1.75 [&_button:not(.ink-swatch)]:rounded-control";
const FORM_BUTTON = "[&_form_button]:rounded-control";

export const ARRANGE_MENU = `${MENU} ${BUTTONS} min-w-45 p-1`;
// The size and font previews in the rows use their own typography.
export const ARRANGE_MORE_MENU = `${MENU_FRAME} ${BUTTONS} wb-more-menu p-1 [&>button]:text-left [&>button]:text-md`;
export const ARRANGE_LINK_MENU = `${MENU} ${FORM_BUTTON} wb-link-menu p-1`;
export const ARRANGE_TAGS_MENU = `${MENU} ${FORM_BUTTON} wb-tags-menu p-1`;
export const ARRANGE_TABLE_MENU = `${MENU} ${BUTTONS} wb-table-colors p-1`;
export const ARRANGE_COLOUR_MENU = `${MENU} ${BUTTONS} wb-own-color-menu`;
export const ARRANGE_ROW = "flex gap-0.5";
