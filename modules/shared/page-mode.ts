import { z } from "zod";

// "Seiten öffnen zum" (#938): whether documents and records open for editing
// (the default, as before #938) or for reading (components: the reading
// mode of modules/document-model/read-mode.ts – the text without editing, handles or block
// menus). Four steps decide, in this order:
//   1. the person's own switch of that page or record on this device (the
//      reading mode button, Mod+Alt+E; modules/document-model/read-mode.ts keeps "read" and
//      "edit"),
//   2. the space's default (spaces.page_mode, set by who manages the space:
//      NULL = "as in the personal settings", or 'read' / 'edit'),
//   3. the person's setting under Appearance (users.page_mode: NULL = the
//      default "edit", or 'read'), delivered with the bootstrap,
//   4. editing.
// A page or record the person has just created in this tab (or made
// offline on this device) opens for editing whatever the defaults say
// (modules/document-model/page-mode-client.ts; only their own switch beats that), so a new
// page in a wiki space does not start read-only. Who may not edit (read-only rights,
// a locked page, a kind switched off …) reads as before: the mode only
// matters where editing is possible.
export const PAGE_MODES = ["edit", "read"] as const;
export type PageMode = (typeof PAGE_MODES)[number];
export const DEFAULT_PAGE_MODE: PageMode = "edit";
export const pageModeSchema = z.enum(PAGE_MODES);

// What a stored or delivered value means: anything unknown is editing.
export function pageModeOf(value: z.JSONType | undefined): PageMode {
  return value === "read" ? "read" : DEFAULT_PAGE_MODE;
}

// A space's choice: "personal" (stored as NULL) leaves it to each person.
export const SPACE_PAGE_MODES = ["personal", "read", "edit"] as const;
export type SpacePageMode = (typeof SPACE_PAGE_MODES)[number];
export const spacePageModeSchema = z.enum(SPACE_PAGE_MODES);
// The stored value of a space (null: as in the personal settings).
export function spacePageModeOf(value: z.JSONType | undefined): PageMode | null {
  return value === "read" || value === "edit" ? value : null;
}
// The column's value for a choice.
export function spacePageModeColumn(mode: SpacePageMode): PageMode | null {
  return mode === "personal" ? null : mode;
}

// The mode a page or record opens in (see the top of this file).
export function resolvePageMode(input: {
  explicit?: PageMode | null;
  space?: PageMode | null;
  personal?: PageMode | null;
  justCreated?: boolean;
}): PageMode {
  if (input.explicit) return input.explicit;
  if (input.justCreated) return "edit";
  return input.space ?? input.personal ?? DEFAULT_PAGE_MODE;
}
