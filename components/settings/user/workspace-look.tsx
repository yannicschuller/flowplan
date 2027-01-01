"use client";
// Settings → Arbeitsbereich → Erscheinungsbild (#196): the workspace's
// accent colour, the logo's colour (#591), background tint and typefaces, with a preview in light and
// dark, and the faces its owners uploaded. Owners change it; everyone sees
// it (each person may choose Flowplan's own look or their own colours in
// Darstellung & Sprache, #796; the pickers are shared: ./look-pickers.tsx).
// No custom CSS: lib/workspace-theme.ts says why.
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { ArrowCounterClockwise, Check, Palette, TextAa, Trash, UploadSimple } from "@phosphor-icons/react";
import { useT } from "../../i18n";
import { confirmDanger } from "../../confirm-dialog";
import { Select } from "../../select";
import { CONTROL, EmptyState, SaveBar, SettingGroup, SettingRow } from "../../settings-ui";
import { ColorPicker } from "../../ink/color-picker";
import { api } from "../../ui";
import { idempotencyHeaders } from "@/lib/idempotency-key";
import {
  DEFAULT_LOGO,
  appFontUrl,
  backgroundPreset,
  fontFaceRule,
  lookHiddenBy,
  logoColorOf,
  logoColors,
  normalizeTheme,
  themeVariables,
  type Mode,
  type ThemeFont,
  type WorkspaceLook,
  type WorkspaceTheme,
} from "@/lib/workspace-theme";
import { BUNDLED_FONTS, CUSTOM_PREFIX, DEFAULT_FONTS, FONT_SLOTS, SYSTEM_FONT, bundledFont, bundledFontFaces, fontStack, type FontCategory, type FontSlot } from "@/lib/theme-fonts";
import { DEFAULT_THEME_ID, keptFonts } from "@/lib/ui-theme";
import { useUserSettings } from "../user-context";
import { PublishButton } from "../../marketplace";
import { BrandMark } from "../../brand-mark";
import { AccentPicker, BackgroundPicker, SWATCHES } from "./look-pickers";
import { focusKeys, tabStop } from "../../choice-keys";
import { colorName } from "@/lib/color-names";
import { BrandAssetRow, uploadBrandFile } from "../brand-assets";

// Flowplan's own colours (app/globals.css), for the preview of the default.
const DEFAULT_COLOURS: Record<Mode, { text: string; muted: string; blue: string; blueLight: string; onAccent: string }> = {
  light: { text: "#1d1c22", muted: "#696572", blue: "#3b3fd8", blueLight: "#ecebfc", onAccent: "#ffffff" },
  dark: { text: "#ecebf1", muted: "#9995a3", blue: "#959bff", blueLight: "#2a2a55", onAccent: "#121117" },
};

const sameTheme = (a: WorkspaceTheme | null, b: WorkspaceTheme | null) => JSON.stringify(normalizeTheme(a ?? {})) === JSON.stringify(normalizeTheme(b ?? {}));

export default function WorkspaceLookSection() {
  const t = useT();
  const { boot, owner, mutate, onError } = useUserSettings();
  const workspaceId = boot.workspace.id;
  const [look, setLook] = useState<WorkspaceLook>(boot.look ?? { theme: null, fonts: [] });
  const [draft, setDraft] = useState<WorkspaceTheme>(boot.look?.theme ?? {});
  const [busy, setBusy] = useState(false);
  // The app's callbacks may change identity on every render.
  const errorRef = useRef(onError);
  errorRef.current = onError;
  // Every uploaded face (the bootstrap has only those in use).
  useEffect(() => {
    let live = true;
    api<WorkspaceLook>("/api/command", { action: "workspace.look", workspaceId })
      .then((result) => {
        if (!live) return;
        setLook(result);
        setDraft(result.theme ?? {});
      })
      .catch((e) => errorRef.current((e as Error).message));
    return () => {
      live = false;
    };
  }, [workspaceId]);
  const dirty = !sameTheme(draft, look.theme);
  const save = async () => {
    setBusy(true);
    try {
      const result = (await mutate({ action: "workspace.theme", workspaceId, theme: normalizeTheme(draft) })) as WorkspaceLook;
      setLook(result);
      setDraft(result.theme ?? {});
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const setFont = (slot: FontSlot, value: string) => setDraft((d) => ({ ...d, fonts: { ...d.fonts, [slot]: value || undefined } }));
  const accent = draft.accent ?? null;
  // The faces the choices are shown in: downloaded only when shown.
  const faces = useMemo(
    () =>
      [
        ...BUNDLED_FONTS.map((f) => bundledFontFaces(f.id)).filter(Boolean),
        ...look.fonts.map((f) => fontFaceRule(f, appFontUrl(f.id))),
      ].join("\n"),
    [look.fonts],
  );
  const isDefault = !normalizeTheme(draft);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (owner && dirty) void save();
      }}
    >
      <style dangerouslySetInnerHTML={{ __html: faces }} />
      <SettingGroup
        id="look-colours"
        title={t("Erscheinungsbild des Arbeitsbereichs", "Workspace appearance")}
        description={
          owner
            ? t(
                "Gilt für alle in diesem Arbeitsbereich, für seine veröffentlichten Seiten und Formulare. Hell oder dunkel wählt jede Person selbst, und jede kann für sich Flowplans eigene Darstellung oder eigene Farben wählen.",
                "Applies to everyone in this workspace and to its published pages and forms. Light or dark stays each person's choice, and anyone can choose Flowplan's own look or their own colours for themselves.",
              )
            : t(
                "Nur Eigentümer ändern das Erscheinungsbild. Für dich selbst kannst du unter Darstellung & Sprache Flowplans eigene Darstellung oder eigene Farben wählen.",
                "Only owners change the appearance. For yourself, you can choose Flowplan's own look or your own colours under Appearance & language.",
              )
        }
        actions={
          owner && (
            <button type="button" className="button compact" disabled={isDefault || busy} onClick={() => setDraft({})}>
              <ArrowCounterClockwise aria-hidden /> {t("Auf Standard zurücksetzen", "Reset to default")}
            </button>
          )
        }
      >
        <LookHiddenRow />
        <div className="look-preview-row">
          <LookPreview theme={draft} fonts={look.fonts} mode="light" label={t("Hell", "Light")} />
          <LookPreview theme={draft} fonts={look.fonts} mode="dark" label={t("Dunkel", "Dark")} />
        </div>
        <SettingRow label={t("Akzentfarbe", "Accent colour")} description={t("Für Links, Schaltflächen, Auswahl und Markierungen.", "For links, buttons, selections and highlights.")} wide>
          <AccentPicker value={accent} background={draft.background} disabled={!owner} withDefault onChange={(c) => setDraft((d) => ({ ...d, accent: c }))} />
        </SettingRow>
        <LogoColorRow draft={draft} owner={owner} onChange={(logoColor) => setDraft((d) => ({ ...d, logoColor }))} />
        <SettingRow label={t("Hintergrund", "Background")} description={t("Ein Farbton für Seiten, Seitenleiste und Linien – jeweils mit dunkler Fassung.", "A tint for pages, sidebar and lines – each with a dark counterpart.")} wide>
          <BackgroundPicker value={draft.background} disabled={!owner} onChange={(background) => setDraft((d) => ({ ...d, background }))} />
        </SettingRow>
      </SettingGroup>
      {/* The workspace's own logo and icon (#1127), next to the colours. */}
      <WorkspaceBranding workspaceId={workspaceId} owner={owner} />
      <SettingGroup id="look-fonts" title={t("Schriften", "Typefaces")} description={t("Alle Schriften liegen auf diesem Server – der Browser lädt nur die gewählten, und keine kommt von einem fremden Dienst.", "All typefaces are on this server – the browser loads only the chosen ones, and none comes from an outside service.")}>
        {FONT_SLOTS.map((slot) => (
          <SettingRow key={slot} label={slotLabel(slot, t)} description={slotDescription(slot, t)} id={`look-font-${slot}`}>
            <FontSelect slot={slot} value={draft.fonts?.[slot] ?? ""} fonts={look.fonts} disabled={!owner} onChange={(v) => setFont(slot, v)} />
          </SettingRow>
        ))}
      </SettingGroup>
      <FontUploads workspaceId={workspaceId} owner={owner} fonts={look.fonts} theme={draft} onLook={(next) => {
        setLook(next);
        // Slots that used a deleted face go back to the default.
        setDraft((d) => {
          const ids = new Set(next.fonts.map((f) => `${CUSTOM_PREFIX}${f.id}`));
          const fonts = Object.fromEntries(Object.entries(d.fonts ?? {}).filter(([, v]) => !v?.startsWith(CUSTOM_PREFIX) || ids.has(v)));
          return { ...d, fonts };
        });
      }} />
      {owner && boot.instance?.marketplace && (
        <SettingGroup
          id="look-marketplace"
          title={t("Im Marketplace teilen", "Share in the marketplace")}
          description={t("Das gespeicherte Erscheinungsbild mit den Schriften, die es verwendet, als Vorlage für andere Arbeitsbereiche.", "The saved appearance with the typefaces it uses, as a template for other workspaces.")}
        >
          <SettingRow
            label={t("Erscheinungsbild veröffentlichen", "Publish the appearance")}
            description={!look.theme ? t("Zuerst ein eigenes Erscheinungsbild speichern.", "Save an appearance of your own first.") : dirty ? t("Zuerst die Änderungen speichern.", "Save the changes first.") : undefined}
          >
            {look.theme && !dirty ? (
              <PublishButton config={boot.instance.marketplace} source={{ kind: "appearance", workspaceId, title: t("Erscheinungsbild", "Appearance") }} />
            ) : (
              <button type="button" className="button compact" disabled>
                {t("Im Marketplace veröffentlichen …", "Publish to the marketplace …")}
              </button>
            )}
          </SettingRow>
        </SettingGroup>
      )}
      {owner && (
        <SaveBar
          dirty={dirty}
          busy={busy}
          onDiscard={() => setDraft(look.theme ?? {})}
          saveLabel={t("Speichern", "Save")}
          discardLabel={t("Verwerfen", "Discard")}
          message={t("Ungespeicherte Änderungen am Erscheinungsbild", "Unsaved changes to the appearance")}
        />
      )}
    </form>
  );
}

// The person's own choice, or a theme, goes before the workspace's look: the
// page says so and offers to show the look here, else saving seems to do
// nothing (#1905). Only this person's view changes.
function LookHiddenRow() {
  const t = useT();
  const { boot, mutate, onError } = useUserSettings();
  const [busy, setBusy] = useState(false);
  const hidden = lookHiddenBy(boot);
  if (!hidden) return null;
  const kept = boot.uiTheme?.theme ? keptFonts(boot.uiTheme.theme, boot.look?.theme) : "none";
  const show = async () => {
    setBusy(true);
    try {
      if (boot.uiTheme?.theme) await mutate({ action: "theme.choose", workspaceId: boot.workspace.id, themeId: DEFAULT_THEME_ID });
      if (lookHiddenBy({ ...boot, uiTheme: null })) await mutate({ action: "profile.plainLook", plain: false });
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <SettingRow
      anchor="look-hidden"
      label={t("Du siehst dieses Erscheinungsbild gerade nicht", "You don't see this appearance at the moment")}
      description={
        hidden === "ownTheme"
          ? kept === "all"
            ? t("Du hast unter Darstellung & Sprache ein Theme gewählt. Es ersetzt für dich die Farben des Arbeitsbereichs; seine Schriften bleiben.", "You chose a theme under Appearance & language. For you, it replaces the workspace's colours; its typefaces stay.")
            : kept === "some"
              ? t("Du hast unter Darstellung & Sprache ein Theme gewählt. Es ersetzt für dich die Farben und einen Teil der Schriften des Arbeitsbereichs.", "You chose a theme under Appearance & language. For you, it replaces the workspace's colours and some of its typefaces.")
              : t("Du hast unter Darstellung & Sprache ein Theme gewählt. Es ersetzt für dich die Farben und Schriften des Arbeitsbereichs.", "You chose a theme under Appearance & language. For you, it replaces the workspace's colours and typefaces.")
          : hidden === "workspaceTheme"
            ? kept === "all"
              ? t("Für diesen Arbeitsbereich ist ein Theme als Standard gewählt. Es ersetzt diese Farben für alle, die kein eigenes Theme gewählt haben; die Schriften bleiben.", "A theme is set as this workspace's default. It replaces these colours for everyone who hasn't chosen a theme of their own; the typefaces stay.")
              : kept === "some"
                ? t("Für diesen Arbeitsbereich ist ein Theme als Standard gewählt. Es ersetzt diese Farben und einen Teil der Schriften für alle, die kein eigenes Theme gewählt haben.", "A theme is set as this workspace's default. It replaces these colours and some of the typefaces for everyone who hasn't chosen a theme of their own.")
                : t("Für diesen Arbeitsbereich ist ein Theme als Standard gewählt. Es ersetzt diese Farben und Schriften für alle, die kein eigenes Theme gewählt haben.", "A theme is set as this workspace's default. It replaces these colours and typefaces for everyone who hasn't chosen a theme of their own.")
            : hidden === "flowplan"
              ? t("Du hast unter Darstellung & Sprache Flowplans eigene Darstellung gewählt.", "You chose Flowplan's own look under Appearance & language.")
              : t("Du hast unter Darstellung & Sprache eigene Farben gewählt.", "You chose your own colours under Appearance & language.")
      }
    >
      <button type="button" className="button compact" disabled={busy} onClick={() => void show()}>
        {t("Für mich anzeigen", "Show it for me")}
      </button>
    </SettingRow>
  );
}

// "Logo-Farbe" (#591): the mark at the top of the sidebar and in the
// browser tab follows the accent by default, or takes a colour of its own
// (any colour: the glyph turns white or ink for contrast, lib/workspace-theme.ts
// logoColors). The mark beside it shows the result.
function LogoColorRow({ draft, owner, onChange }: { draft: WorkspaceTheme; owner: boolean; onChange: (color: string | null) => void }) {
  const t = useT();
  const [pickerOpen, setPickerOpen] = useState(false);
  const own = draft.logoColor ?? null;
  const shown = logoColorOf(draft);
  const colours = shown ? logoColors(shown) : DEFAULT_LOGO;
  const preview = { "--logo-from": colours.from, "--logo-to": colours.to, "--logo-ink": colours.ink, "--logo-glow": `${colours.from}59` } as CSSProperties;
  const label = t("Logo-Farbe", "Logo colour");
  return (
    <SettingRow label={label} description={t("Für das Logo oben in der Seitenleiste und im Browser-Tab.", "For the logo at the top of the sidebar and in the browser tab.")} wide>
      <div className="look-accent">
        <div className="look-swatches" role="radiogroup" aria-label={label} onKeyDown={focusKeys}>
          <span className="look-logo-preview" style={preview} aria-hidden>
            <BrandMark size={28} />
          </span>
          <button type="button" role="radio" aria-checked={!own} tabIndex={own && SWATCHES.includes(own) ? -1 : 0} className={`button compact look-logo-follow${!own ? " active" : ""}`} disabled={!owner} onClick={() => onChange(null)}>
            {!own && <Check size={14} weight="bold" aria-hidden />}
            {t("Folgt dem Akzent", "Follows the accent")}
          </button>
          {SWATCHES.map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={own === c}
              tabIndex={own === c ? 0 : -1}
              aria-label={colorName(c, t)}
              title={`${colorName(c, t)} (${c})`}
              className={`look-swatch${own === c ? " active" : ""}`}
              style={{ "--swatch": c } as CSSProperties}
              disabled={!owner}
              onClick={() => onChange(c)}
            >
              {own === c && <Check size={14} weight="bold" aria-hidden />}
            </button>
          ))}
          <button
            type="button"
            className={`button compact look-custom${own && !SWATCHES.includes(own) ? " active" : ""}`}
            aria-expanded={pickerOpen}
            disabled={!owner}
            onClick={() => setPickerOpen((v) => !v)}
          >
            <Palette aria-hidden />
            {own && !SWATCHES.includes(own) ? <code>{own}</code> : t("Eigene Farbe", "Custom colour")}
          </button>
        </div>
        {pickerOpen && owner && (
          <div className="look-picker">
            <ColorPicker value={own ?? shown ?? "#3b3fd8"} onChange={(c) => onChange(c)} />
          </div>
        )}
      </div>
    </SettingRow>
  );
}

type Say = (de: string, en: string) => string;
function slotLabel(slot: FontSlot, t: Say) {
  return slot === "ui" ? t("Schrift der Oberfläche", "Interface font") : slot === "display" ? t("Schrift für Überschriften", "Heading font") : t("Schrift für Code", "Code font");
}
function slotDescription(slot: FontSlot, t: Say) {
  return slot === "ui"
    ? t("Menüs, Texte und Seiten.", "Menus, text and pages.")
    : slot === "display"
      ? t("Große Überschriften und Seiten, deren Schrift auf Serif gewechselt wurde.", "Large headings and pages whose font was changed to serif.")
      : t("Code und Codeblöcke.", "Code and code blocks.");
}

const CATEGORY_ORDER: Record<FontSlot, FontCategory[]> = { ui: ["sans", "serif", "mono"], display: ["serif", "sans", "mono"], mono: ["mono", "sans", "serif"] };
function FontSelect({ slot, value, fonts, disabled, onChange }: { slot: FontSlot; value: string; fonts: ThemeFont[]; disabled: boolean; onChange: (value: string) => void }) {
  const t = useT();
  const groupName = (c: FontCategory) => (c === "sans" ? t("Serifenlos", "Sans serif") : c === "serif" ? t("Mit Serifen", "Serif") : t("Monospace", "Monospace"));
  const fallback = bundledFont(DEFAULT_FONTS[slot])!;
  return (
    <Select id={`look-font-${slot}`} className={CONTROL.md} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
      <option value="" data-font={fontStack(slot, DEFAULT_FONTS[slot]) ?? undefined}>{`${t("Standard", "Default")} (${fallback.name})`}</option>
      <option value={SYSTEM_FONT} data-font={fontStack(slot, SYSTEM_FONT) ?? undefined}>
        {t("Systemschrift", "System font")}
      </option>
      {CATEGORY_ORDER[slot].map((category) => (
        <optgroup key={category} label={groupName(category)}>
          {BUNDLED_FONTS.filter((f) => f.category === category && f.id !== SYSTEM_FONT && f.id !== DEFAULT_FONTS[slot]).map((f) => (
            <option key={f.id} value={f.id} data-font={fontStack(slot, f.id) ?? undefined}>
              {f.name}
            </option>
          ))}
        </optgroup>
      ))}
      {fonts.length > 0 && (
        <optgroup label={t("Eigene Schriften", "Custom fonts")}>
          {fonts.map((f) => (
            <option key={f.id} value={`${CUSTOM_PREFIX}${f.id}`} data-font={fontStack(slot, `${CUSTOM_PREFIX}${f.id}`) ?? undefined}>
              {f.name}
            </option>
          ))}
        </optgroup>
      )}
    </Select>
  );
}

// A small page in the look being edited, light or dark: the variables are
// set on the card itself, so it shows the draft whatever the app shows.
function LookPreview({ theme, fonts, mode, label }: { theme: WorkspaceTheme; fonts: ThemeFont[]; mode: Mode; label: string }) {
  const t = useT();
  const s = backgroundPreset(theme.background)[mode];
  const base = DEFAULT_COLOURS[mode];
  const vars = themeVariables(normalizeTheme(theme), mode, fonts);
  const style = {
    "--bg": s.bg,
    "--surface": s.surface,
    "--sidebar": s.sidebar,
    "--hover": s.hover,
    "--border": s.border,
    "--text": base.text,
    "--muted": base.muted,
    "--blue": vars["--blue"] ?? base.blue,
    "--blue-light": vars["--blue-light"] ?? base.blueLight,
    "--on-accent": vars["--on-accent"] ?? base.onAccent,
    "--font-ui": vars["--font-ui"] ?? fontStack("ui", DEFAULT_FONTS.ui),
    "--font-display": vars["--font-display"] ?? fontStack("display", DEFAULT_FONTS.display),
    "--font-mono": vars["--font-mono"] ?? fontStack("mono", DEFAULT_FONTS.mono),
    fontFeatureSettings: vars["--font-ui"] ? "normal" : undefined,
    colorScheme: mode,
  } as CSSProperties;
  return (
    <figure className="look-preview" style={style} aria-label={t(`Vorschau: ${label}`, `Preview: ${label}`)}>
      <div className="look-preview-sidebar" aria-hidden>
        <span className="look-preview-item active">
          <TextAa size={13} /> {t("Projekte", "Projects")}
        </span>
        <span className="look-preview-item">{t("Journal", "Journal")}</span>
        <span className="look-preview-item">{t("Aufgaben", "Tasks")}</span>
      </div>
      <div className="look-preview-page">
        <span className="look-preview-title">{t("Frühjahrsplanung", "Spring planning")}</span>
        <p>{t("Nächste Schritte und Termine", "Next steps and dates")}</p>
        <span className="look-preview-link">{t("Zur Roadmap", "Open the roadmap")}</span>
        <code>{"const ready = true;"}</code>
        <span className="look-preview-actions">
          <span className="look-preview-button">{t("Teilen", "Share")}</span>
          <span className="look-preview-tag">{t("In Arbeit", "In progress")}</span>
        </span>
      </div>
      <figcaption>{label}</figcaption>
    </figure>
  );
}

// Uploaded faces: WOFF2, WOFF, TTF or OTF up to 5 MB, counted against the
// workspace's storage.
function FontUploads({ workspaceId, owner, fonts, theme, onLook }: { workspaceId: string; owner: boolean; fonts: ThemeFont[]; theme: WorkspaceTheme; onLook: (look: WorkspaceLook) => void }) {
  const t = useT();
  const { mutate, onError } = useUserSettings();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const upload = async (file: File) => {
    setBusy(true);
    try {
      const form = new FormData();
      form.append("workspaceId", workspaceId);
      form.append("file", file);
      form.append("name", file.name.replace(/\.[^.]+$/, ""));
      const response = await fetch("/api/workspace-fonts", { method: "POST", body: form, headers: idempotencyHeaders() });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || t("Hochladen fehlgeschlagen. Versuche es noch einmal.", "Upload failed. Try again."));
      onLook(await api<WorkspaceLook>("/api/command", { action: "workspace.look", workspaceId }));
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };
  const used = (id: string) => FONT_SLOTS.some((s) => theme.fonts?.[s] === `${CUSTOM_PREFIX}${id}`);
  return (
    <SettingGroup
      id="look-uploads"
      title={t("Eigene Schriften", "Custom fonts")}
      description={t(
        "Eine Hausschrift als WOFF2, WOFF, TTF oder OTF (bis 5 MB). Sie zählt zum Speicher des Arbeitsbereichs. Bitte nur Schriften hochladen, deren Lizenz die Nutzung im Web erlaubt.",
        "A house font as WOFF2, WOFF, TTF or OTF (up to 5 MB). It counts towards the workspace's storage. Please only upload fonts whose licence allows use on the web.",
      )}
      actions={
        owner && (
          <>
            <input ref={input} type="file" accept=".woff2,.woff,.ttf,.otf,font/woff2,font/woff,font/ttf,font/otf" hidden onChange={(e) => e.target.files?.[0] && void upload(e.target.files[0])} />
            <button type="button" className="button compact" disabled={busy} onClick={() => input.current?.click()}>
              <UploadSimple aria-hidden /> {busy ? t("Wird hochgeladen …", "Uploading …") : t("Schrift hochladen", "Upload font")}
            </button>
          </>
        )
      }
    >
      {fonts.length === 0 ? (
        <div className="look-uploads-empty">
          <EmptyState icon={<TextAa size={20} />} title={t("Noch keine eigenen Schriften", "No custom fonts yet")}>
            {t("Hochgeladene Schriften lassen sich oben für jeden Bereich der Oberfläche wählen.", "Uploaded fonts can be chosen above for any part of the interface.")}
          </EmptyState>
        </div>
      ) : (
        <ul className="look-uploads">
          {fonts.map((f) => (
            <li key={f.id}>
              <span className="look-upload-name" style={{ fontFamily: fontStack("ui", `${CUSTOM_PREFIX}${f.id}`) ?? undefined }}>
                {f.name}
              </span>
              <small>
                {f.format.toUpperCase()}
                {f.variable ? ` · ${t("variabel", "variable")}` : ""}
                {used(f.id) ? ` · ${t("in Verwendung", "in use")}` : ""}
              </small>
              {owner && (
                <button
                  type="button"
                  className="icon-button"
                  aria-label={t(`${f.name} löschen`, `Delete ${f.name}`)}
                  title={t("Löschen", "Delete")}
                  onClick={() =>
                    void (async () => {
                      if (!(await confirmDanger(t(`Schrift „${f.name}“ löschen? Wo sie gewählt ist, gilt wieder die Standardschrift.`, `Delete the font “${f.name}”? Where it is chosen, the default font applies again.`), t("Löschen", "Delete")))) return;
                      try {
                        onLook((await mutate({ action: "workspace.font.delete", workspaceId, fontId: f.id })) as WorkspaceLook);
                      } catch (e) {
                        onError((e as Error).message);
                      }
                    })()
                  }
                >
                  <Trash size={16} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </SettingGroup>
  );
}

// The workspace's own logo and icon (#1127, lib/branding.ts): on its shared
// links and publications (header, browser tab, link previews) and as the
// tab's icon while it is open. Owners change them; "Mit Flowplan" stays in
// the footer of shared pages.
type BrandAssets = { assets: { logo?: string; icon?: string } };
function WorkspaceBranding({ workspaceId, owner }: { workspaceId: string; owner: boolean }) {
  const t = useT();
  const { mutate, onError, onRefresh } = useUserSettings();
  const [assets, setAssets] = useState<BrandAssets["assets"]>({});
  const errorRef = useRef(onError);
  errorRef.current = onError;
  useEffect(() => {
    let live = true;
    api<BrandAssets>("/api/command", { action: "workspace.branding", workspaceId })
      .then((result) => live && setAssets(result.assets))
      .catch((e) => errorRef.current((e as Error).message));
    return () => {
      live = false;
    };
  }, [workspaceId]);
  const done = async (result: unknown) => {
    setAssets((result as BrandAssets).assets);
    // The sidebar and the tab show it at once.
    await onRefresh();
  };
  const upload = (slot: "logo" | "icon") => async (file: File) => {
    try {
      await done(await uploadBrandFile({ workspaceId }, slot, file, t("Hochladen fehlgeschlagen. Versuche es noch einmal.", "Upload failed. Try again.")));
    } catch (e) {
      onError((e as Error).message);
    }
  };
  const remove = (slot: "logo" | "icon") => async () => {
    try {
      await done(await mutate({ action: "workspace.branding.remove", workspaceId, slot }));
    } catch (e) {
      onError((e as Error).message);
    }
  };
  return (
    <SettingGroup
      id="look-branding"
      title={t("Logo und Symbol", "Logo and icon")}
      description={t(
        "Erscheinen auf geteilten Links und Veröffentlichungen dieses Arbeitsbereichs, in Link-Vorschauen und als Symbol im Browser-Tab, solange er offen ist. Der Hinweis „Mit Flowplan“ bleibt im Fuß geteilter Seiten.",
        "Shown on this workspace's shared links and publications, in link previews and as the browser tab's icon while it is open. The note “Made with Flowplan” stays in the footer of shared pages.",
      )}
    >
      <BrandAssetRow
        slot="logo"
        anchor="look-branding-logo"
        label={t("Logo", "Logo")}
        description={t("SVG, PNG oder WebP bis 1 MB. Ersetzt Flowplans Zeichen in der Seitenleiste und im Kopf geteilter Seiten.", "SVG, PNG or WebP up to 1 MB. Replaces Flowplan's mark in the sidebar and in the header of shared pages.")}
        url={assets.logo}
        editable={owner}
        onUpload={upload("logo")}
        onRemove={remove("logo")}
      />
      <BrandAssetRow
        slot="icon"
        anchor="look-branding-icon"
        label={t("Symbol", "Icon")}
        description={t("Quadratisch: SVG oder PNG/WebP ab 512 × 512 Pixel, bis 2 MB. Der Server erzeugt daraus alle Größen für Browser-Tab und Vorschauen.", "Square: SVG or PNG/WebP of at least 512 × 512 pixels, up to 2 MB. The server draws every size for the browser tab and previews from it.")}
        url={assets.icon}
        editable={owner}
        onUpload={upload("icon")}
        onRemove={remove("icon")}
      />
    </SettingGroup>
  );
}
