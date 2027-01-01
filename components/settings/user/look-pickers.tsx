"use client";
// The accent and background pickers of a look (lib/workspace-theme.ts): the
// workspace's (components/settings/user/workspace-look.tsx, #196) and a
// person's own (Darstellung & Sprache, #796) – the same swatches, "Eigene
// Farbe" with the colour picker, the note when the accent had to be fitted
// for contrast, and the four background tints.
import { useMemo, useState, type CSSProperties } from "react";
import { Check, Info, Palette } from "@phosphor-icons/react";
import { useT } from "../../i18n";
import { ColorPicker } from "../../ink/color-picker";
import { focusKeys, tabStop } from "../../choice-keys";
import { colorName } from "@/lib/color-names";
import { BACKGROUND_PRESETS, derivePalette, type BackgroundId } from "@/lib/workspace-theme";

// A few accents to start from; any other colour through the picker.
export const SWATCHES = ["#3b3fd8", "#2563eb", "#0e7490", "#0f766e", "#15803d", "#a16207", "#c2410c", "#be123c", "#be185d", "#7c3aed", "#475569"];

type Say = (de: string, en: string) => string;
export function backgroundName(id: string, t: Say) {
  return id === "neutral" ? t("Neutral", "Neutral") : id === "cool" ? t("Kühl", "Cool") : id === "sepia" ? t("Sepia", "Sepia") : t("Standard (warm)", "Standard (warm)");
}

// The accent: "Standard" (only where a look may have none), the swatches
// and an own colour; below, what Flowplan uses where the colour had to be
// fitted to 4.5:1 on `background`.
export function AccentPicker({
  value,
  background,
  disabled = false,
  withDefault = false,
  onChange,
}: {
  value: string | null;
  background?: BackgroundId | string;
  disabled?: boolean;
  withDefault?: boolean;
  onChange: (accent: string | null) => void;
}) {
  const t = useT();
  const [customOpen, setCustomOpen] = useState(false);
  const palettes = useMemo(() => (value ? { light: derivePalette(value, "light", background), dark: derivePalette(value, "dark", background) } : null), [value, background]);
  const own = !!value && !SWATCHES.includes(value);
  const first = withDefault ? 1 : 0;
  const chosen = value ? (own ? -1 : SWATCHES.indexOf(value) + first) : withDefault ? 0 : -1;
  return (
    <div className="look-accent">
      <div className="look-swatches" role="radiogroup" aria-label={t("Akzentfarbe", "Accent colour")} onKeyDown={focusKeys}>
        {withDefault && (
          <button
            type="button"
            role="radio"
            aria-checked={!value}
            tabIndex={tabStop(0, chosen)}
            className={`look-swatch look-swatch-default${!value ? " active" : ""}`}
            disabled={disabled}
            title={t("Standard", "Default")}
            onClick={() => onChange(null)}
          >
            <span className="sr-only">{t("Standard", "Default")}</span>
          </button>
        )}
        {SWATCHES.map((c, i) => (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={value === c}
            tabIndex={tabStop(i + first, chosen)}
            aria-label={colorName(c, t)}
            title={`${colorName(c, t)} (${c})`}
            className={`look-swatch${value === c ? " active" : ""}`}
            style={{ "--swatch": c } as CSSProperties}
            disabled={disabled}
            onClick={() => onChange(c)}
          >
            {value === c && <Check size={14} weight="bold" aria-hidden />}
          </button>
        ))}
        <button type="button" className={`button compact look-custom${own ? " active" : ""}`} aria-expanded={customOpen} disabled={disabled} onClick={() => setCustomOpen((v) => !v)}>
          <Palette aria-hidden />
          {own ? <code>{value}</code> : t("Eigene Farbe", "Custom colour")}
        </button>
      </div>
      {customOpen && !disabled && (
        <div className="look-picker">
          <ColorPicker value={value ?? SWATCHES[0]} onChange={(c) => onChange(c)} />
        </div>
      )}
      {palettes && (palettes.light.adjusted || palettes.dark.adjusted) && (
        <p className="look-adjusted" role="status">
          <Info size={16} aria-hidden />
          <span>
            {t(
              "Für die Lesbarkeit angepasst, damit Text auf der Farbe und die Farbe als Text mindestens 4,5 : 1 Kontrast haben. Flowplan verwendet:",
              "Adjusted for readability, so that text on the colour and the colour as text have a contrast of at least 4.5 : 1. Flowplan uses:",
            )}
            {(["light", "dark"] as const)
              .filter((mode) => palettes[mode].adjusted)
              .map((mode) => (
                <span key={mode} className="look-adjusted-value">
                  {mode === "light" ? t("Hell", "Light") : t("Dunkel", "Dark")}{" "}
                  <span className="look-chip-swatch" style={{ "--swatch": palettes[mode].blue } as CSSProperties} /> <code>{palettes[mode].blue}</code>
                </span>
              ))}
          </span>
        </p>
      )}
    </div>
  );
}

// The background tints, each shown light and dark.
export function BackgroundPicker({ value, disabled = false, onChange }: { value: BackgroundId | undefined; disabled?: boolean; onChange: (background: BackgroundId) => void }) {
  const t = useT();
  return (
    <div className="look-backgrounds" role="radiogroup" aria-label={t("Hintergrund", "Background")} onKeyDown={focusKeys}>
      {BACKGROUND_PRESETS.map((p, i, all) => {
        const active = (value ?? "standard") === p.id;
        return (
          <button key={p.id} type="button" role="radio" aria-checked={active} tabIndex={tabStop(i, all.findIndex((x) => x.id === (value ?? "standard")))} className={`look-background${active ? " active" : ""}`} disabled={disabled} onClick={() => onChange(p.id as BackgroundId)}>
            <span className="look-background-sample" aria-hidden>
              <span style={{ background: p.light.sidebar }} />
              <span style={{ background: p.light.bg, borderColor: p.light.border }} />
              <span style={{ background: p.dark.sidebar }} />
              <span style={{ background: p.dark.bg, borderColor: p.dark.border }} />
            </span>
            {backgroundName(p.id, t)}
          </button>
        );
      })}
    </div>
  );
}
