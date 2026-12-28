// Editing office files (#1664) – what browser and server share: which files
// an office server is asked to open, what an empty one is made of, and the
// address of the page that shows the editor. The server's side is
// lib/office-server.ts (the office server's address and what it can do),
// lib/office-sessions.ts (who may open what) and lib/wopi.ts (the protocol
// the office server speaks with Flowplan).
import { extensionOf } from "./file-kinds";

const OOXML = "application/vnd.openxmlformats-officedocument";
const ODF = "application/vnd.oasis.opendocument";
// Word, Excel, PowerPoint and OpenDocument. What an office server really
// opens is what it says itself (its discovery); never anything else.
export const OFFICE_MIMES = {
  docx: `${OOXML}.wordprocessingml.document`,
  docm: "application/vnd.ms-word.document.macroenabled.12",
  doc: "application/msword",
  odt: `${ODF}.text`,
  xlsx: `${OOXML}.spreadsheetml.sheet`,
  xlsm: "application/vnd.ms-excel.sheet.macroenabled.12",
  xls: "application/vnd.ms-excel",
  ods: `${ODF}.spreadsheet`,
  pptx: `${OOXML}.presentationml.presentation`,
  pptm: "application/vnd.ms-powerpoint.presentation.macroenabled.12",
  ppt: "application/vnd.ms-powerpoint",
  odp: `${ODF}.presentation`,
} as const;
export type OfficeExtension = keyof typeof OFFICE_MIMES;
export const isOfficeExtension = (value: string): value is OfficeExtension => Object.hasOwn(OFFICE_MIMES, value);

// What people see of the office server: the extensions it edits and those it
// only shows, and what a new file is made as. Never its address.
// `own`: no office server, Flowplan's own editors open them (components/office/).
export type OfficeOffer = { edit: OfficeExtension[]; view: OfficeExtension[]; newFormat: OfficeFormat; own?: true };
export type OfficeMode = "edit" | "view";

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
export const OFFICE_FORMATS = ["ooxml", "odf"] as const;
export type OfficeFormat = (typeof OFFICE_FORMATS)[number];
const NEW: Record<OfficeFormat, Record<OfficeKind, OfficeExtension>> = {
  ooxml: { document: "docx", sheet: "xlsx", slides: "pptx" },
  odf: { document: "odt", sheet: "ods", slides: "odp" },
};
export const newOfficeExtension = (format: OfficeFormat, kind: OfficeKind) => NEW[format][kind];
// What can be made new: only what the office server can also edit.
export const newOfficeKinds = (offer: OfficeOffer | null | undefined) => (offer ? OFFICE_KINDS.filter((kind) => offer.edit.includes(newOfficeExtension(offer.newFormat, kind))) : []);

// What a new file starts with instead of nothing (lib/office-start/), made
// as Microsoft's formats. The first ones are the most common.
export const OFFICE_STARTS = { document: ["letter", "minutes", "quote"], sheet: ["budget", "timesheet", "invoice"], slides: ["pitch", "status"] } as const satisfies Record<OfficeKind, readonly string[]>;
export type OfficeStart = (typeof OFFICE_STARTS)[OfficeKind][number];
export const OFFICE_START_IDS = Object.values(OFFICE_STARTS).flat() as [OfficeStart, ...OfficeStart[]];
export const officeStarts = (kind: OfficeKind): readonly OfficeStart[] => OFFICE_STARTS[kind];

// Flowplan's own editors: Microsoft's formats without macros.
const OWN: Partial<Record<OfficeExtension, OfficeKind>> = { docx: "document", xlsx: "sheet", pptx: "slides" };
export const OWN_OFFICE_OFFER: OfficeOffer = { edit: Object.keys(OWN) as OfficeExtension[], view: [], newFormat: "ooxml", own: true };
export const ownOfficeEdits = (extension: string) => Object.hasOwn(OWN, extension);
export const officeKindOf = (extension: string): OfficeKind | null => OWN[extension as OfficeExtension] ?? null;
// Larger ones are only shown: the browser holds all of it in memory.
export const OWN_OFFICE_MAX_BYTES = 40 * 1024 * 1024;
// Where the app shows them (components/office/office-screen.tsx).
export const officeHash = (fileId: string) => `#office/${fileId}`;
export const parseOfficeHash = (hash: string) => /^#?office\/([0-9a-f-]{36})$/i.exec(hash)?.[1].toLowerCase() ?? null;

// The page with the editor (app/office/[id]/page.tsx).
export const officePageUrl = (fileId: string) => `/office/${fileId}`;
// The same with the place it is opened from ("#page=…"), for a window that
// cannot close: the phone apps show the page in the window Flowplan is in,
// and closing goes back there (#1891). The time makes every address a new
// one: a window told to show the address it was last told does nothing.
export const officePageFrom = (fileId: string, place: string, now = Date.now()) => `${officePageUrl(fileId)}#${new URLSearchParams({ from: place, at: now.toString(36) })}`;
// Where closing goes then: always an address of the workspace itself.
export const officeWayBack = (hash: string) => {
  const from = new URLSearchParams(hash.replace(/^#/, "")).get("from");
  return from?.startsWith("#") ? `/${from}` : "/";
};
