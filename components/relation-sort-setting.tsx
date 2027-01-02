"use client";
// "Reihenfolge" in the settings of a relation (#2137, lib/relation-sort.ts):
// by which property of the linked database its picker and its cells sort.
import { useId } from "react";
import { useT } from "./i18n";
import { Select } from "./select";
import { relationSortFields, usableSort, type PickerSort } from "@/lib/relation-sort";
import type { Field } from "@/lib/types";

export function RelationSortSetting({
  field,
  fields,
  onChange,
}: {
  field: Field;
  // The linked database's properties, as this person sees them.
  fields: Field[] | undefined;
  onChange: (sort: PickerSort | undefined) => void;
}) {
  const t = useT();
  const hint = useId();
  const offered = relationSortFields(fields);
  if (!field.relationPage || !offered.length) return null;
  const sort = usableSort(field.pickerSort, fields);
  return (
    <div className="relation-sort-setting" role="group" aria-label={t("Reihenfolge", "Order")} aria-describedby={hint}>
      <span className="relation-default-filter-title">{t("Reihenfolge", "Order")}</span>
      <div className="relation-sort-row">
        <Select
          aria-label={t("Reihenfolge nach", "Order by")}
          value={sort?.field ?? ""}
          onChange={(e) => onChange(e.target.value ? { field: e.target.value, direction: sort?.direction ?? "asc" } : undefined)}
        >
          <option value="">{t("Wie angelegt und verknüpft", "As created and linked")}</option>
          {offered.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </Select>
        {sort && (
          <Select aria-label={t("Richtung", "Direction")} value={sort.direction} onChange={(e) => onChange({ field: sort.field, direction: e.target.value as PickerSort["direction"] })}>
            <option value="asc">{t("Aufsteigend", "Ascending")}</option>
            <option value="desc">{t("Absteigend", "Descending")}</option>
          </Select>
        )}
      </div>
      <small id={hint} className="muted">
        {t("Gilt für die Auswahl und für die verknüpften Einträge in der Zelle.", "Applies to the record picker and to the linked records in the cell.")}
      </small>
    </div>
  );
}
