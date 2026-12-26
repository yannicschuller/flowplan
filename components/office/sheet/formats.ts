// A table in other formats: the open sheet as CSV, the workbook as
// OpenDocument, and all visible sheets as pages for a PDF.
import type { OfficeFormats } from "../types";
import type { SheetView } from "./view";

export const sheetFormats = (view: SheetView, file: () => Promise<Blob>): OfficeFormats => ({
  pdf: async (name) => ({ print: (await import("./print")).printBook(view, name) }),
  csv: async () => ({ file: new Blob([(await import("./csv")).sheetCsv(view)], { type: "text/csv;charset=utf-8" }), extension: "csv" }),
  ods: async () => (await import("./ods")).bookOds(view, file),
});
