"use client";
// The live preview of the theme editor (Settings → Darstellung → Themes,
// docs/specs/themes.md): the app's own components – buttons, fields, chips,
// a menu, a dialog, a callout, a document with heading, quote and code, a
// table, a board card, a calendar cell and the sidebar's rows – in the
// light and the dark mode side by side, with the theme's variables set on
// each pane only (lib/ui-theme.ts uiThemeCss with the pane as its scope).
// Each pane is a full-size window (1024 × 640, as the app at that size)
// scaled down to the column's width, so the proportions are the app's own.
// The app itself changes only on "Übernehmen".
import { useEffect, useId, useMemo, useRef } from "react";
import { CalendarBlank, CaretDown, DotsThree, Gear, House, MagnifyingGlass, NotePencil, Plus, Question, ShareNetwork, Star, Tray } from "@phosphor-icons/react";
import { useT } from "../../i18n";
import { switchesOf, uiThemeCss, type ThemeFile } from "@/lib/ui-theme";
import { DEFAULT_FONTS, FONT_SLOTS, customFontId, fontStack } from "@/lib/theme-fonts";
import { appFontUrl, fontFaceRule, type ThemeFont } from "@/lib/workspace-theme";

// Flowplan's own faces for the slots a theme leaves alone (app/globals.css):
// without them a pane would take over the faces the app shows right now.
const OWN_FACES = `--font-ui:${fontStack("ui", DEFAULT_FONTS.ui)};--font-display:${fontStack("display", DEFAULT_FONTS.display)};--font-mono:${fontStack("mono", DEFAULT_FONTS.mono)};--font-page-serif:Georgia, serif;--font-display-weight:400;font-feature-settings:"ss01", "cv05"`;

function Pane({ theme, mode, fonts }: { theme: ThemeFile; mode: "light" | "dark"; fonts: ThemeFont[] }) {
  const t = useT();
  const raw = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const scope = `#tp-${raw}-${mode}`;
  const css = useMemo(() => `${scope}{${OWN_FACES}}\n${uiThemeCss(theme, fonts, scope)}`, [theme, fonts, scope]);
  const s = switchesOf(theme.switches);
  const pane = useRef<HTMLElement>(null);
  // The window's scale: the pane's width over the window's (app/themes.css).
  useEffect(() => {
    const el = pane.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const fit = () => el.style.setProperty("--preview-scale", String(el.clientWidth / PREVIEW_WIDTH));
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return (
    <section ref={pane} id={scope.slice(1)} className="theme-preview-pane" data-theme={mode} aria-label={mode === "light" ? t("Hell", "Light") : t("Dunkel", "Dark")}>
      <style dangerouslySetInnerHTML={{ __html: css }} />
      <div className="theme-preview-app">
        <aside className="theme-preview-sidebar" data-layout={s.sidebarLayout} data-quiet={s.quietActiveRow ? "" : undefined}>
          {s.sidebarLayout === "plain" ? (
            <div className="theme-preview-head">
              <span className="theme-preview-icon" />
              <span className="theme-preview-spacer" />
              <Tray size={16} aria-hidden />
              <NotePencil size={16} aria-hidden />
            </div>
          ) : (
            <>
              <div className="theme-preview-workspace">
                <span className="workspace-letter small">N</span>
                <span>Northwind</span>
                <CaretDown size={12} aria-hidden />
              </div>
              <span className="button primary theme-preview-new">
                <Plus size={14} aria-hidden /> {t("Neue Seite", "New page")}
              </span>
            </>
          )}
          <span className="theme-preview-search">
            <MagnifyingGlass size={14} aria-hidden /> {t("Suchen …", "Search …")}
          </span>
          <span className="theme-preview-row">
            <House size={15} aria-hidden /> {t("Startseite", "Home")}
          </span>
          <span className="theme-preview-section">{t("Teamraum", "Teamspace")}</span>
          <span className="theme-preview-row">📘 {t("Handbuch", "Handbook")}</span>
          <span className="theme-preview-row selected">🚀 {t("Projektstart", "Project kickoff")}</span>
          <span className="theme-preview-row">🗓️ {t("Wochenplan", "Weekly plan")}</span>
          <span className="theme-preview-row">📊 {t("Kennzahlen", "Key figures")}</span>
          <span className="theme-preview-row">💡 {t("Ideen", "Ideas")}</span>
          <span className="theme-preview-section">{t("Privat", "Private")}</span>
          <span className="theme-preview-row">📓 {t("Journal", "Journal")}</span>
          <span className="theme-preview-row">📚 {t("Leseliste", "Reading list")}</span>
          {s.sidebarFooter ? (
            <span className="theme-preview-foot">
              <span className="workspace-letter small">N</span>
              <span className="theme-preview-spacer">Northwind</span>
              <Gear size={15} aria-hidden />
              <Question size={15} aria-hidden />
            </span>
          ) : (
            <span className="theme-preview-tools">
              <Gear size={15} aria-hidden />
              <Question size={15} aria-hidden />
              <Star size={15} aria-hidden />
              <DotsThree size={15} aria-hidden />
            </span>
          )}
        </aside>
        <div className="theme-preview-main">
          <div className="theme-preview-topbar" data-quiet={s.topbar === "quiet" ? "" : undefined}>
            <span className="theme-preview-crumbs">
              {s.topbar !== "quiet" && <>Northwind <span className="theme-preview-crumb-divider">/</span> </>}
              {t("Teamraum", "Teamspace")} <span className="theme-preview-crumb-divider">/</span> <span className="theme-preview-crumb-current">{t("Projektstart", "Project kickoff")}</span>
            </span>
            <span className="theme-preview-spacer" />
            {s.topbar === "quiet" && <span className="theme-preview-edited">{t("Bearbeitet vor 6 Min.", "Edited 6 min ago")}</span>}
            <span className="button theme-preview-share">
              <ShareNetwork size={14} aria-hidden /> {t("Teilen", "Share")}
            </span>
            <DotsThree size={18} aria-hidden />
          </div>
          <div className="theme-preview-page">
            <div className="theme-preview-title">{t("Projektstart", "Project kickoff")}</div>
            <div className="document-editor theme-preview-doc">
              <p>{t("Ein kurzer Absatz mit einem ", "A short paragraph with a ")}<a href="#theme-preview" onClick={(e) => e.preventDefault()}>{t("Link", "link")}</a>.</p>
              <h2>{t("Warum wir das machen", "Why we are doing this")}</h2>
              <div className="callout">💡 {t("Ein Hinweis in der Akzentfläche.", "A note on the accent's tint.")}</div>
              <blockquote>{t("Ein Zitat, ruhig gesetzt.", "A quote, set calmly.")}</blockquote>
              <pre>
                <code>{"const theme = 'clear';"}</code>
              </pre>
            </div>
            <div className="theme-preview-controls">
              <span className="button primary">{t("Speichern", "Save")}</span>
              <span className="button">{t("Abbrechen", "Cancel")}</span>
              <input className="theme-preview-field" readOnly tabIndex={-1} aria-hidden value={t("Ein Feld", "A field")} />
              <span className="tag tag-blue">{t("Geplant", "Planned")}</span>
              <span className="tag tag-green">{t("Fertig", "Done")}</span>
            </div>
            <table className="data-table theme-preview-table">
              <thead>
                <tr>
                  <th>{t("Name", "Name")}</th>
                  <th>{t("Status", "Status")}</th>
                  <th>{t("Fällig", "Due")}</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>{t("Entwurf", "Draft")}</td>
                  <td>
                    <span className="tag tag-blue">{t("In Arbeit", "In progress")}</span>
                  </td>
                  <td>12.</td>
                </tr>
                <tr>
                  <td>{t("Prüfung", "Review||page")}</td>
                  <td>
                    <span className="tag">{t("Offen", "Open||status")}</span>
                  </td>
                  <td>14.</td>
                </tr>
              </tbody>
            </table>
            <div className="theme-preview-cards">
              <div className="record-card theme-preview-card">
                <strong>{t("Kundenportal", "Client portal")}</strong>
                <span className="tag tag-blue">{t("Geplant", "Planned")}</span>
              </div>
              <div className="calendar-day theme-preview-day">
                <span className="theme-preview-daynum">14</span>
                <span className="theme-preview-event">
                  <CalendarBlank size={12} aria-hidden /> {t("Kickoff", "Kickoff")}
                </span>
              </div>
            </div>
          </div>
          {/* Open over the page, as the "…" menu and a question would be. */}
          <div className="dropdown theme-preview-menu" role="presentation">
            <span className="dropdown-item">
              <Star size={14} aria-hidden /> {t("Favorit", "Favourite")}
            </span>
            <span className="dropdown-item theme-preview-hover">
              <NotePencil size={14} aria-hidden /> {t("Umbenennen", "Rename")}
            </span>
          </div>
          <div className="theme-preview-dialog">
            <strong>{t("Seite löschen?", "Delete the page?")}</strong>
            <span>{t("Sie kommt in den Papierkorb.", "It goes to the trash.")}</span>
            <span className="theme-preview-dialog-actions">
              <span className="button">{t("Abbrechen", "Cancel")}</span>
              <span className="button primary">{t("Löschen", "Delete")}</span>
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}

// The size of the window each pane shows, before it is scaled down.
const PREVIEW_WIDTH = 1024;

export function ThemePreview({ theme, fonts = [] }: { theme: ThemeFile; fonts?: ThemeFont[] }) {
  // The uploaded faces in use: the app declares only those it shows itself.
  const used = new Set(FONT_SLOTS.map((slot) => customFontId(theme.tokens.fonts?.[slot])));
  const faces = fonts.filter((f) => used.has(f.id)).map((f) => fontFaceRule(f, appFontUrl(f.id))).join("\n");
  return (
    <div className="theme-preview" aria-hidden inert>
      {faces && <style dangerouslySetInnerHTML={{ __html: faces }} />}
      <Pane theme={theme} mode="light" fonts={fonts} />
      <Pane theme={theme} mode="dark" fonts={fonts} />
    </div>
  );
}
