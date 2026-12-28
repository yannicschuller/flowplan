// Editing office files (#1664) – what browser and server share: which files
// an office server is asked to open, what an empty one is made of, and the
// address of the page that shows the editor. The server's side is
// modules/office/office-server.ts (the office server's address and what it can do),
// modules/office/office-sessions.ts (who may open what) and modules/office/wopi.ts (the protocol
// the office server speaks with Flowplan).
import { isOfficeExtension, type OfficeExtension, type OfficeFormat, type OfficeOffer } from "@/modules/shared/office-formats";
import { extensionOf } from "./file-kinds";

export const OFFICE_MODES = ["edit", "view"] as const;
export type OfficeMode = (typeof OFFICE_MODES)[number];

// Whether the office server edits a file of this name, only shows it, or
// does not know it. `may`: the person may change the file.
export function officeModeFor(offer: OfficeOffer | null | undefined, name: string, may = true): OfficeMode | null {
  const extension = extensionOf(name);
  if (!offer || !isOfficeExtension(extension)) return null;
  if (may && offer.edit.includes(extension)) return "edit";
  return offer.edit.includes(extension) || offer.view.includes(extension) ? "view" : null;
}

// New files in a folder.
export const OFFICE_KINDS = ["document", "sheet", "slides"] as const;
export type OfficeKind = (typeof OFFICE_KINDS)[number];
const NEW = {
  ooxml: { document: "docx", sheet: "xlsx", slides: "pptx" },
  odf: { document: "odt", sheet: "ods", slides: "odp" },
} as const satisfies Record<OfficeFormat, Record<OfficeKind, OfficeExtension>>;
export type NewOfficeExtension = (typeof NEW)[OfficeFormat][OfficeKind];
export const newOfficeExtension = (format: OfficeFormat, kind: OfficeKind): NewOfficeExtension => NEW[format][kind];
// What can be made new: only what the office server can also edit.
export const newOfficeKinds = (offer: OfficeOffer | null | undefined) => (offer ? OFFICE_KINDS.filter((kind) => offer.edit.includes(newOfficeExtension(offer.newFormat, kind))) : []);

// What a new file starts with instead of nothing (modules/office/office-start/), made
// as Microsoft's formats. The first ones are the most common.
export const OFFICE_STARTS = { document: ["letter", "minutes", "quote"], sheet: ["budget", "timesheet", "invoice"], slides: ["pitch", "status"] } as const satisfies Record<OfficeKind, readonly string[]>;
export type OfficeStart = (typeof OFFICE_STARTS)[OfficeKind][number];
export const OFFICE_START_IDS = Object.values(OFFICE_STARTS).flat();
export const officeStarts = (kind: OfficeKind): readonly OfficeStart[] => OFFICE_STARTS[kind];

// Flowplan's own editors: Microsoft's formats without macros.
const OWN = new Map<OfficeExtension, OfficeKind>([["docx", "document"], ["xlsx", "sheet"], ["pptx", "slides"]]);
export const OWN_OFFICE_OFFER: OfficeOffer = { edit: [...OWN.keys()], view: [], newFormat: "ooxml", own: true };
export const ownOfficeEdits = (extension: string) => isOfficeExtension(extension) && OWN.has(extension);
export const officeKindOf = (extension: string): OfficeKind | null => (isOfficeExtension(extension) && OWN.get(extension)) || null;
// Larger ones are only shown: the browser holds all of it in memory.
export const OWN_OFFICE_MAX_BYTES = 40 * 1024 * 1024;
// Where the app shows them (modules/office/ui/office-screen.tsx).
export const officeHash = (fileId: string) => `#office/${fileId}`;
export const parseOfficeHash = (hash: string) => /^#?office\/([0-9a-f-]{36})$/i.exec(hash)?.[1].toLowerCase() ?? null;

// The page with the editor (src/routes/office.$id.tsx).
export const officePageUrl = (fileId: string) => `/office/${fileId}`;
