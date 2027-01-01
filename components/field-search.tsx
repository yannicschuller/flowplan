"use client";
// "In Suche einbeziehen" in a property's settings (#1170): off leaves the
// property out of the view's search over all columns and out of the
// workspace search (Field.searchable false). Choosing it as the one column
// to search (#1171) still searches it.
import type { Field } from "@/lib/types";
import { useT } from "./i18n";
import { SettingsGroup, SettingsToggle } from "./settings-dialog";

export function FieldSearchEditor({ draft, disabled, onChange }: { draft: Field; disabled: boolean; onChange: (searchable: boolean) => void }) {
  const t = useT();
  // A button has nothing to find (#2087).
  if (draft.type === "button") return null;
  return (
    <SettingsGroup className="field-search" title={t("Suche", "Search||noun")}>
      <SettingsToggle
        role="switch"
        label={t("In Suche einbeziehen", "Include in search")}
        hint={t(
          "Aus: Die Suche über alle Spalten und die Suche im Arbeitsbereich lassen diese Eigenschaft aus. Als einzelne Spalte lässt sie sich weiter durchsuchen.",
          "Off: the search across all columns and the workspace search leave this property out. It can still be searched as the one column.",
        )}
        checked={draft.searchable !== false}
        disabled={disabled}
        onChange={onChange}
      />
    </SettingsGroup>
  );
}
