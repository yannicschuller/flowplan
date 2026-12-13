"use client";
// The accent and background pickers of a look (modules/appearance/workspace-theme.ts): the
// workspace's (modules/settings/ui/user/workspace-look.tsx, #196) and a
// person's own (Darstellung & Sprache, #796) – the same swatches, "Eigene
// Farbe" with the colour picker, the note when the accent had to be fitted
// for contrast, and the four background tints.
import { useMemo, useState, type CSSProperties } from "react";
import { Check, Info, Palette } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { ColorPicker } from "@/modules/notebooks/ui/ink/color-picker";
import { BACKGROUND_PRESETS, derivePalette, type BackgroundId } from "@/modules/appearance/workspace-theme";

// A few accents to start from; any other colour through the picker.
export const SWATCHES = ["#3b3fd8", "#2563eb", "#0e7490", "#0f766e", "#15803d", "#a16207", "#c2410c", "#be123c", "#be185d", "#7c3aed", "#475569"];

const swatchStyle = (color: string): CSSProperties & { "--swatch": string } => ({ "--swatch": color });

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
  return (
    <div className="look-accent display-grid gap-fixed-12">
      <div className="look-swatches flex flex-wrap items-center gap-fixed-8" role="radiogroup" aria-label={t("Akzentfarbe", "Accent colour")}>
        {withDefault && (
          <button
            type="button"
            role="radio"
            aria-checked={!value}
            className={`look-swatch look-swatch-default${!value ? " active" : ""}`}
            disabled={disabled}
            title={t("Standard", "Default")}
            onClick={() => onChange(null)}
          >
            <span className="sr-only">{t("Standard", "Default")}</span>
          </button>
        )}
        {SWATCHES.map((c) => (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={value === c}
            aria-label={c}
            title={c}
            className={`look-swatch${value === c ? " active" : ""}`}
            style={swatchStyle(c)}
            disabled={disabled}
            onClick={() => onChange(c)}
          >
            {value === c && <Check size={14} weight="bold" aria-hidden />}
          </button>
        ))}
        <button type="button" className={`button compact look-custom${own ? " active" : ""}`} aria-expanded={customOpen} disabled={disabled} onClick={() => setCustomOpen((v) => !v)}>
          <Palette aria-hidden />
          {own ? <code>{value}</code> : t("Eigene Farbe", "Own colour")}
        </button>
      </div>
      {customOpen && !disabled && (
        <div className="look-picker w-[min(theme(--spacing-fixed-280),100%)]">
          <ColorPicker value={value ?? SWATCHES[0]} onChange={(c) => onChange(c)} />
        </div>
      )}
      {palettes && (palettes.light.adjusted || palettes.dark.adjusted) && (
        <p className="look-adjusted flex items-start gap-fixed-8 m-[0] p-[theme(--spacing-fixed-9)_theme(--spacing-fixed-12)] rounded-[theme(--spacing-fixed-8)] [background:var(--surface)] text-secondary-text [font-size:var(--text-sm-plus)] [line-height:1.5]" role="status">
          <Info size={16} aria-hidden />
          <span>
            {t(
              "Für die Lesbarkeit angepasst, damit Text auf der Farbe und die Farbe als Text mindestens 4,5 : 1 Kontrast haben. K-Note verwendet:",
              "Adjusted for readability, so that text on the colour and the colour as text have a contrast of at least 4.5 : 1. K-Note uses:",
            )}
            {(["light", "dark"] as const)
              .filter((mode) => palettes[mode].adjusted)
              .map((mode) => (
                <span key={mode} className="look-adjusted-value inline-flex items-center gap-fixed-5 ml-fixed-10 whitespace-nowrap">
                  {mode === "light" ? t("Hell", "Light") : t("Dunkel", "Dark")}{" "}
                  <span className="look-chip-swatch inline-block w-fixed-11 h-fixed-11 align-[calc(-1*theme(--spacing-fixed-1))] rounded-[50%] [background:var(--swatch)] [box-shadow:theme(--look-swatch-shadow)]" style={swatchStyle(palettes[mode].blue)} /> <code>{palettes[mode].blue}</code>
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
    <div className="look-backgrounds flex flex-wrap gap-fixed-8" role="radiogroup" aria-label={t("Hintergrund", "Background")}>
      {BACKGROUND_PRESETS.map((p) => {
        const active = (value ?? "standard") === p.id;
        return (
          <button key={p.id} type="button" role="radio" aria-checked={active} className={`look-background gap-fixed-6${active ? " active" : ""}`} disabled={disabled} onClick={() => onChange(p.id)}>
            <span className="look-background-sample display-grid grid-cols-[theme(--spacing-fixed-14)_theme(--spacing-fixed-34)_theme(--spacing-fixed-14)_theme(--spacing-fixed-34)] h-fixed-30 overflow-hidden rounded-[theme(--spacing-fixed-6)] [box-shadow:theme(--look-background-shadow)]" aria-hidden>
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
