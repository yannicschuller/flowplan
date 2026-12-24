"use client";
// Settings → Darstellung → Themes (docs/specs/themes.md): the themes this
// person may use here – the built-in ones (K-Note, Klar, Lagune,
// Atelier), the instance's (installed by administrators), the workspace's
// (its owners') and their own – with the choice for oneself, the
// workspace's default (owners), "Duplizieren und bearbeiten", editing,
// export and import of a file, publishing to the marketplace and deleting.
// The editor and its live preview load only when opened (./theme-editor.tsx).
import "@/modules/settings/ui/themes.css";
import dynamic from "@/modules/ui/ui/lazy-view";
import { useCallback, useRef, useState } from "react";
import { z } from "zod";
import { CopySimple, DownloadSimple, PencilSimple, Trash, UploadSimple } from "@phosphor-icons/react";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { SettingGroup, SettingRow } from "@/modules/settings-kit/ui/settings-ui";
import { CONTROL } from "@/modules/ui/ui/form-primitives";
import { confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { showToast } from "@/modules/ui/ui/toast";
import { api } from "@/modules/ui/ui/ui";
import { PublishButton } from "@/modules/editor-kit/ui/marketplace";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { settingsError, useUserSettings } from "../user-context";
import { DEFAULT_THEME_ID, FLOWPLAN_THEME, ThemeError, editableCopy, portableTheme, readThemeFile, serializeTheme, themeFileName, themeName, type ThemeEntry, type ThemeFile } from "@/modules/appearance/ui-theme";
import type { ThemeFont } from "@/modules/appearance/workspace-theme";
import type { EditorScope } from "./theme-editor";

const ThemeEditor = dynamic(() => import("./theme-editor"), { ssr: false, loading: () => <p className="muted">…</p> });

type ListEntry = ThemeEntry & { editable: boolean };
type View = { themes: ListEntry[]; choice: string | null; workspaceDefault: string | null; active: string; source: string; canSetDefault: boolean; canInstall: boolean; fonts: ThemeFont[] };
const savedTheme = z.object({ id: z.string() });
type Editing = { theme: ThemeFile; id?: string; scopes: EditorScope[] | null; scope?: EditorScope };

// Where an entry is saved; a built-in one is not (it cannot be edited).
const savedScope = (scope: ThemeEntry["scope"]): EditorScope | undefined => (scope === "builtin" ? undefined : scope);

function Swatch({ theme }: { theme: ThemeFile }) {
  return (
    <span className="theme-swatch" aria-hidden>
      {(["light", "dark"] as const).map((mode) => {
        const c = theme.tokens.colors[mode];
        return (
          <svg key={mode} viewBox="0 0 48 32" width="48" height="32" className="theme-swatch-mode">
            <rect width="48" height="32" fill={c.bg} />
            <rect width="14" height="32" fill={c.sidebar} />
            <rect x="19" y="7" width="22" height="3" rx="1.5" fill={c.text} />
            <rect x="19" y="14" width="16" height="2" rx="1" fill={c.muted} />
            <rect x="19" y="21" width="12" height="5" rx="2" fill={c.accent} />
          </svg>
        );
      })}
    </span>
  );
}

function download(name: string, text: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export default function ThemesSection() {
  const t = useT();
  const locale = useLocale();
  const { boot, mutate, onError } = useUserSettings();
  const workspaceId = boot.workspace.id;
  const [view, setView] = useState<View | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const fetchView = useCallback((signal?: AbortSignal) => api<View>("/api/command", { action: "theme.list", workspaceId }, {}, signal), [workspaceId]);
  const failed = (e: Parameters<typeof settingsError>[0]) => onError(settingsError(e));
  useAbortableTask(fetchView, { onSuccess: setView, onError: failed });
  const load = async () => setView(await fetchView());

  const scopeLabel = (scope: ThemeEntry["scope"]) =>
    scope === "builtin" ? t("Eingebaut", "Built in") : scope === "instance" ? t("Instanz", "Instance") : scope === "workspace" ? t("Arbeitsbereich", "Workspace") : t("Eigenes", "Own");
  // Built-in names and descriptions are in the catalogues (modules/appearance/ui-theme.ts); the others as written.
  const nameOf = (e: ThemeEntry) => {
    const theme = e.theme ?? FLOWPLAN_THEME;
    // "Clear" is also a button ("Leeren"); a theme file's name carries no context.
    if (e.scope === "builtin" && e.id === "clear") return t("Klar", "Clear||theme");
    return e.scope === "builtin" ? t(theme.name.de || theme.name.en || "", theme.name.en || "") : themeName(theme, locale);
  };
  const newScopes = (v: View): EditorScope[] => ["user", ...(v.canSetDefault ? (["workspace"] as const) : []), ...(v.canInstall ? (["instance"] as const) : [])];

  async function choose(themeId: string | null) {
    setBusy(true);
    try {
      await mutate({ action: "theme.choose", workspaceId, themeId });
      await load();
    } catch (e) {
      failed(e);
    } finally {
      setBusy(false);
    }
  }
  async function setDefault(themeId: string) {
    setBusy(true);
    try {
      await mutate({ action: "workspace.uiTheme", workspaceId, themeId: themeId === DEFAULT_THEME_ID ? null : themeId });
      await load();
    } catch (e) {
      failed(e);
    } finally {
      setBusy(false);
    }
  }
  async function save(theme: ThemeFile, scope: EditorScope, apply: boolean) {
    if (!editing) return;
    setBusy(true);
    try {
      const saved = savedTheme.parse(await mutate({ action: "theme.save", workspaceId, ...(editing.id ? { id: editing.id } : { scope }), theme: scope === "workspace" ? theme : portableTheme(theme) }));
      if (apply) await mutate({ action: "theme.choose", workspaceId, themeId: saved.id });
      setEditing(null);
      await load();
      showToast({ text: apply ? t("Theme gespeichert und angewendet.", "Theme saved and applied.") : t("Theme gespeichert.", "Theme saved."), tone: "info" });
    } catch (e) {
      failed(e);
    } finally {
      setBusy(false);
    }
  }
  async function remove(entry: ListEntry) {
    if (!(await confirmDanger(t(`„${nameOf(entry)}“ löschen? Wer es verwendet, sieht wieder das Theme des Arbeitsbereichs.`, `Delete “${nameOf(entry)}”? Whoever uses it sees the workspace's theme again.`), t("Löschen", "Delete")))) return;
    setBusy(true);
    try {
      await mutate({ action: "theme.delete", id: entry.id });
      await load();
    } catch (e) {
      failed(e);
    } finally {
      setBusy(false);
    }
  }
  async function importFile(file: File) {
    try {
      if (file.size > 64 * 1024) throw new ThemeError("", "too-large");
      const theme = readThemeFile(await file.text());
      setEditing({ theme, scopes: view ? newScopes(view) : null });
    } catch (e) {
      const code = e instanceof ThemeError ? e.code : "invalid";
      onError(
        code === "contrast"
          ? t("Der Text dieses Themes wäre nicht gut lesbar (Kontrast unter 4,5 : 1).", "The text of this theme would be hard to read (contrast below 4.5:1).")
          : code === "too-large"
            ? t("Das Theme ist größer als 16 KB.", "The theme is larger than 16 KB.")
            : t("Das ist keine gültige Theme-Datei (flowplan.theme).", "This is not a valid theme file (flowplan.theme)."),
      );
    }
  }

  if (editing && view)
    return (
      <SettingGroup id="theme-editor" title={editing.id ? t("Theme bearbeiten", "Edit theme") : t("Neues Theme", "New theme")}>
        <ThemeEditor initial={editing.theme} scopes={editing.id ? null : editing.scopes} savedIn={editing.scope} fonts={view.fonts} busy={busy} onCancel={() => setEditing(null)} onSave={(theme, scope, apply) => { save(theme, scope, apply).catch(failed); }} />
      </SettingGroup>
    );

  const workspaceChoices = view?.themes.filter((e) => e.scope !== "user") ?? [];
  const activeName = view ? nameOf(view.themes.find((e) => e.id === (view.workspaceDefault ?? DEFAULT_THEME_ID)) ?? view.themes[0]) : "";
  return (
    <SettingGroup
      id="themes"
      title={t("Themes", "Themes")}
      description={t(
        "Farben, Schriften und Größen der ganzen Oberfläche. Hell oder dunkel bleibt deine Wahl; mit „K-Note“ gilt das Erscheinungsbild des Arbeitsbereichs.",
        "Colours, typefaces and sizes of the whole interface. Light or dark stays your choice; with “K-Note” the workspace's appearance applies.",
      )}
    >
      {!view ? (
        <p className="muted">{t("Wird geladen …", "Loading …")}</p>
      ) : (
        <>
          <SettingRow anchor="theme-choice" id="theme-choice-select" label={t("Dein Theme", "Your theme")} description={t("In allen Arbeitsbereichen und auf allen Geräten.", "In every workspace and on every device.")}>
            <Select id="theme-choice-select" className={CONTROL.md} value={view.choice ?? ""} disabled={busy} onChange={(e) => { choose(e.target.value || null).catch(failed); }}>
              <option value="">{t(`Wie der Arbeitsbereich (${activeName})`, `As the workspace (${activeName})`)}</option>
              {view.themes.map((e) => (
                <option key={e.id} value={e.id}>
                  {nameOf(e)} · {scopeLabel(e.scope)}
                </option>
              ))}
            </Select>
          </SettingRow>
          {view.canSetDefault && (
            <SettingRow anchor="workspace-theme-default" id="workspace-theme-select" label={t("Standard des Arbeitsbereichs", "The workspace's default")} description={t("Für alle, die kein eigenes Theme gewählt haben.", "For everyone who hasn't chosen a theme of their own.")}>
              <Select id="workspace-theme-select" className={CONTROL.md} value={view.workspaceDefault ?? DEFAULT_THEME_ID} disabled={busy} onChange={(e) => { setDefault(e.target.value).catch(failed); }}>
                {workspaceChoices.map((e) => (
                  <option key={e.id} value={e.id}>
                    {nameOf(e)} · {scopeLabel(e.scope)}
                  </option>
                ))}
              </Select>
            </SettingRow>
          )}
          <ul className="theme-list" aria-label={t("Verfügbare Themes", "Available themes")}>
            {view.themes.map((entry) => {
              const theme = entry.theme ?? FLOWPLAN_THEME;
              const active = entry.id === view.active;
              const description =
                entry.scope === "builtin" && theme.description?.en
                  ? t(theme.description.de || theme.description.en, theme.description.en)
                  : locale === "de"
                    ? theme.description?.de || theme.description?.en
                    : theme.description?.en || theme.description?.de;
              return (
                <li key={entry.id} className={`theme-card${active ? " active" : ""}`} data-theme-id={entry.id}>
                  <Swatch theme={theme} />
                  <span className="theme-card-text">
                    <strong>{nameOf(entry)}</strong>
                    <small className="muted">
                      {scopeLabel(entry.scope)}
                      {active ? ` · ${t("Aktiv", "Active")}` : ""}
                    </small>
                    {description && <small>{description}</small>}
                  </span>
                  <span className="theme-card-actions">
                    {!active && (
                      <button type="button" className="button compact" disabled={busy} onClick={() => { choose(entry.id).catch(failed); }}>
                        {t("Verwenden", "Use")}
                      </button>
                    )}
                    <button type="button" className="icon-button" title={t("Duplizieren und bearbeiten", "Duplicate and edit")} aria-label={t(`${nameOf(entry)} duplizieren und bearbeiten`, `Duplicate and edit ${nameOf(entry)}`)} onClick={() => setEditing({ theme: editableCopy(entry), scopes: newScopes(view) })}>
                      <CopySimple size={17} />
                    </button>
                    {entry.editable && entry.theme && (
                      <button type="button" className="icon-button" title={t("Bearbeiten", "Edit")} aria-label={t(`${nameOf(entry)} bearbeiten`, `Edit ${nameOf(entry)}`)} onClick={() => setEditing({ theme: entry.theme!, id: entry.id, scopes: null, scope: savedScope(entry.scope) })}>
                        <PencilSimple size={17} />
                      </button>
                    )}
                    {entry.theme && (
                      <button type="button" className="icon-button" title={t("Als Datei exportieren", "Export as a file")} aria-label={t(`${nameOf(entry)} als Datei exportieren`, `Export ${nameOf(entry)} as a file`)} onClick={() => download(themeFileName(entry.theme!), serializeTheme(entry.theme!))}>
                        <DownloadSimple size={17} />
                      </button>
                    )}
                    {entry.editable && entry.theme && (
                      <PublishButton config={boot.instance?.marketplace} source={{ kind: "theme", workspaceId, id: entry.id, title: nameOf(entry), theme: entry.theme }} className="button compact theme-publish" label={t("Veröffentlichen …", "Publish …")} />
                    )}
                    {entry.editable && (
                      <button type="button" className="icon-button" title={t("Löschen", "Delete")} aria-label={t(`${nameOf(entry)} löschen`, `Delete ${nameOf(entry)}`)} disabled={busy} onClick={() => { remove(entry).catch(failed); }}>
                        <Trash size={17} />
                      </button>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
          <div className="theme-list-actions">
            <button type="button" className="button compact" onClick={() => fileInput.current?.click()}>
              <UploadSimple aria-hidden /> {t("Theme aus Datei importieren …", "Import a theme from a file …")}
            </button>
            <input
              ref={fileInput}
              type="file"
              accept=".json,application/json"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) importFile(file).catch(failed);
              }}
            />
          </div>
        </>
      )}
    </SettingGroup>
  );
}
