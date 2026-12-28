"use client";
// "Vokabular" in a database's "…" menu (#1799, modules/document-model/vocabulary.ts): the
// switch that marks its records' titles and aliases in the workspace, and
// how the marks look. Everything is saved right away.
import { useState } from "react";
import { aliasField } from "@/modules/shared/aliases";
import { mentionColorCandidates } from "@/modules/document-model/mention-colors";
import { OPTION_COLORS } from "@/modules/shared/option-colors";
import type { Field } from "@/modules/shared/types";
import { VOCABULARY_STYLES, vocabularyClass, vocabularyColorField, type VocabularySettings, type VocabularyStyle } from "@/modules/document-model/vocabulary";
import { colorLabel } from "@/modules/document-model/ui/color-label";
import { useT } from "@/modules/i18n/ui/i18n";
import { ColorSwatch } from "@/modules/ui/ui/color-swatch";
import { Select } from "@/modules/ui/ui/select";
import { reportError } from "@/modules/ui/ui/ui";
import { SwitchRow } from "@/modules/settings-kit/ui/settings-ui";
import { refreshVocabulary } from "./vocabulary-store";

export function DatabaseVocabulary({
  fields,
  vocabulary,
  editable,
  save,
}: {
  fields: Field[];
  vocabulary: VocabularySettings | undefined;
  editable: boolean;
  save: (patch: { vocabulary: VocabularySettings | null }) => Promise<boolean>;
}) {
  const t = useT();
  // What was chosen until the database comes back with it.
  const [draft, setDraft] = useState<{ base: VocabularySettings | undefined; next: VocabularySettings | null } | null>(null);
  const now = draft && draft.base === vocabulary ? (draft.next ?? undefined) : vocabulary;
  const change = async (next: VocabularySettings | null) => {
    setDraft({ base: vocabulary, next });
    if (await save({ vocabulary: next })) refreshVocabulary().catch(reportError);
    else setDraft(null);
  };
  const styles = {
    background: t("Hintergrund", "Background"),
    solid: t("Durchgezogene Linie", "Solid line"),
    dashed: t("Gestrichelte Linie", "Dashed line"),
    dotted: t("Gepunktete Linie", "Dotted line"),
    wavy: t("Wellenlinie", "Wavy line"),
  } satisfies Record<VocabularyStyle, string>;
  const candidates = mentionColorCandidates(fields);
  const colorField = vocabularyColorField(fields, now);
  return (
    <div className="display-grid gap-4">
      <SwitchRow
        label={t("Diese Datenbank ist ein Vokabular", "This database is a vocabulary")}
        description={
          aliasField(fields)
            ? t(
                "Titel und Aliasse der Einträge werden im ganzen Arbeitsbereich markiert. Beim Überfahren oder Antippen erscheint der Inhalt des Eintrags als Erklärung. Das sehen alle, die diese Datenbank lesen dürfen.",
                "The titles and aliases of the records are marked across the workspace. Hovering or tapping them shows the record's content as the explanation. Everyone who may read this database sees them.",
              )
            : t(
                "Die Titel der Einträge werden im ganzen Arbeitsbereich markiert. Beim Überfahren oder Antippen erscheint der Inhalt des Eintrags als Erklärung. Für Synonyme gibt es die Eigenschaft „Aliasse“. Das sehen alle, die diese Datenbank lesen dürfen.",
                "The titles of the records are marked across the workspace. Hovering or tapping them shows the record's content as the explanation. For synonyms, add the “Aliases” property. Everyone who may read this database sees them.",
              )
        }
        checked={!!now}
        disabled={!editable}
        onChange={(on) => { change(on ? { style: "dotted" } : null).catch(reportError); }}
      />
      {now && (
        <>
          <fieldset className="m-0 min-w-0 border-0 p-0" disabled={!editable}>
            <legend className="mb-2 p-0 text-md font-semibold">{t("Markierung", "Mark")}</legend>
            <div className="flex flex-wrap gap-2">
              {VOCABULARY_STYLES.map((style) => (
                <label
                  key={style}
                  data-active={now.style === style || undefined}
                  className="m-0 inline-flex cursor-pointer flex-row items-center gap-2 rounded-(--radius-sm) border border-border px-3 py-1.5 text-md data-active:border-ring"
                >
                  <input type="radio" name="vocabulary-style" className="m-0" checked={now.style === style} onChange={() => { change({ ...now, style }).catch(reportError); }} />
                  <span className={vocabularyClass(style, now.color)}>{styles[style]}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset className="m-0 min-w-0 border-0 p-0" disabled={!editable}>
            <legend className="mb-2 p-0 text-md font-semibold">{t("Farbe", "Colour")}</legend>
            <div className="flex flex-wrap gap-2.5" role="radiogroup" aria-label={t("Farbe", "Colour")}>
              {[undefined, ...OPTION_COLORS].map((color) => {
                const name = color ? colorLabel(color, t) : t("Ohne Farbe", "No colour");
                return (
                  <ColorSwatch
                    key={color ?? "none"}
                    color={color}
                    name={name}
                    checked={now.color === color}
                    onChoose={() => {
                      if (now.color !== color) change({ style: now.style, ...(!!now.colorField && { colorField: now.colorField }), ...(!!color && { color }) }).catch(reportError);
                    }}
                  />
                );
              })}
            </div>
          </fieldset>
          {candidates.length > 0 && (
            <label className="m-0 display-grid gap-1.5">
              {t("Farbe je Begriff nach", "Colour of each term by")}
              <Select
                disabled={!editable}
                value={colorField?.id ?? ""}
                onChange={(e) => {
                  const { colorField: _old, ...rest } = now;
                  change(e.target.value ? { ...rest, colorField: e.target.value } : rest).catch(reportError);
                }}
              >
                <option value="">{t("Alle in derselben Farbe", "All in the same colour")}</option>
                {candidates.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </Select>
            </label>
          )}
        </>
      )}
    </div>
  );
}
