// What a new office file can start with: made in code like the empty ones
// (lib/office-blank.ts), in German or English. Everything to fill in stands
// in [brackets]; the numbers in the budget and the invoice are examples.
import { packed } from "../office-blank";
import type { OfficeStart } from "../office-edit";
import { letter, minutes, quote } from "./document";
import { budget, invoice, timesheet } from "./sheet";
import { pitch, status } from "./slides";

// `t(german, english)`.
export type Words = (de: string, en: string) => string;
export function startedOfficeFile(start: OfficeStart, german: boolean, today = new Date()): Buffer {
  const t: Words = (de, en) => (german ? de : en);
  switch (start) {
    case "letter":
      return packed("docx", letter(t));
    case "minutes":
      return packed("docx", minutes(t));
    case "quote":
      return packed("docx", quote(t));
    case "budget":
      return packed("xlsx", budget(t, today));
    case "timesheet":
      return packed("xlsx", timesheet(t, today));
    case "invoice":
      return packed("xlsx", invoice(t, today));
    case "pitch":
      return packed("pptx", pitch(t));
    case "status":
      return packed("pptx", status(t));
  }
}
