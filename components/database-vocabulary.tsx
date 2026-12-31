"use client";
// "Vokabular" in a database's "…" menu (#1799, lib/vocabulary.ts): the
// switch that marks its records' titles and aliases in the workspace, and
// how the marks look; and in which spaces they show (#1879). Everything is
// saved right away.
import { useContext, useState } from "react";
import { aliasField } from "@/lib/aliases";
import { mentionColorCandidates } from "@/lib/mention-colors";
import { OPTION_COLORS } from "@/lib/option-colors";
import type { Field } from "@/lib/types";
import { VOCABULARY_STYLES, vocabularyClass, vocabularyColorField, type ShownVocabularySettings, type VocabularySettings, type VocabularyStyle } from "@/lib/vocabulary";
import { childSpaces, rootSpaces, spaceDescendants } from "@/lib/subspace-tree";
import { colorLabel } from "./color-label";
import { DatabaseLabelsContext } from "./database-picker";
import { useT } from "./i18n";
import { focusKeys, tabStop } from "./choice-keys";
import { Select } from "./select";
import { SwitchRow } from "./settings-ui";
import { refreshVocabulary } from "./vocabulary-store";

export function DatabaseVocabulary({
  spaceId,
  fields,
  vocabulary,
  editable,
  save,
}: {
  // The database's own space: chosen first.
  spaceId: string;
  fields: Field[];
  vocabulary: ShownVocabularySettings | undefined;
  editable: boolean;
  save: (patch: Record<string, unknown>) => Promise<boolean>;
}) {
  const t = useT();
  // What was chosen until the database comes back with it.
  const [draft, setDraft] = useState<{ base: ShownVocabularySettings | undefined; next: ShownVocabularySettings | null } | null>(null);
  const now = draft && draft.base === vocabulary ? (draft.next ?? undefined) : vocabulary;
  const change = async (next: ShownVocabularySettings | null) => {
    setDraft({ base: vocabulary, next });
    let sent: VocabularySettings | null = null;
    if (next) {
      const { otherSpaces: _told, ...settings } = next;
      sent = settings;
    }
    if (await save({ vocabulary: sent })) void refreshVocabulary();
    else setDraft(null);
  };
  const styles: Record<VocabularyStyle, string> = {
    background: t("Hintergrund", "Background"),
    solid: t("Durchgezogene Linie", "Solid line"),
    dashed: t("Gestrichelte Linie", "Dashed line"),
    dotted: t("Gepunktete Linie", "Dotted line"),
    wavy: t("Wellenlinie", "Wavy line"),
  };
  const candidates = mentionColorCandidates(fields);
  const colorField = vocabularyColorField(fields, now);
  return (
    <div className="vocabulary-settings">
      <SwitchRow
        label={t("Diese Datenbank ist ein Vokabular", "This database is a vocabulary")}
        description={
          aliasField(fields)
            ? t(
                "Titel und Aliasse der Einträge werden markiert, wo sie in Texten stehen. Beim Überfahren oder Antippen erscheint der Inhalt des Eintrags als Erklärung. Das sehen alle, die diese Datenbank lesen dürfen.",
                "The titles and aliases of the records are marked wherever they stand in texts. Hovering or tapping them shows the record's content as the explanation. Everyone who may read this database sees them.",
              )
            : t(
                "Die Titel der Einträge werden markiert, wo sie in Texten stehen. Beim Überfahren oder Antippen erscheint der Inhalt des Eintrags als Erklärung. Für Synonyme gibt es die Eigenschaft „Aliasse“. Das sehen alle, die diese Datenbank lesen dürfen.",
                "The titles of the records are marked wherever they stand in texts. Hovering or tapping them shows the record's content as the explanation. For synonyms, add the “Aliases” property. Everyone who may read this database sees them.",
              )
        }
        checked={!!now}
        disabled={!editable}
        onChange={(on) => void change(on ? { style: "dotted" } : null)}
      />
      {now && (
        <>
          <SwitchRow
            label={t("Auch mit -s am Ende markieren", "Also mark with an -s at the end")}
            description={t("„Teams“ gehört dann zu „Team“ und „APIs“ zu „API“, ohne eigene Aliasse.", "“Teams” then belongs to “Team” and “APIs” to “API”, without aliases of their own.")}
            checked={!!now.plural}
            disabled={!editable}
            onChange={(on) => {
              const { plural: _off, ...rest } = now;
              void change(on ? { ...rest, plural: true } : rest);
            }}
          />
          <fieldset className="vocabulary-choice" disabled={!editable}>
            <legend>{t("Markierung", "Mark")}</legend>
            {/* Saved for everyone: the arrow keys only move, Space chooses. */}
            <div className="vocabulary-styles" onKeyDown={focusKeys}>
              {VOCABULARY_STYLES.map((style) => (
                <label key={style} data-active={now.style === style || undefined}>
                  <input type="radio" name="vocabulary-style" checked={now.style === style} onChange={() => void change({ ...now, style })} />
                  <span className={vocabularyClass(style, now.color)}>{styles[style]}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset className="vocabulary-choice" disabled={!editable}>
            <legend>{t("Farbe", "Colour")}</legend>
            <div className="vocabulary-colors" role="radiogroup" aria-label={t("Farbe", "Colour")} onKeyDown={focusKeys}>
              {[undefined, ...OPTION_COLORS].map((color, i, all) => {
                const name = color ? colorLabel(color, t) : t("Ohne Farbe", "No colour");
                return (
                  <button
                    key={color ?? "none"}
                    type="button"
                    role="radio"
                    aria-checked={now.color === color}
                    tabIndex={tabStop(i, all.indexOf(now.color))}
                    aria-label={name}
                    title={name}
                    className={`option-swatch vocabulary-color${color ? ` opt-${color}` : ""}`}
                    onClick={() => now.color !== color && void change({ ...now, color })}
                  />
                );
              })}
            </div>
          </fieldset>
          {candidates.length > 0 && (
            <label className="vocabulary-field">
              {t("Farbe je Begriff nach", "Colour of each term by")}
              <Select
                disabled={!editable}
                value={colorField?.id ?? ""}
                onChange={(e) => {
                  const { colorField: _old, ...rest } = now;
                  void change(e.target.value ? { ...rest, colorField: e.target.value } : rest);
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
          <VocabularySpaces spaceId={spaceId} value={now} editable={editable} onChange={(next) => void change(next)} />
        </>
      )}
    </div>
  );
}

// "Gilt": in the whole workspace, or in chosen spaces with their sub-spaces.
function VocabularySpaces({ spaceId, value, editable, onChange }: { spaceId: string; value: ShownVocabularySettings; editable: boolean; onChange: (next: ShownVocabularySettings) => void }) {
  const t = useT();
  const { spaces: all } = useContext(DatabaseLabelsContext);
  // The last one unticked: asked for another, nothing is saved.
  const [none, setNone] = useState(false);
  // Nothing is marked in encrypted spaces.
  const spaces = all.filter((s) => !s.encrypted);
  const chosen = none ? [] : (value.spaces ?? []);
  const { spaces: _spaces, otherSpaces: _others, ...rest } = value;
  const tree: { id: string; name: string; depth: number; above: boolean }[] = [];
  const add = (list: typeof spaces, depth: number, above: boolean) => {
    for (const s of list) {
      tree.push({ id: s.id, name: s.name, depth, above });
      add(childSpaces(spaces, s.id), depth + 1, above || chosen.includes(s.id));
    }
  };
  add(rootSpaces(spaces), 0, false);
  const toggle = (id: string, on: boolean) => {
    const below = new Set(spaceDescendants(spaces, id).map((s) => s.id));
    const next = on ? [...chosen.filter((x) => !below.has(x)), id] : chosen.filter((x) => x !== id);
    setNone(!next.length && !value.otherSpaces);
    if (next.length || value.otherSpaces) onChange({ ...value, spaces: next });
  };
  return (
    <fieldset className="vocabulary-choice scope-choice" disabled={!editable}>
      <legend>{t("Gilt", "Applies")}</legend>
      <label className="checkbox-label">
        <input
          type="radio"
          name="vocabulary-scope"
          checked={!value.spaces}
          onChange={() => {
            setNone(false);
            onChange(rest);
          }}
        />
        {t("Im ganzen Arbeitsbereich", "In the whole workspace")}
      </label>
      <label className="checkbox-label">
        <input
          type="radio"
          name="vocabulary-scope"
          checked={!!value.spaces}
          onChange={() => onChange({ ...rest, spaces: [spaces.some((s) => s.id === spaceId) ? spaceId : spaces[0]?.id].filter((id) => !!id) as string[] })}
        />
        {t("Nur in ausgewählten Bereichen", "Only in chosen spaces")}
      </label>
      {value.spaces && (
        <div className="vocabulary-spaces" role="group" aria-label={t("Bereiche", "Spaces")}>
          {tree.map((s) => (
            <label key={s.id} className="checkbox-label" data-depth={Math.min(s.depth, 3) || undefined}>
              <input type="checkbox" checked={s.above || chosen.includes(s.id)} disabled={s.above} onChange={(e) => toggle(s.id, e.target.checked)} />
              <span>{s.name}</span>
            </label>
          ))}
          {!chosen.length && !value.otherSpaces && (
            <p className="muted" role="status">
              {t("Wähle mindestens einen Bereich.", "Choose at least one space.")}
            </p>
          )}
          {value.otherSpaces && <p className="muted">{t("Gilt außerdem in Bereichen, die du nicht siehst oder die im Papierkorb liegen.", "Also applies in spaces you cannot see or that are in the trash.")}</p>}
        </div>
      )}
    </fieldset>
  );
}
