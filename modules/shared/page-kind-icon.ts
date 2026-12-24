// The icon a new page starts with when none is chosen: by its kind. The
// server's createPage (modules/workspaces/seed.ts) and a page made offline
// (modules/offline/offline-create.ts, sent with its create) use it alike.
export const pageKindIcon = (kind: string) =>
  kind === "whiteboard" ? "whiteboard" : kind === "journal" ? "journal" : kind === "dashboard" ? "dashboard" : kind === "notebook" ? "notebook" : kind === "workflow" ? "workflow" : kind === "folder" ? "folder" : "file";

// Icon names of modules/ui/ui/ui.tsx PageIcon that stand for "no own icon":
// new pages get their kind's name (modules/workspaces/seed.ts), databases "file".
const KIND_DEFAULTS = new Map(Object.entries({
  document: "file",
  database: "table",
  whiteboard: "whiteboard",
  journal: "journal",
  dashboard: "dashboard",
  notebook: "notebook",
  workflow: "workflow",
  folder: "folder",
  record: "record",
  row: "record",
}));
const GENERIC = new Set(["", "file", "table", "whiteboard", "journal", "dashboard", "notebook", "workflow", "record"]);

// The icon to draw for a page or record of `kind` whose stored icon is `icon`.
export function shownPageIcon(icon: string | null | undefined, kind?: string | null): string {
  const own = (icon || "").trim();
  const fallback = KIND_DEFAULTS.get(kind || "document") || "file";
  return !own || GENERIC.has(own) ? fallback : own;
}
// Whether the target has an icon of its own (not just its kind's).
export const hasOwnIcon = (icon: string | null | undefined) => !GENERIC.has((icon || "").trim());
