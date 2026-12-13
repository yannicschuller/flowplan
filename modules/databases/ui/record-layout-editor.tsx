"use client";
import type { Hosts } from "@/modules/ui/host-slots";
import { useDatabaseAction } from "./database-action";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { useState } from "react";
import {
  orderRecordFields,
  recordOpenLabels,
  recordOpenModes,
  type RecordLayout,
  recordPropertiesPlaces,
  recordSubPagesPlaces,
} from "@/modules/database-model/record-layout";
import type { Field } from "@/modules/shared/types";

// Layout of all record pages of a database, changed by editors.
export function RecordLayoutEditor({
  layout,
  fields,
  save,
}: {
  layout: RecordLayout;
  fields: Field[];
  save: (layout: RecordLayout) => ReturnType<Parameters<Hosts["databaseView"]["default"]>[0]["mutate"]>;
}) {
  const t = useT();
  const [draft, setDraft] = useState(layout);
  const { busy, run } = useDatabaseAction();
  async function change(next: RecordLayout) {
    // The order and the sections (#646) are changed on the properties
    // themselves (modules/databases/ui/record-property-order.tsx): the current ones
    // are kept.
    const { order: _order, sections: _sections, ...rest } = next;
    next = { ...rest, ...(layout.order && { order: layout.order }), ...(layout.sections && { sections: layout.sections }) };
    const result = await run(() => {
      setDraft(next);
      return save(next);
    });
    if (result === null || result === false) setDraft(draft);
  }
  return (
    <div
      className="record-layout"
      role="group"
      aria-label={t("Layout der Einträge", "Record layout")}
    >
      <p className="muted">{t("Gilt für alle Einträge dieser Datenbank.", "Applies to all records of this database.")}</p>
      <p className="muted">
        {t(
          "Abschnitte fügst du unter den Eigenschaften hinzu, solange diese Einstellungen offen sind.",
          "Add sections below the properties while these settings are open.",
        )}
      </p>
      <label>
        {t("Einträge öffnen als", "Open records as")}
        <Select
          value={draft.open}
          disabled={busy}
          onChange={(e) => {
            const open = recordOpenModes.find((item) => item === e.target.value);
            if (open) return change({ ...draft, open });
          }}
        >
          {recordOpenModes.map((mode) => (
            <option key={mode} value={mode}>
              {t(recordOpenLabels[mode])}
            </option>
          ))}
        </Select>
      </label>
      <label>
        {t("Position der Eigenschaften", "Position of properties")}
        <Select
          value={draft.properties}
          disabled={busy}
          onChange={(e) => {
            const properties = recordPropertiesPlaces.find((item) => item === e.target.value);
            if (properties) return change({ ...draft, properties });
          }}
        >
          <option value="top">{t("Über dem Text", "Above the text")}</option>
          <option value="side">{t("Rechts neben dem Text", "Right of the text")}</option>
        </Select>
      </label>
      {draft.properties === "side" && (
        // #1070: where the column has no room, the properties stay above.
        <p className="muted">
          {t(
            "Auf breiten Bildschirmen als Spalte, die du einklappen kannst; in schmalen Fenstern, auf dem Handy, in der Seitenleiste und beim Drucken über dem Text.",
            "On wide screens as a column you can collapse; in narrow windows, on phones, in the side panel and when printing above the text.",
          )}
        </p>
      )}
      <label>
        {t("Position der Unterseiten", "Position of sub-pages")}
        <Select
          value={draft.subpages || "bottom"}
          disabled={busy}
          onChange={(e) => {
            const subpages = recordSubPagesPlaces.find((item) => item === e.target.value);
            if (subpages) return change({ ...draft, subpages });
          }}
        >
          <option value="bottom">{t("Unter dem Inhalt", "Below the content")}</option>
          <option value="top">{t("Über dem Inhalt", "Above the content")}</option>
        </Select>
      </label>
      <label className="checkbox-label">
        <input
          type="checkbox"
          checked={draft.hideEmpty}
          disabled={busy}
          onChange={(e) =>
            change({ ...draft, hideEmpty: e.target.checked })
          }
        />
        {t("Leere Eigenschaften einklappen", "Collapse empty properties")}
      </label>
      <label className="checkbox-label">
        <input
          type="checkbox"
          checked={draft.card === "contact"}
          disabled={busy}
          onChange={(e) => {
            const { card: _card, ...rest } = draft;
            return change(e.target.checked ? { ...rest, card: "contact" } : rest);
          }}
        />
        {t("Kontaktkarte oben (Kontakte-Datenbank)", "Contact card on top (contacts database)")}
      </label>
      <fieldset>
        <legend>{t("Sichtbare Eigenschaften", "Visible properties")}</legend>
        {orderRecordFields(fields, layout.order).slice(1).map((f) => (
          <label className="checkbox-label" key={f.id}>
            <input
              type="checkbox"
              checked={!draft.hidden.includes(f.id)}
              disabled={busy}
              onChange={(e) =>
                change({
                  ...draft,
                  hidden: e.target.checked
                    ? draft.hidden.filter((id) => id !== f.id)
                    : [...draft.hidden, f.id],
                })
              }
            />
            {f.name}
          </label>
        ))}
      </fieldset>
    </div>
  );
}
