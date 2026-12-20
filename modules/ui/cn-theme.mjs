// The fork's theme names `cn build` cannot read from a stylesheet yet
// (scripts/cn-tables.mjs passes this file as `--config`).
//
// The type roles of app/globals.css (`:root { --text-* }`).
// tailwind-merge's defaults treat `xs-plus`, `sm-plus`, `md-plus` as colours
// (`cn("text-xs-plus text-foreground")` would drop the size), so they are
// registered as font sizes here. tests/cn.test.ts fails when this list and
// globals.css disagree, and, once modules/ui/ui/tailwind.css exists (U0b),
// when its `@theme` declares another `--text-*`.
export const TEXT_SIZES = ["2xs", "xs", "xs-plus", "sm", "sm-plus", "md", "md-plus", "base", "lg", "xl",
  "fixed-2xs", "fixed-xs", "fixed-xs-plus", "fixed-sm", "fixed-sm-plus", "fixed-md", "fixed-base", "fixed-lg",
  "menu-row", "field", "sidebar", "section-title", "login-title", "settings-title", "settings-title-compact", "page-title", "page-title-compact", "heading-1", "heading-2",
  "display-22", "display-24", "display-26", "display-28", "display-30", "display-32", "display-34", "display-36", "display-40", "display-42", "display-46",
  "monitoring-small", "monitoring-value"];
// The `@utility` classes of modules/ui/ui/tailwind.css, by the group whose
// property they set: `cn build` does not read @utility, and a class it does
// not know conflicts with nothing (`cn("position-fixed relative")` kept both).
// tests/cn.test.ts fails when tailwind.css has an @utility not listed here.
export const UTILITY_GROUPS = {
  position: ["position-fixed", "position-sticky"],
  display: ["display-grid"],
  pb: ["pb-hide-keyboard-fab"],
  shadow: ["shadow-sheet", "shadow-off", "shadow-raised", "shadow-hint", "shadow-panel", "shadow-page", "shadow-swatch", "shadow-swatch-on", "shadow-inset-muted", "shadow-chip", "shadow-bar-up", "shadow-menu-pop", "shadow-inset-border", "shadow-offline-note", "shadow-sync-float", "shadow-focus-ring", "shadow-ai-panel", "shadow-ask-box", "shadow-ask-box-focus", "shadow-wf-card", "shadow-wf-ring", "shadow-wf-ring-inset", "shadow-wf-ring-ok", "shadow-wf-ok", "shadow-wf-fail", "shadow-wf-run", "shadow-wf-idle", "shadow-call-pointer", "shadow-call-speaking", "shadow-call-chosen", "shadow-wb-cable-label", "shadow-wb-link", "shadow-wb-toggle", "shadow-wb-frame-before", "shadow-wb-frame-after"],
  animate: ["animate-fade-in", "animate-fade-in-late", "animate-fade-in-quick", "animate-spinner", "animate-spinner-slow", "animate-save-pulse", "animate-menu-in", "animate-ask-menu-in", "animate-ai-panel-in", "animate-ai-pop-in", "animate-ai-shimmer", "animate-ai-caret", "animate-ask-pill-in", "animate-ask-pill-pulse", "animate-call-fade", "animate-call-rise", "animate-call-spin", "animate-call-stroke-fade", "animate-waiting-banner-in", "animate-wb-banner-in", "animate-wb-poker-in", "animate-wb-estimate-pulse", "animate-wb-device-card-in", "animate-wb-player-in", "animate-fade-in-backwards"],
  // A survey's colour: --survey and --survey-soft (forms, unit U4).
  "wb-page-palette": ["wb-page-palette"],
  "wb-mini-palette": ["wb-mini-palette"],
  "survey-accent": ["survey-accent-blue", "survey-accent-violet", "survey-accent-green", "survey-accent-orange", "survey-accent-rose", "survey-accent-slate"],
  // The inbox's tints (notifications, unit U4+); a field's font, as a `font` shorthand.
  "inbox-tints": ["inbox-tints"],
  "font-field": ["font-field"],
  // The offline icon's yellow (offline, unit U4+).
  "offline-tints": ["offline-tints"],
  // background-image and its colour, as the background shorthand of the old CSS.
  "bg-image": ["bg-viewer-stage", "bg-ask-chip-on", "bg-notify-push"],
  // The comment popover's phone sheet (comments, unit U4+): its own group, as no other animation meets it.
  "animate-sheet": ["animate-sheet-in"],
  // Administration (unit U4+): the release notes' tints, the setup screen's
  // chosen tab and its fields' fonts (each a `font` shorthand).
  "whats-new-tints": ["whats-new-tints"],
  "shadow-tab": ["shadow-tab"],
  "font-admin": ["font-tab", "font-setup-field", "font-setup-code"],
  // Flashcards (unit U4+): a deck's name, the reminder's time field and a sorting column heading
  // of the card list (each a `font` shorthand).
  "font-study": ["font-deck-name", "font-time", "font-list-sort"],
  // A PDF page, sheet, the contents list and a link's ring (pdf, unit U4+): one shadow each.
  "shadow-pdf": ["shadow-pdf-page", "shadow-pdf-sheet", "shadow-pdf-contents", "shadow-pdf-link"],
  // The meeting block (meetings, unit U4+): its recording dot and processing spinner, the colours
  // of a recording and of a level, as the background shorthand of the old CSS.
  "animate-meeting": ["animate-meeting-pulse", "animate-meeting-spin"],
  "meeting-fill": ["meeting-rec", "meeting-level-fill"],
  // Workflows (unit U4+): the status tints, a field's font (the rings join the shadow group).
  "wf-tints": ["wf-tints"],
  "font-wf": ["font-wf-field"],
  "font-wb": ["font-wb-label", "font-wb-field"],
  // Meetings (unit U4+): the current meeting's edge, a button with its row's font
  // (a `font` shorthand) and the guest page's waiting dots.
  "shadow-meeting": ["shadow-meeting-current"],
  "font-meeting": ["font-inherit"],
  "animate-meet": ["animate-meet-breathe", "animate-meet-breathe-2", "animate-meet-breathe-3"],
  // Calls (unit U4+): a pointer's tint, the backgrounds of the old CSS's `background` shorthand,
  // a control's font (a `font` shorthand), the transitions, text shadow and filters of the old CSS
  // (the shadows and animations join their groups).
  "call-tints": ["call-tints"],
  "bg-call": ["bg-call-action", "bg-call-action-hover", "bg-dc-toggle", "bg-dc-toggle-off", "bg-call-waiting", "bg-call-notice", "bg-call-sample", "bg-call-sample-light", "bg-call-sample-strong"],
  "font-call": ["font-call", "font-call-xs", "font-call-sm", "font-call-bold"],
  "transition-call": ["transition-call-tile", "transition-call-actions", "transition-dc-bar"],
  "text-shadow-call": ["text-shadow-call"],
  filter: ["filter-wb-cable"],
  "filter-call": ["drop-shadow-call", "brightness-call"],
  "backdrop-call": ["backdrop-call"],
  // Chat (unit U4+): a pinned message's edge, the presence dot's rings
  // ("do not disturb" adds a red outer ring) and a box's focus ring.
  "presence-ring": ["presence-sidebar", "presence-hover", "presence-sidebar-active"],
  "shadow-chat": ["shadow-chat-pinned", "shadow-presence-ring", "shadow-presence-dnd", "shadow-field-focus"],
  // My tasks (unit U4+): a field's glow, the similar list's, a card's, the date suggestion's and an
  // avatar's ring (one shadow each); a row shown on request; a card title and the title field (each
  // a `font` shorthand); the target and filter panels' heights.
  "shadow-tasks": ["shadow-field-glow", "shadow-similar", "shadow-card-soft", "shadow-date-suggest", "shadow-avatar-ring"],
  "animate-tasks": ["animate-my-task-flash"],
  "font-tasks": ["font-task-card-title", "font-task-title-edit"],
  "max-h": ["max-h-tasks-target-panel", "max-h-tasks-filters-panel"],
  // The dialogs "In Seite verschieben" and "Wiederholen" (#1036): nested rules for the heading and
  // the task named below it.
  "task-dialog": ["task-dialog", "task-move-dialog"],
  // Settings (unit U4+): a start card's shadow and a tile's when hovered, the chosen channel of
  // the notification preview (one shadow each); the channel's font (a `font` shorthand).
  "shadow-settings": ["shadow-settings-card", "shadow-settings-card-hover", "shadow-scope-on"],
  "font-settings": ["font-scope"],
  "drawio-size-mode": ["drawio-windowed", "drawio-fullscreen"],
  "drawio-heading": ["drawio-heading"],
  "p-capture": ["p-start-capture"],
};

export default {
  extend: {
    classGroups: {
      ...UTILITY_GROUPS,
      "font-size": [{ text: TEXT_SIZES }],
      "bg-image": [...UTILITY_GROUPS["bg-image"], "bg-label-stripes"],
      "grid-cols": ["grid-cols-stats", "grid-cols-media", "grid-cols-duplicates"],
      "grid-rows": ["grid-rows-week"],
      "max-h": [...UTILITY_GROUPS["max-h"], "max-h-media"],
    },
  },
};
