// The Tailwind classes several parts of the call screen share (unit U4+; the
// rules of the old calls.css, call-view.css, call-features.css,
// device-check.css, waiting-room.css and call-button.css they replace are in
// .claude/skills/sync-upstream/rewrites.json). Buttons keep the old CSS's
// `background` shorthand ([background:…]): bg-* would leave the
// background-position of the legacy button reset.
import { cn } from "@/modules/ui/cn";

// A line of help or state: smaller and quieter (`subtle`), or a warning.
export function hint(kind?: "subtle" | "warn"): string {
  return cn("m-0 flex items-start gap-1.5 text-muted-foreground", kind === "subtle" ? "text-xs" : "text-sm", kind === "warn" && "text-warn");
}

// A framed box with its lines (consent, a request, recording, a device choice).
export const BOX = cn("flex flex-col gap-2 rounded-md border border-border px-2.5 py-2 text-sm [&_p]:m-0 [&_p]:flex [&_p]:items-start [&_p]:gap-1.5");
// Its buttons in a row (no-select: the chrome rule of [class*="-actions"]).
export const ACTIONS = cn("no-select flex flex-wrap items-center gap-1.5");
// Controls in a row; its text field takes the room.
export const ROW = cn("flex flex-wrap items-center gap-1.5 [&_input[type=text]]:flex-1");

// A field of a tool (text, number, select).
export const FIELD = cn("min-w-0 rounded-control border border-border bg-surface px-2 py-1.5 font-call text-foreground");
// A label with its field below.
export const DEVICE = cn("flex flex-col gap-1 text-sm");
// …its select: no wider than the label.
export const DEVICE_SELECT = cn(FIELD, "max-w-full");
// A checkbox before its text (not the form label's column of globals.css).
export const CHECK = cn("m-0 flex flex-row items-center gap-1.5 text-sm [&_input]:w-auto");

// A tool of the "Werkzeuge" tab (a fieldset with its legend).
export const TOOL = cn(
  "m-0 flex min-w-0 flex-col gap-2 rounded-md border border-border px-2.5 pt-2 pb-2.5 disabled:opacity-(--disabled-opacity)",
  "[&>legend]:inline-flex [&>legend]:items-center [&>legend]:gap-1 [&>legend]:px-1 [&>legend]:py-0 [&>legend]:text-sm [&>legend]:font-semibold",
);
export const TOOLS = cn("flex flex-col gap-2.5");
// A part of the call's settings below the devices, and its title.
export const MEDIA_SETTINGS = cn("flex flex-col gap-1.5 border-t border-t-border pt-2");
export const SETTINGS_TITLE = cn("m-0 text-sm font-semibold");
// A muted part of a line.
export const SUBTLE = cn("text-muted-foreground");

// A state icon on a tile or in the roster (call-badge: the hook of specs and scenes).
export function badge(kind?: "hand" | "subtle" | "muted" | "stalled"): string {
  return cn("call-badge inline-flex items-center", kind === "hand" && "hand text-warn", kind === "subtle" && "text-muted-foreground", kind === "muted" && "text-danger", kind === "stalled" && "call-stalled text-warn");
}

// A round control of the call (the bar, the small bar, picture-in-picture);
// `toolbar`: in the bar, shrinking with the panel.
export function control({ on = false, small = false, leave = false, toolbar = false }: { on?: boolean; small?: boolean; leave?: boolean; toolbar?: boolean } = {}): string {
  return cn(
    "relative inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-[50%] border border-border text-foreground",
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-default disabled:opacity-(--disabled-opacity)",
    leave
      ? "border-destructive [background:var(--danger-solid)] text-destructive-foreground enabled:hover-any:[background:var(--danger-solid-hover)]"
      : "[background:var(--surface)] enabled:hover-any:[background:var(--hover)] hover:[background:var(--hover)] aria-expanded:border-primary aria-expanded:[background:var(--hover)]",
    on && "border-primary text-primary",
    small && "h-8 w-8 text-sm",
    toolbar && (leave ? "aspect-auto h-10 w-auto max-w-14 min-w-10 flex-[0_1_3.5rem] rounded-control" : "aspect-square h-auto w-auto max-w-11 min-w-7.5 flex-[0_1_2.75rem]"),
  );
}

// A popover above the bar ("Reagieren", "Mehr").
export const POPOVER = cn("absolute bottom-[calc(100%+0.375rem)] z-5 flex w-max max-w-[calc(100%-1rem)] min-w-50 flex-col gap-0.5 rounded-md border border-border bg-popover p-1.5 shadow-raised");
// A reaction (an emoji button).
export const REACTION = cn(
  "h-9 w-9 cursor-pointer rounded-control border border-border [background:var(--surface)] text-[1.125rem] hover-any:[background:var(--hover)]",
  "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary",
);
// An item of a popover's menu; its check shows while it is on.
export const MENU_ITEM = cn(
  "flex w-full cursor-pointer items-center gap-2.5 rounded-control border-0 border-none [background:none] px-2.5 py-2 text-left font-call-sm text-foreground enabled:hover-any:[background:var(--hover)] hover:[background:var(--hover)] disabled:cursor-default disabled:opacity-(--disabled-opacity)",
  "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary",
);
export const MENU_TEXT = cn("min-w-0 flex-1");
export const MENU_CHECK = cn("invisible text-primary [[aria-checked=true]_&]:visible");

// The chat's list and form (the call's own chat and a conversation's).
export const CHAT = cn("call-chat flex flex-col gap-2");
export const CHAT_LIST = cn("call-chat-list m-0 flex max-h-[min(22.5rem,45vh)] list-none flex-col gap-1.5 overflow-auto p-0");
export const CHAT_LINE = cn("flex flex-col text-sm");
export function chatName(mine: boolean): string {
  return cn("text-xs", mine ? "text-primary" : "text-muted-foreground");
}
export const CHAT_TEXT = cn("wrap-anywhere whitespace-pre-wrap");
export const CHAT_FORM = cn("call-chat-form flex items-end gap-1.5");
export const CHAT_FIELD = cn("max-h-30 min-h-9 min-w-0 flex-1 resize-y rounded-control border border-border bg-surface px-2.5 py-1.75 font-call text-foreground");

// A person's name that keeps to one line.
export const ONE_LINE = cn("min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap");
