// When each shortcut action of the sidebar (modules/shared/sidebar-layout.ts)
// is there for the person – the gates the navigation had. A shortcut whose
// place is not there is kept in the layout and only not shown
// (sidebar-shortcuts.tsx).
import type { ShortcutAction } from "@/modules/shared/sidebar-layout";

export type ShortcutGates = {
  // The screen open now: a place hidden by the workspace stays while open.
  screen: string;
  canAsk: boolean;
  canCreate: boolean;
  meetings: boolean;
  library: boolean;
  flashcards: boolean;
  placeShown: (place: "tasks" | "journal" | "study" | "graph") => boolean;
};

export function shortcutAvailability(gates: ShortcutGates) {
  const { screen, placeShown } = gates;
  return {
    home: true,
    search: true,
    inbox: true,
    ask: gates.canAsk,
    newPage: gates.canCreate,
    // Scheduled meetings (#953): only while switched on.
    meetings: gates.meetings,
    // The library (#329): only with a space shown as a library.
    library: gates.library,
    // Hidden by the workspace (#564) – while open, it stays.
    tasks: placeShown("tasks") || screen === "tasks",
    journal: placeShown("journal"),
    study: (gates.flashcards && placeShown("study")) || screen === "study",
    graph: placeShown("graph") || screen === "graph",
    // The template gallery makes pages: for who can create them.
    templates: gates.canCreate,
    settings: true,
  } satisfies Record<ShortcutAction, boolean>;
}
