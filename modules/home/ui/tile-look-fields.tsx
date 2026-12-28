"use client";
// "Aussehen" in the settings of a metric tile (#1809, modules/document-model/tile-look.ts):
// folded until it is used. Loads with the dashboard; the icon picker only
// when it is opened.
import { useState } from "react";
import dynamic from "@/modules/ui/ui/lazy-view";
import { Plus, X } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { colorLabel } from "@/modules/document-model/ui/color-label";
import { TagSymbol } from "@/modules/document-model/ui/tag-symbol";
import { loadView } from "@/modules/ui/ui/view-fallback";
import { PAGE_TAG_COLORS, type PageTagColor } from "@/modules/shared/page-properties";
import { MAX_TILE_RULES, tileRuleOps, type TileLook, type TileRule } from "@/modules/document-model/tile-look";

const IconChoice = dynamic(() => loadView(() => import("@/modules/ui/ui/icon-choice").then((m) => ({ default: m.IconChoice }))), { ssr: false });

const COLOR_CHOICES: readonly (PageTagColor | undefined)[] = [undefined, ...PAGE_TAG_COLORS];

// A rule while it is edited: its number may still be missing.
export type LookDraft = Omit<TileLook, "rules"> & { rules?: (Omit<TileRule, "value"> & { value: number | null })[] };
export const lookFromDraft = (draft: LookDraft): TileLook => ({
  ...draft,
  rules: (draft.rules ?? []).filter((rule): rule is TileRule => rule.value !== null && Number.isFinite(rule.value)),
});

export function TileLookFields({ look, onChange }: { look: LookDraft; onChange: (look: LookDraft) => void }) {
  const t = useT();
  const [picking, setPicking] = useState(false);
  const [open, setOpen] = useState(() => Object.keys(look).length > 0);
  const rules = look.rules ?? [];
  const setRule = (at: number, patch: Partial<(typeof rules)[number]>) => onChange({ ...look, rules: rules.map((rule, i) => (i === at ? { ...rule, ...patch } : rule)) });
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="w-fit cursor-pointer font-semibold">{t("Aussehen", "Appearance")}</summary>
      <div className="mt-3 display-grid gap-4">
        <div className="display-grid gap-2">
          <span>{t("Symbol", "Icon")}</span>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="button" aria-expanded={picking} onClick={() => setPicking(!picking)}>
              {look.icon && <TagSymbol icon={look.icon} size={16} />}
              {look.icon ? t("Symbol ändern", "Change icon") : t("Symbol wählen", "Choose an icon")}
            </button>
            {look.icon && (
              <button type="button" className="text-button" onClick={() => onChange({ ...look, icon: undefined })}>
                {t("Symbol entfernen", "Remove icon")}
              </button>
            )}
          </div>
          {picking && (
            <IconChoice
              tinted
              current={look.icon ?? ""}
              onSelect={async (icon) => {
                onChange({ ...look, icon });
                setPicking(false);
              }}
            />
          )}
        </div>
        <div className="display-grid gap-2">
          <span>{t("Farbe", "Colour")}</span>
          <div className="flex flex-wrap gap-2.5" role="radiogroup" aria-label={t("Farbe", "Colour")}>
            {COLOR_CHOICES.map((color) => {
              const name = color ? colorLabel(color, t) : t("Ohne Farbe", "No colour");
              return (
                <button
                  key={color ?? "none"}
                  type="button"
                  role="radio"
                  aria-checked={look.color === color}
                  aria-label={name}
                  title={name}
                  className={`option-swatch vocabulary-color${color ? ` opt-${color}` : ""}`}
                  onClick={() => onChange({ ...look, color })}
                />
              );
            })}
          </div>
        </div>
        <label className="dashboard-check m-0">
          <input type="checkbox" checked={!!look.hideSource} onChange={(e) => onChange({ ...look, hideSource: e.target.checked })} />
          {t("Zeile mit der Quelle ausblenden", "Hide the line with the source")}
        </label>
        <div className="display-grid gap-2" role="group" aria-label={t("Farbe nach Wert", "Colour by value")}>
          <span>{t("Farbe nach Wert", "Colour by value")}</span>
          {rules.map((rule, at) => (
            // On a phone the words "at least" need the room of the colour's sample; its name stands next to it.
            <div
              className="tile-look-rule display-grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto_minmax(0,1.2fr)_auto] items-center gap-2 tile-narrow:grid-cols-[minmax(0,1.3fr)_minmax(0,0.8fr)_minmax(0,1.15fr)_auto]"
              key={at}
            >
              <Select aria-label={t("Bedingung", "Condition")} value={rule.op} onChange={(e) => setRule(at, { op: tileRuleOps.find((op) => op === e.target.value) ?? rule.op })}>
                <option value="below">{t("unter", "below")}</option>
                <option value="from">{t("ab", "at least")}</option>
              </Select>
              <input
                type="number"
                step="any"
                className="w-full min-w-0"
                aria-label={t("Grenzwert", "Threshold")}
                value={rule.value ?? ""}
                onChange={(e) => setRule(at, { value: e.target.value === "" ? null : Number(e.target.value) })}
              />
              <span className={`option-swatch tile-narrow:hidden opt-${rule.color}`} aria-hidden="true" />
              <Select aria-label={t("Farbe", "Colour")} value={rule.color} onChange={(e) => setRule(at, { color: PAGE_TAG_COLORS.find((color) => color === e.target.value) ?? rule.color })}>
                {PAGE_TAG_COLORS.map((color) => (
                  <option key={color} value={color}>
                    {colorLabel(color, t)}
                  </option>
                ))}
              </Select>
              <button type="button" className="icon-button" aria-label={t("Regel entfernen", "Remove rule")} title={t("Regel entfernen", "Remove rule")} onClick={() => onChange({ ...look, rules: rules.filter((_, i) => i !== at) })}>
                <X size={16} />
              </button>
            </div>
          ))}
          {rules.length > 1 && <small className="dashboard-muted">{t("Die erste passende Regel gilt.", "The first rule that applies counts.")}</small>}
          {rules.length < MAX_TILE_RULES && (
            <button type="button" className="text-button tile-look-add justify-self-start" onClick={() => onChange({ ...look, rules: [...rules, { op: "below", value: rules.length ? null : 0, color: "red" }] })}>
              <Plus size={14} aria-hidden="true" /> {t("Regel hinzufügen", "Add rule")}
            </button>
          )}
        </div>
      </div>
    </details>
  );
}
