// The whiteboard's right-docked panels (#722): the frames panel, the shape
// and rack libraries and planning poker all sit at the board's right edge
// with the same width, so only one is open at a time – opening one closes
// the others.
export type RightDock = "frames" | "library" | "racks" | "poker";

// Which diagram panels (components/whiteboard/board-context.tsx) dock at
// the right edge; the others are dialogs or sheets.
export function diagramDock(kind: string | null | undefined): RightDock | null {
  return kind === "library" || kind === "racks" ? kind : null;
}

// The docks open before and now: the one that just opened, which stays
// while the others close – or null when nothing new opened (a dock closed,
// or nothing changed). Of several opened at once the last in `now` wins.
export function dockToKeep(before: readonly RightDock[], now: readonly RightDock[]): RightDock | null {
  const opened = now.filter((dock) => !before.includes(dock));
  if (!opened.length || now.length < 2) return null;
  return opened[opened.length - 1];
}
