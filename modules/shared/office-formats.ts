// The office files (#1664) an office server is asked to open and what a new one
// is made as. Data only, so the instance settings and the bootstrap types can
// name them; what is done with them is in modules/files/office-edit.ts.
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
// `own`: no office server, K-Note's own editors open them (modules/office/ui/).
export type OfficeOffer = { edit: OfficeExtension[]; view: OfficeExtension[]; newFormat: OfficeFormat; own?: true };
export const OFFICE_FORMATS = ["ooxml", "odf"] as const;
export type OfficeFormat = (typeof OFFICE_FORMATS)[number];
