// The embedded SVG stylesheet also uses the link, tag and badge hooks.
// In document embeds web links and page references take the editor's styles.
const BOARD_LINK_BASE =
  "wb-link cursor-pointer wb-own-link:text-inherit wb-own-link:decoration-wb-link wb-own-offset:underline-offset-2 wb-own-link:hover-any:decoration-current";
export const BOARD_LINK = `${BOARD_LINK_BASE} wb-own-link:underline`;
export const BOARD_MENTION =
  "box-decoration-clone wb-own-page:rounded-[0.25rem] wb-own-page:bg-wb-mention wb-own-page:bg-position-[initial] " +
  "wb-own-page:px-[0.25em] wb-own-page:py-0 no-underline";
export const PAGE_MENTION =
  `${BOARD_LINK_BASE} ${BOARD_MENTION} wb-own-page:hover-any:bg-wb-mention-hover ` +
  "wb-own-page:before:mr-[0.15em] before:text-[0.8em] before:opacity-70 wb-own-page:before:content-['↗'] " +
  "wb-own-page:has-[.wb-mention-icon]:before:content-none";
export const MENTION_ICON = "page-link-icon wb-mention-icon text-inherit";
export const MENTION_EMOJI = `${MENTION_ICON} page-link-emoji`;
export const MENTION_IMAGE = "page-image-icon";
export const MENTION_GLYPH = "page-link-glyph mr-[0.25em]";

// The text measure and the exported SVG use the same hooks as RichText.
export const BOARD_HEADING = "wb-heading";
export const BOARD_INLINE_ICON = "wb-inline-icon";

// Both the prototype circle and the icon inside the HTML link use this paint.
export const BOARD_LINK_BADGE =
  "wb-link-badge wb-own-page:flex size-5.5 cursor-pointer items-center justify-center wb-own-page:rounded-[50%] " +
  "wb-own-page:bg-primary wb-own-page:bg-position-[initial] fill-primary stroke-white wb-own-link:text-primary-foreground " +
  "shadow-wb-link wb-own-page:hover-any:bg-primary-hover";
