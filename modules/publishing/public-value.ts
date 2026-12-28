// A property's value as text on a page read without the app (published
// pages, their embedded databases, templates): modules/database-model/cell-label.ts in the
// visitor's language and clock, times in UTC – every visitor reads the same.
// A checkbox says yes or no: there is no box to look at.
import { cellLabel, type CellLabelContext } from "@/modules/database-model/cell-label";
import type { Field } from "@/modules/shared/types";

export type PublicReader = Pick<CellLabelContext, "fields" | "sprints" | "hours" | "tag"> & { t: (de: string, en: string) => string };
export function publicText(field: Field, value: Parameters<typeof cellLabel>[1], reader: PublicReader): string {
  const { t } = reader;
  if (field.type === "checkbox") return value === true ? t("Ja", "Yes") : t("Nein", "No");
  return cellLabel(field, value, { ...reader, zone: "UTC" });
}
