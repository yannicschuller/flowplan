"use client";
import { useT } from "./i18n";
import { Select } from "./select";
import { useState } from "react";
import {
  orderRecordFields,
  recordOpenLabels,
  recordOpenModes,
  type RecordLayout,
  type RecordOpenMode,
} from "@/lib/record-layout";
import type { Field } from "@/lib/types";

// Layout of all record pages of a database, changed by editors.
export function RecordLayoutEditor({
  layout,
  fields,
  save,
}: {
  layout: RecordLayout;
  fields: Field[];
  // Nothing comes back when it failed (the reason is already shown).
  save: (layout: RecordLayout) => Promise<unknown>;
}) {
  const t = useT();
  // The choice being saved, over the stored layout it was made on: it shows
  // until the stored one changes, or saving failed.
  const [choice, setChoice] = useState<{ layout: RecordLayout; over: string } | null>(null),
    [busy, setBusy] = useState(false);
  const stored = JSON.stringify(layout);
  if (choice && !busy && choice.over !== stored) setChoice(null);
  const draft = choice?.layout ?? layout;
  async function change(next: RecordLayout) {
    // The order and the sections (#646) are changed on the properties
    // themselves (components/record-property-order.tsx): the current ones
    // are kept.
    const { order: _order, sections: _sections, ...rest } = next;
    next = { ...rest, ...(layout.order && { order: layout.order }), ...(layout.sections && { sections: layout.sections }) };
    setChoice({ layout: next, over: stored });
    setBusy(true);
    const saved = await save(next);
    if (!saved) setChoice(null);
    setBusy(false);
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
          onChange={(e) =>
            void change({ ...draft, open: e.target.value as RecordOpenMode })
          }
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
          onChange={(e) =>
            void change({
              ...draft,
              properties: e.target.value as RecordLayout["properties"],
            })
          }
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
          onChange={(e) =>
            void change({
              ...draft,
              subpages: e.target.value as RecordLayout["subpages"],
            })
          }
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
            void change({ ...draft, hideEmpty: e.target.checked })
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
            void change(e.target.checked ? { ...rest, card: "contact" } : rest);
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
                void change({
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
