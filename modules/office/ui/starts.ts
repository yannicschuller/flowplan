// What a new office file can start with, by name (modules/office/office-start/).
"use client";
import { useT } from "@/modules/i18n/ui/i18n";
import { type OfficeKind, type OfficeStart, officeStarts } from "@/modules/files/office-edit";
import type { OfficeOffer } from "@/modules/shared/office-formats";

// The empty file comes first and is the default; nothing to choose where
// another office server makes its files in OpenDocument's formats.
export function useOfficeStarts(offer: OfficeOffer | null | undefined) {
  const t = useT();
  const names = {
    letter: t("Brief", "Letter"),
    minutes: t("Protokoll", "Meeting minutes"),
    quote: t("Angebot", "Price quote"),
    budget: t("Budget", "Budget"),
    timesheet: t("Zeiterfassung", "Timesheet"),
    invoice: t("Rechnung", "Invoice"),
    pitch: t("Pitch", "Pitch"),
    status: t("Statusbericht", "Status report"),
  } satisfies Record<OfficeStart, string>;
  return (kind: OfficeKind): { id: OfficeStart | null; name: string }[] => (offer?.newFormat === "ooxml" ? [{ id: null, name: t("Leer", "Blank") }, ...officeStarts(kind).map((id) => ({ id, name: names[id] }))] : []);
}
