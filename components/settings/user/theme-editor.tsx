"use client";
// The theme editor (Settings → Darstellung → Themes, docs/specs/themes.md):
// the controls on one side – name, colours for light and dark, typefaces,
// type scale, density, corners, spacing and the layout switches – and the
// live preview on the other (./theme-preview.tsx). Nothing changes in the
// app until "Speichern und anwenden"; unreadable colours are named and
// block saving (lib/ui-theme.ts contrastProblems). Loaded only when opened.
import { useEffect, useMemo, useRef, useState } from "react";
import { firstField, focusOn } from "../../focus-after";
import { useT } from "../../i18n";
import { Select } from "../../select";
import { Switch } from "../../settings-ui";
import { useChanged } from "../../use-changed";
import { useLeaveGuard } from "../../use-leave-guard";
import { BUNDLED_FONTS, CUSTOM_PREFIX, DEFAULT_FONTS, FONT_SLOTS, SYSTEM_FONT, WORKSPACE_FONT, bundledFont, customFontId, type FontSlot } from "@/lib/theme-fonts";
import { COLOR_ROLES, SWITCH_DEFAULTS, contrastProblems, switchesOf, withWorkspaceFonts, type ColorRole, type ThemeFile, type ThemeSwitches, type ThemeTokens } from "@/lib/ui-theme";
import type { ThemeFont, WorkspaceLook } from "@/lib/workspace-theme";
import { ThemePreview } from "./theme-preview";

export type EditorScope = "user" | "workspace" | "instance";
type Props = {
  initial: ThemeFile;
  // A new theme: where it is saved (the choices this person has); an
  // existing one keeps its place.
  scopes: EditorScope[] | null;
  // Where an existing one is saved (its uploaded faces are a workspace's).
  savedIn?: EditorScope;
  fonts: ThemeFont[];
  // The open workspace's look: the faces of "Wie der Arbeitsbereich" (#1882).
  look: WorkspaceLook | null | undefined;
  busy: boolean;
  onCancel: () => void;
  onSave: (theme: ThemeFile, scope: EditorScope, apply: boolean) => void;
};

const CORNER_PRESETS = { sharp: { panel: 2, control: 2 }, medium: { panel: 12, control: 6 }, round: { panel: 18, control: 10 } } as const;

// A number within its range. What is typed stays as typed until it is a
// value of the range ("4" on the way to "40"); leaving the field takes the
// nearest one.
function NumberField({ label, value, min, max, step, unit, onValue }: { label: string; value: number; min: number; max: number; step: number; unit: string; onValue: (v: number) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  const fit = (v: number) => Math.min(max, Math.max(min, step === 1 ? Math.round(v) : v));
  return (
    <label className="theme-editor-number">
      <span>{label}</span>
      <input
        type="number"
        min={min}
        max={max}
        step={step}
        value={typed ?? value}
        onChange={(e) => {
          const v = Number(e.target.value);
          setTyped(e.target.value);
          if (e.target.value !== "" && fit(v) === v) onValue(v);
        }}
        onBlur={() => {
          if (typed !== null && typed !== "" && Number.isFinite(Number(typed))) onValue(fit(Number(typed)));
          setTyped(null);
        }}
      />
      <span className="muted">{unit}</span>
    </label>
  );
}

export default function ThemeEditor({ initial, scopes, savedIn, fonts, look, busy, onCancel, onSave }: Props) {
  const t = useT();
  const [theme, setTheme] = useState<ThemeFile>(() => structuredClone(initial));
  const [scope, setScope] = useState<EditorScope>(savedIn ?? scopes?.[0] ?? "user");
  const changed = useChanged(theme);
  useLeaveGuard(changed && !busy);
  const tokens = theme.tokens;
  const setTokens = (change: (draft: ThemeTokens) => void) =>
    setTheme((prev) => {
      const next = structuredClone(prev);
      change(next.tokens);
      return next;
    });
  const setSwitch = <K extends keyof ThemeSwitches>(key: K, value: ThemeSwitches[K]) =>
    setTheme((prev) => {
      const switches = { ...prev.switches, [key]: value } as Partial<ThemeSwitches>;
      if (value === SWITCH_DEFAULTS[key]) delete switches[key];
      return { ...prev, switches };
    });
  const problems = useMemo(() => contrastProblems(tokens), [tokens]);
  // The wrong way round is said once per mode, not for every pair.
  const shownProblems = problems.filter((p, i) => !p.reversed || problems.findIndex((q) => q.reversed && q.mode === p.mode) === i);
  const s = switchesOf(theme.switches);
  const roleNames: Record<ColorRole, string> = {
    bg: t("Seite", "Page"),
    surface: t("Flächen", "Surfaces"),
    sidebar: t("Seitenleiste", "Sidebar"),
    hover: t("Hover", "Hover"),
    border: t("Linien", "Lines"),
    text: t("Text", "Text"),
    secondary: t("Zweitrangiger Text", "Secondary text"),
    muted: t("Gedämpfter Text", "Muted text"),
    accent: t("Akzent", "Accent"),
  };
  const slotNames: Record<FontSlot, string> = { ui: t("Oberfläche", "Interface"), display: t("Überschriften", "Headings"), mono: t("Code", "Code") };
  // The name of the workspace's face in a slot, Flowplan's own where it has none.
  const workspaceFace = (slot: FontSlot) => {
    const ref = look?.theme?.fonts?.[slot] ?? DEFAULT_FONTS[slot];
    const custom = customFontId(ref);
    if (ref === SYSTEM_FONT) return t("Systemschrift", "System typeface");
    return (custom ? look?.fonts.find((f) => f.id === custom)?.name : bundledFont(ref)?.name) ?? bundledFont(DEFAULT_FONTS[slot])!.name;
  };
  const shown = useMemo(() => withWorkspaceFonts(theme, look?.theme), [theme, look]);
  const faces = useMemo(() => [...(look?.fonts ?? []), ...(scope === "workspace" ? fonts : [])].filter((f, i, all) => all.findIndex((g) => g.id === f.id) === i), [look, fonts, scope]);
  const number = (label: string, value: number | undefined, fallback: number, min: number, max: number, step: number, set: (v: number) => void, unit = "px") => (
    <NumberField label={label} value={value ?? fallback} min={min} max={max} step={step} unit={unit} onValue={set} />
  );
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const field = firstField(form.current);
    if (field) focusOn(field);
  }, []);
  const valid = !problems.length && !!theme.name.en?.trim();
  return (
    <div className="theme-editor">
      <form
        ref={form}
        className="theme-editor-controls"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid && !busy) onSave(theme, scope, true);
        }}
      >
        <fieldset>
          <legend>{t("Name", "Name")}</legend>
          <label className="theme-editor-text">
            <span>{t("Name (Englisch)", "Name (English)")}</span>
            <input value={theme.name.en} maxLength={60} required lang="en" onChange={(e) => setTheme({ ...theme, name: { ...theme.name, en: e.target.value } })} />
          </label>
          <label className="theme-editor-text">
            <span>{t("Name (Deutsch, optional)", "Name (German, optional)")}</span>
            <input value={theme.name.de ?? ""} maxLength={60} lang="de" onChange={(e) => setTheme({ ...theme, name: { ...theme.name, de: e.target.value } })} />
          </label>
          <label className="theme-editor-text">
            <span>{t("Beschreibung (Englisch)", "Description (English)")}</span>
            <textarea rows={2} maxLength={300} value={theme.description?.en ?? ""} onChange={(e) => setTheme({ ...theme, description: { ...theme.description, en: e.target.value } })} />
          </label>
          <label className="theme-editor-text">
            <span>{t("Beschreibung (Deutsch, optional)", "Description (German, optional)")}</span>
            <textarea rows={2} maxLength={300} value={theme.description?.de ?? ""} lang="de" onChange={(e) => setTheme({ ...theme, description: { en: theme.description?.en ?? "", de: e.target.value } })} />
          </label>
        </fieldset>

        <fieldset>
          <legend>{t("Farben", "Colours")}</legend>
          <div className="theme-editor-colors" role="table" aria-label={t("Farben für hell und dunkel", "Colours for light and dark")}>
            <span role="row" className="theme-editor-colors-head">
              <span role="columnheader">
                <span className="sr-only">{t("Farbe", "Colour")}</span>
              </span>
              <span role="columnheader">{t("Hell", "Light")}</span>
              <span role="columnheader">{t("Dunkel", "Dark")}</span>
            </span>
            {COLOR_ROLES.map((role) => (
              <span role="row" key={role}>
                <span role="rowheader">{roleNames[role]}</span>
                {(["light", "dark"] as const).map((mode) => (
                  <span role="cell" key={mode}>
                    <input
                      type="color"
                      aria-label={`${roleNames[role]} · ${mode === "light" ? t("Hell", "Light") : t("Dunkel", "Dark")}`}
                      value={tokens.colors[mode][role] ?? tokens.colors[mode].sidebar}
                      onChange={(e) => setTokens((d) => void (d.colors[mode][role] = e.target.value.toLowerCase()))}
                    />
                  </span>
                ))}
              </span>
            ))}
          </div>
          {problems.length > 0 && (
            <ul className="theme-editor-problems" role="alert">
              {shownProblems.slice(0, 6).map((p, i) => (
                <li key={i}>
                  {p.reversed ? (p.mode === "light" ? t("Hell braucht dunklen Text auf hellen Flächen.", "Light needs dark text on light surfaces.") : t("Dunkel braucht hellen Text auf dunklen Flächen.", "Dark needs light text on dark surfaces.")) : t(
                    `${roleNames[p.role]} auf ${roleNames[p.on]} (${p.mode === "light" ? "hell" : "dunkel"}): ${p.ratio} : 1, nötig sind 4,5 : 1.`,
                    `${roleNames[p.role]} on ${roleNames[p.on]} (${p.mode}): ${p.ratio}:1, 4.5:1 is needed.`,
                  )}
                </li>
              ))}
            </ul>
          )}
          <p className="muted theme-editor-hint">{t("Der Akzent wird für Knöpfe und Links lesbar gemacht, falls nötig.", "The accent is made readable for buttons and links where needed.")}</p>
        </fieldset>

        <fieldset>
          <legend>{t("Schriften", "Typefaces")}</legend>
          {FONT_SLOTS.map((slot) => (
            <label className="theme-editor-text" key={slot}>
              <span>{slotNames[slot]}</span>
              <Select
                value={tokens.fonts?.[slot] ?? DEFAULT_FONTS[slot]}
                onChange={(e) =>
                  setTokens((d) => {
                    d.fonts = { ...d.fonts, [slot]: e.target.value };
                  })
                }
              >
                <option value={WORKSPACE_FONT}>{t(`Wie der Arbeitsbereich (${workspaceFace(slot)})`, `Same as the workspace (${workspaceFace(slot)})`)}</option>
                {BUNDLED_FONTS.filter((f) => (slot === "mono" ? f.category === "mono" : f.category !== "mono")).map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.id === "system" ? t("Systemschrift", "System typeface") : f.name}
                  </option>
                ))}
                {scope === "workspace" &&
                  fonts.map((f) => (
                    <option key={f.id} value={`${CUSTOM_PREFIX}${f.id}`}>
                      {f.name} · {t("hochgeladen", "uploaded")}
                    </option>
                  ))}
              </Select>
            </label>
          ))}
        </fieldset>

        <fieldset>
          <legend>{t("Schriftgrößen", "Type sizes")}</legend>
          {number(t("Grundgröße", "Base size"), tokens.type?.base, 14, 13, 18, 1, (v) => setTokens((d) => void (d.type = { ...d.type, base: v })))}
          {number(t("Seitenleiste", "Sidebar"), tokens.type?.sidebar, 13, 12, 16, 1, (v) => setTokens((d) => void (d.type = { ...d.type, sidebar: v })))}
          {number(t("Abschnittstitel", "Section titles"), tokens.type?.section, 15, 13, 24, 1, (v) => setTokens((d) => void (d.type = { ...d.type, section: v })))}
          {number(t("Text in Dokumenten", "Text in documents"), tokens.type?.doc, 15, 14, 19, 1, (v) => setTokens((d) => void (d.type = { ...d.type, doc: v })))}
          {number(t("Zeilenhöhe", "Line height"), tokens.type?.docLeading, 1.85, 1.3, 2, 0.05, (v) => setTokens((d) => void (d.type = { ...d.type, docLeading: Math.round(v * 100) / 100 })), "×")}
          {number(t("Seitentitel", "Page title"), tokens.type?.title, 38, 26, 48, 1, (v) => setTokens((d) => void (d.type = { ...d.type, title: v })))}
          <label className="theme-editor-text">
            <span>{t("Gewicht des Seitentitels", "Weight of the page title")}</span>
            <Select value={String(tokens.type?.titleWeight ?? 650)} onChange={(e) => setTokens((d) => void (d.type = { ...d.type, titleWeight: Number(e.target.value) }))}>
              {[500, 550, 600, 650, 700, 750, 800].map((w) => (
                <option key={w} value={w}>
                  {w}
                </option>
              ))}
            </Select>
          </label>
        </fieldset>

        <fieldset>
          <legend>{t("Dichte, Ecken und Abstände", "Density, corners and spacing")}</legend>
          {number(t("Zeilen der Seitenleiste", "Sidebar rows"), tokens.density?.sidebarRow, 30, 26, 36, 1, (v) => setTokens((d) => void (d.density = { ...d.density, sidebarRow: v })))}
          {number(t("Höhe der Bedienelemente", "Height of controls"), tokens.density?.control, 32, 28, 40, 1, (v) => setTokens((d) => void (d.density = { ...d.density, control: v })))}
          <div className="theme-editor-presets" role="group" aria-label={t("Ecken", "Corners")}>
            {(Object.keys(CORNER_PRESETS) as (keyof typeof CORNER_PRESETS)[]).map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={tokens.radius?.panel === CORNER_PRESETS[k].panel && tokens.radius?.control === CORNER_PRESETS[k].control}
                className="button compact"
                onClick={() => setTokens((d) => void (d.radius = { ...CORNER_PRESETS[k] }))}
              >
                {k === "sharp" ? t("Eckig", "Sharp") : k === "medium" ? t("Mittel", "Medium") : t("Rund", "Round")}
              </button>
            ))}
          </div>
          {number(t("Ecken von Panels", "Corners of panels"), tokens.radius?.panel, 12, 0, 20, 1, (v) => setTokens((d) => void (d.radius = { ...d.radius, panel: v })))}
          {number(t("Ecken von Knöpfen", "Corners of buttons"), tokens.radius?.control, 6, 0, 12, 1, (v) => setTokens((d) => void (d.radius = { ...d.radius, control: v })))}
          {number(t("Abstände", "Spacing"), tokens.spacing, 1, 0.75, 1.25, 0.05, (v) => setTokens((d) => void (d.spacing = Math.round(v * 100) / 100)), "×")}
        </fieldset>

        <fieldset>
          <legend>{t("Aufbau", "Layout")}</legend>
          <label className="theme-editor-text">
            <span>{t("Seitenleiste", "Sidebar")}</span>
            <Select value={s.sidebarLayout} onChange={(e) => setSwitch("sidebarLayout", e.target.value as ThemeSwitches["sidebarLayout"])}>
              <option value="classic">{t("Klassisch: Logo, Arbeitsbereich, „Neue Seite“", "Classic: logo, workspace, “New page”")}</option>
              <option value="plain">{t("Schlicht: eine Kopfzeile, Tabs, Zeilen", "Plain: one head row, tabs, rows")}</option>
            </Select>
          </label>
          {(
            [
              ["sidebarFooter", t("Arbeitsbereich unten in der Seitenleiste", "Workspace at the bottom of the sidebar")],
              ["quietActiveRow", t("Aktive Zeile grau und fett", "Active row grey and bold")],
              ["quietTree", t("Pfeile im Seitenbaum erst beim Zeigen, Bereiche ohne Ordnersymbol", "Arrows in the page tree on pointing, spaces without a folder icon")],
              ["emptyPageStarters", t("„Loslegen mit“ auf leeren Seiten", "“Get started with” on empty pages")],
              ["documentListButton", t("Knopf für die Dokumentliste", "Button for the document list")],
              ["defaultPageIcon", t("Standard-Symbol von Seiten ohne eigenes", "Default icon of pages without their own")],
              ["subpageButton", t("„Unterseite hinzufügen“ unter der Seite", "“Add sub-page” below the page")],
            ] as const
          ).map(([key, label]) => (
            <span className="theme-editor-switch" key={key}>
              <span>{label}</span>
              <Switch checked={s[key]} label={label} onChange={(on) => setSwitch(key, on)} />
            </span>
          ))}
          {s.emptyPageStarters && (
            <label className="theme-editor-text">
              <span>{t("Platz von „Loslegen mit“", "Place of “Get started with”")}</span>
              <Select value={s.pageStartersPlace} onChange={(e) => setSwitch("pageStartersPlace", e.target.value as ThemeSwitches["pageStartersPlace"])}>
                <option value="text">{t("Unter der ersten Zeile", "Below the first line")}</option>
                <option value="bottom">{t("Unten auf der Seite", "At the bottom of the page")}</option>
              </Select>
            </label>
          )}
          <label className="theme-editor-text">
            <span>{t("Formatierungsleiste", "Formatting toolbar")}</span>
            <Select value={s.formattingToolbar} onChange={(e) => setSwitch("formattingToolbar", e.target.value as ThemeSwitches["formattingToolbar"])}>
              <option value="always">{t("Standard von Flowplan", "Flowplan’s default")}</option>
              <option value="on-demand">{t("Nur bei Bedarf (Auswahl, /)", "Only on demand (selection, /)")}</option>
            </Select>
          </label>
          <label className="theme-editor-text">
            <span>{t("„+ Tag / + Eigenschaft“", "“+ Tag / + Property”")}</span>
            <Select value={s.propertyRow} onChange={(e) => setSwitch("propertyRow", e.target.value as ThemeSwitches["propertyRow"])}>
              <option value="always">{t("Immer", "Always")}</option>
              <option value="hover">{t("Beim Zeigen auf den Kopf der Seite", "On pointing at the page's head")}</option>
            </Select>
          </label>
          <label className="theme-editor-text">
            <span>{t("Werkzeuge der Datenbank-Ansichten", "Tools of database views")}</span>
            <Select value={s.viewTools} onChange={(e) => setSwitch("viewTools", e.target.value as ThemeSwitches["viewTools"])}>
              <option value="row">{t("Als Zeile unter den Tabs", "As a row below the tabs")}</option>
              <option value="icons">{t("Als Symbole neben den Tabs", "As icons beside the tabs")}</option>
            </Select>
          </label>
          <label className="theme-editor-text">
            <span>{t("Obere Leiste", "Top bar")}</span>
            <Select value={s.topbar} onChange={(e) => setSwitch("topbar", e.target.value as ThemeSwitches["topbar"])}>
              <option value="classic">{t("Klassisch", "Classic")}</option>
              <option value="quiet">{t("Ruhig: „Bearbeitet vor …“, Link kopieren", "Quiet: “Edited … ago”, copy link")}</option>
            </Select>
          </label>
        </fieldset>

        {scopes && scopes.length > 1 && (
          <label className="theme-editor-text">
            <span>{t("Speichern für", "Save for")}</span>
            <Select value={scope} onChange={(e) => setScope(e.target.value as EditorScope)}>
              {scopes.map((x) => (
                <option key={x} value={x}>
                  {x === "user" ? t("Nur mich", "Only me") : x === "workspace" ? t("Diesen Arbeitsbereich", "This workspace") : t("Die ganze Instanz", "The whole instance")}
                </option>
              ))}
            </Select>
          </label>
        )}
        <div className="theme-editor-actions">
          <button type="button" className="button" onClick={onCancel} disabled={busy}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button type="button" className="button" disabled={!valid || busy} onClick={() => onSave(theme, scope, false)}>
            {t("Speichern", "Save")}
          </button>
          <button type="submit" className="button primary" disabled={!valid || busy}>
            {t("Speichern und anwenden", "Save and apply")}
          </button>
        </div>
      </form>
      <div className="theme-editor-preview">
        <p className="muted theme-editor-hint">{t("Vorschau – die App ändert sich erst mit „Speichern und anwenden“.", "Preview – the app changes only with “Save and apply”.")}</p>
        <ThemePreview theme={shown} fonts={faces} />
      </div>
    </div>
  );
}
