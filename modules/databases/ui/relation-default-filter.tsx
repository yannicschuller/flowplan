"use client";
// "Filter beim Auswählen" in the settings of a relation (#1709,
// modules/database-model/relation-default-filter.ts): the picker's own filter bar (#1694), its
// conditions kept with the property. Nothing is asked of the server here
// but the records a condition on a relation can name.
import { useId } from "react";
import { useT } from "@/modules/i18n/ui/i18n";
import { RelationFilterBar } from "./relation-filter-bar";
import { draftPickerFilter, type PickerFilter } from "@/modules/database-model/relation-default-filter";
import { EMPTY_PERSONAL } from "@/modules/database-model/personal-filters";
import { relationFilterFields } from "@/modules/database-model/relation-matching-schema";
import type { Field, User } from "@/modules/shared/types";

export function RelationDefaultFilter({
  field,
  fields,
  members,
  onChange,
}: {
  field: Field;
  // The linked database's properties, as this person sees them.
  fields: Field[] | undefined;
  members: Pick<User, "id" | "name">[];
  // Also with conditions still without a value: they are left out on saving.
  onChange: (filter: PickerFilter) => void;
}) {
  const t = useT();
  const hint = useId();
  const offered = relationFilterFields(fields);
  if (!field.relationPage || !offered.length) return null;
  return (
    <div className="relation-default-filter mb-4.5 flex flex-col gap-1" role="group" aria-label={t("Filter beim Auswählen", "Filter when choosing")} aria-describedby={hint}>
      <span className="font-medium">{t("Filter beim Auswählen", "Filter when choosing")}</span>
      <RelationFilterBar
        key={field.relationPage}
        name={field.name || t("Relation", "Relation")}
        source={{ pageId: field.relationPage, fields: offered }}
        group={field.pickerFilter ?? EMPTY_PERSONAL}
        onChange={(next) => onChange(draftPickerFilter(next))}
        members={members}
      />
      <small id={hint} className="muted">
        {t(
          "Damit öffnet sich die Auswahl der Einträge. Beim Auswählen lässt sich der Filter ändern oder entfernen; andere Einträge bleiben verknüpfbar.",
          "The record picker opens with it. The filter can be changed or removed while choosing; other records can still be linked.",
        )}
      </small>
    </div>
  );
}
