// What a new office file can start with: made in code like the empty ones
// (lib/office-blank.ts), in German or English. Everything to fill in stands
// in [brackets]; the numbers in the budget and the invoice are examples.
import { packed } from "../office-blank";
import type { OfficeStart } from "../office-edit";
import { letter, minutes, quote } from "./document";
import { budget, invoice, timesheet } from "./sheet";
import { pitch, status } from "./slides";

// `today`: its day in UTC is the one that counts.
// `word(german, english)`.
export type Words = (de: string, en: string) => string;
export function startedOfficeFile(start: OfficeStart, german: boolean, today = new Date()): Buffer {
  const word: Words = (de, en) => (german ? de : en);
  switch (start) {
    case "letter":
      return packed("docx", letter(word));
    case "minutes":
      return packed("docx", minutes(word));
    case "quote":
      return packed("docx", quote(word));
    case "budget":
      return packed("xlsx", budget(word, today));
    case "timesheet":
      return packed("xlsx", timesheet(word, today));
    case "invoice":
      return packed("xlsx", invoice(word, today));
    case "pitch":
      return packed("pptx", pitch(word));
    case "status":
      return packed("pptx", status(word));
  }
}
