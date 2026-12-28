// What a new office file can start with: made in code like the empty ones
// (modules/office/office-blank.ts), in the language of the person (./words.ts).
// Everything to fill in stands in [brackets]; the numbers in the budget and the invoice are examples.
import { packed } from "../office-blank";
import type { Locale } from "@/modules/i18n/i18n";
import type { OfficeStart } from "@/modules/files/office-edit";
import { letter, minutes, quote } from "./document";
import { budget, invoice, timesheet } from "./sheet";
import { pitch, status } from "./slides";
import { wordsOf } from "./words";

// `today`: its day in UTC is the one that counts.
export function startedOfficeFile(start: OfficeStart, locale: Locale, today = new Date()): Buffer {
  const word = wordsOf(locale);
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
