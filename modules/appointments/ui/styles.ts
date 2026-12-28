// The look the booking pages (#1655) and their settings share: a plain page
// with the appointment on one side and the choice of a time on the other,
// and lists of quiet rows whose actions show on hover or focus.
import { cn } from "@/modules/ui/cn";

// ---- The public pages
// `embed`: in a frame on another website (#1657), which brings the margins
// and, with `clear`, the background: then nothing behind the card may be
// painted, the document included.
export const bookingPage = (embed: boolean, clear: boolean) =>
  cn(
    "flex flex-col items-center text-foreground",
    !embed && "min-h-dvh px-4 py-12 at-sheet:p-0",
    clear ? "bg-transparent [body:has(&)]:bg-transparent [html:has(&)]:bg-transparent" : "bg-background",
  );
export const bookingCard = (embed: boolean, wide: boolean) =>
  cn(
    "flex min-w-0 flex-col gap-6",
    wide || embed ? "w-[min(56rem,100%)]" : "w-[min(35rem,100%)]",
    embed
      ? "p-6 at-sheet:p-4"
      : "rounded-[0.75rem] border border-border p-8 at-sheet:w-full at-sheet:grow at-sheet:rounded-none at-sheet:border-0 at-sheet:px-4 at-sheet:pt-[calc(1.25rem+var(--safe-top,0rem))] at-sheet:pb-[calc(1.5rem+var(--safe-bottom,0rem))]",
  );
// What the appointment is beside what is to be done about it.
export const BOOKING_COLUMNS = cn("display-grid grid-cols-[minmax(0,1fr)] gap-6 min-[56rem]:grid-cols-[15rem_minmax(0,1fr)] min-[56rem]:gap-8");
export const BOOKING_SIDE = cn("flex min-w-0 flex-col gap-5 max-[55.9375rem]:border-b max-[55.9375rem]:border-border max-[55.9375rem]:pb-6");
export const BOOKING_MAIN = cn("flex min-w-0 flex-col gap-5 min-[56rem]:border-s min-[56rem]:border-border min-[56rem]:ps-8");
export const BOOKING_TITLE = cn("m-0 text-display-24 leading-tight font-semibold wrap-anywhere at-sheet:text-display-22");
export const BOOKING_HEADING = cn("m-0 text-lg leading-snug font-semibold outline-none wrap-anywhere");
export const BOOKING_QUIET = cn("m-0 text-md text-muted-foreground");
// Somebody's own words: their line breaks stay.
export const BOOKING_TEXT = cn("m-0 text-md leading-normal whitespace-pre-wrap wrap-anywhere");
export const BOOKING_FORM = cn("display-grid max-w-120 grid-cols-[minmax(0,1fr)] gap-4");
// iPhone and iPad zoom into a field with smaller text.
export const BOOKING_INPUT = cn("min-h-11 w-full pointer-coarse:text-lg");

// ---- Fields, buttons and problems
export const FIELD = cn("display-grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2");
export const FIELD_LABEL = cn("m-0 flex flex-row flex-wrap items-center gap-1 text-md font-medium");
export const ACTIONS = cn("flex flex-wrap items-center gap-2");
export const PROBLEM = cn("m-0 text-md text-danger");

// ---- The settings
// As wide as a setting's row: a card on phones, without edges in the dialog.
export const SETTING_BLOCK = cn("px-5.5 py-3 [.settings-dialog-body_&]:px-0");
export const ROWS = cn("m-0 list-none px-5.5 py-1 [.settings-dialog-body_&]:px-0");
export const ROW = cn("group/row flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 border-t border-border py-3 first:border-t-0");
export const ROW_TEXT = cn("display-grid min-w-0 flex-[1_1_12rem] gap-1 text-md wrap-anywhere");
export const ROW_NOTE = cn("text-sm text-muted-foreground");
export const ROW_WARNING = cn("text-sm text-warn");
// Shown with the row under the mouse or the focus in it; always on touch.
export const ROW_ACTIONS = cn("flex flex-wrap items-center gap-1 mouse-only:opacity-0 mouse-only:group-focus-within/row:opacity-100 mouse-only:group-hover/row:opacity-100");
export const ROW_BUTTON = cn("hover-none:min-h-11");
// A small form in a line of fields; its button stands with them.
export const FIELD_LINE = cn("display-grid grid-cols-[repeat(auto-fit,minmax(min(12.5rem,100%),1fr))] items-end gap-x-4 gap-y-3");
export const FIELD_INPUT = cn("box-border h-11 min-h-0 w-full");
// A tick with its text in a row, not the label above a field.
export const TICK = cn("m-0 flex min-h-8 min-w-0 flex-row items-center gap-2 text-md font-normal wrap-anywhere hover-none:min-h-11");
