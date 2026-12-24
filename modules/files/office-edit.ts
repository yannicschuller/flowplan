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
} satisfies Record<OfficeFormat, Record<OfficeKind, OfficeExtension>>;
export const newOfficeExtension = (format: OfficeFormat, kind: OfficeKind): OfficeExtension => NEW[format][kind];
// What can be made new: only what the office server can also edit.
export const newOfficeKinds = (offer: OfficeOffer | null | undefined) => (offer ? OFFICE_KINDS.filter((kind) => offer.edit.includes(newOfficeExtension(offer.newFormat, kind))) : []);

// The page with the editor (src/routes/office.$id.tsx).
export const officePageUrl = (fileId: string) => `/office/${fileId}`;
