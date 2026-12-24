// The look of the page people send files from (#1661): as plain as the
// booking pages, a card with its title, its fields and a list of rows. The
// owner's dialog shares the frame and the rows of the share dialog (sh-*).
import { cn } from "@/modules/ui/cn";

export const COLLECT_TITLE = cn("m-0 text-display-24 leading-tight font-semibold outline-none wrap-anywhere at-sheet:text-display-22");
// Somebody's own words: their line breaks stay.
export const COLLECT_TEXT = cn("m-0 text-md leading-normal whitespace-pre-wrap wrap-anywhere");
export const COLLECT_NOTE = cn("m-0 text-sm leading-normal text-muted-foreground");
export const COLLECT_PROBLEM = cn("m-0 text-md text-danger");
export const COLLECT_FIELD = cn("m-0 display-grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 text-md font-medium");
export const COLLECT_FIELD_NOTE = cn("text-sm leading-normal font-normal text-muted-foreground");
