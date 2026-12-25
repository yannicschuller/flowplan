"use client";
// The sidebar of the settings (#532): "Übersicht" (the start page), the
// personal groups – Persönlich, Verbindungen, Arbeitsbereich, Hilfe & Info –
// and, for admins only, the instance's groups under the heading "Instanz",
// led by its own "Übersicht" (#settings/instance, #832) outside the folds.
// Wide screens: a sticky column next to the section, with a search while a
// section is open (the start page has its own). Phones: #settings is the
// search and this list, one line of facts per section, led by "Übersicht"
// (the start page's cards, #settings/overview); each opens full screen.
// Each group folds by its heading (#744, lib/settings-nav-groups.ts): the
// choice is remembered on the device; the group of the open section can't
// be folded (its toggle is disabled) and search results never fold.
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowsInLineVertical, ArrowsOutLineVertical, CaretDown, CaretRight, MagnifyingGlass, ShieldCheck, SquaresFour } from "@phosphor-icons/react";
import { settingsHash, type GroupMeta, type Text } from "@/lib/settings-sections";
import { searchSettings } from "@/lib/settings-search";
import { openDesktopSettings, useDesktopSettings } from "@/lib/desktop-settings";
import { openMobileSettings, useMobileSettings } from "@/lib/native-app";
import { NAV_GROUPS_STORAGE_KEY, allGroupsOpen, isGroupOpen, navGroupKey, parseNavGroups, serializeNavGroups, setAllGroups, setGroupOpen, type NavGroupState } from "@/lib/settings-nav-groups";
import { SETTINGS_OVERVIEW } from "@/lib/settings-back";
import { useT } from "../i18n";
import { Sparkline } from "../sparkline";
import type { TileSummary } from "./shell";
import type { SectionDef } from "./registry";

// A small picture of a section's facts on phones: a trend or a meter.
function MiniVisual({ summary }: { summary?: TileSummary }) {
  if (!summary) return null;
  if (summary.spark && summary.spark.filter((v) => typeof v === "number").length >= 2)
    return (
      <span className="sv-mini spark">
        <Sparkline values={summary.spark} label={summary.sparkLabel || ""} tone={summary.sparkTone} height={22} />
      </span>
    );
  const meter = summary.meter ?? summary.bars?.find((b) => b.share !== null)?.share ?? undefined;
  if (meter === undefined || meter === null) return null;
  return (
    <span className="sv-mini meter">
      <progress max={1000} value={Math.round(Math.min(1, meter) * 1000)} aria-label={summary.meterLabel || summary.line || ""} />
    </span>
  );
}

export function SettingsNav({
  sections,
  searchable,
  groups,
  groupName,
  current,
  home,
  summaryOf,
  tx,
  searchOn,
}: {
  // What the list shows (personal sections up to the person's level, the
  // instance's for admins) and what the search finds (every level).
  sections: SectionDef[];
  searchable: SectionDef[];
  groups: GroupMeta[];
  groupName: (g: GroupMeta) => string;
  current: SectionDef | null;
  // Which overview is open: the start page or the instance's.
  home: "settings" | "admin" | null;
  summaryOf: (s: SectionDef) => TileSummary | undefined;
  tx: (text: Text) => string;
  // The search in the sidebar (wide screens, a section open).
  searchOn: boolean;
}) {
  const t = useT();
  const [query, setQuery] = useState("");
  const desktop = useDesktopSettings();
  const mobile = useMobileSettings();
  const results = useMemo(() => (searchOn && query.trim() ? searchSettings(searchable, query, tx, { desktop, mobile }) : null), [searchOn, query, searchable, tx, desktop, mobile]);
  const nav = useRef<HTMLDivElement>(null);
  // The current section stays in sight in a long sidebar.
  useEffect(() => {
    const el = nav.current?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!el || !nav.current || nav.current.scrollHeight <= nav.current.clientHeight) return;
    const box = nav.current.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    if (r.top < box.top || r.bottom > box.bottom) nav.current.scrollTop += r.top - box.top - box.height / 3;
  }, [current?.id, current?.area]);
  // The folded groups: the defaults on the first paint (server and client
  // agree), the device's choices read after mount.
  const [folds, setFolds] = useState<NavGroupState>({});
  useEffect(() => {
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(NAV_GROUPS_STORAGE_KEY);
    } catch {}
    if (stored) setFolds(parseNavGroups(stored));
  }, []);
  const change = (next: NavGroupState) => {
    setFolds(next);
    try {
      localStorage.setItem(NAV_GROUPS_STORAGE_KEY, serializeNavGroups(next));
    } catch {}
  };
  const currentKey = current ? navGroupKey({ area: current.area, id: current.group }) : null;
  const shown = groups.filter((g) => sections.some((s) => s.group === g.id && s.area === g.area));
  const allOpen = allGroupsOpen(folds, shown, currentKey);
  const foldAllLabel = allOpen ? t("Alle zuklappen", "Collapse all") : t("Alle aufklappen", "Expand all");
  let instanceHeading = false;
  return (
    <nav className="sv-side" aria-label={t("Bereiche der Einstellungen", "Settings sections")} data-search={searchOn ? "true" : "false"}>
      {/* The card keeps its rounded corners and clips; the list scrolls in
          here, so a classic scrollbar runs inside the rounded border
          instead of squaring off its right corners (#825, as #205). */}
      <div ref={nav} className="sv-side-scroll">
        {searchOn && (
          <div className="sv-side-top">
            <div className="settings-search sv-side-search" role="search">
              <MagnifyingGlass size={16} aria-hidden />
              <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("Suchen …", "Search …")} aria-label={t("Einstellung suchen", "Search settings")} />
            </div>
          </div>
        )}
        {results ? (
          <ul className="sv-side-list">
            {results.length === 0 && <li className="sv-side-empty">{t("Nichts gefunden.", "Nothing found.")}</li>}
            {results.map((r, i) => (
              <li key={`${r.section.area}-${r.section.id}-${i}`}>
                <a
                  href={settingsHash({ area: r.section.area, section: r.section.id, anchor: r.anchor })}
                  onClick={(e) => {
                    // A setting of the desktop or phone app itself: its own settings.
                    if ((r.entry?.desktop && openDesktopSettings(r.entry.desktop)) || (r.entry?.mobile && openMobileSettings())) e.preventDefault();
                    setQuery("");
                  }}
                >
                  <r.section.Icon size={17} aria-hidden />
                  <span className="sv-side-text">
                    <span>{r.entry ? tx(r.entry.title) : tx(r.section.title)}</span>
                    <small className="sv-side-place">
                      {r.section.area === "admin" ? `${t("Instanz", "Instance")} › ` : ""}
                      {r.entry?.desktop ? t("Desktop-App", "Desktop app") : r.entry?.mobile ? t("App-Einstellungen", "App settings") : r.entry ? tx(r.section.title) : tx(r.section.description)}
                    </small>
                  </span>
                </a>
              </li>
            ))}
          </ul>
        ) : (
          <>
            {/* "Übersicht" and, on its right, one icon button that folds or
                unfolds every group (#826). */}
            <ul className="sv-side-list sv-side-home">
              <li>
                <a className="sv-side-start" href={settingsHash({ area: "settings" })} aria-current={home === "settings" ? "page" : undefined}>
                  <SquaresFour size={17} aria-hidden />
                  <span className="sv-side-text">
                    <span>{t("Übersicht", "Overview")}</span>
                  </span>
                </a>
                {/* Narrow: #settings is this list, its cards a page of their own. */}
                <a className="sv-side-overview" href={`#${SETTINGS_OVERVIEW}`}>
                  <SquaresFour size={17} aria-hidden />
                  <span className="sv-side-text">
                    <span>{t("Übersicht", "Overview")}</span>
                    <small>{t("Konto, Speicher, Arbeitsbereich", "Account, storage, workspace")}</small>
                  </span>
                  <CaretRight size={14} className="sv-side-caret" aria-hidden />
                </a>
                {shown.length > 1 && (
                  <button type="button" className="sv-side-fold-all" aria-label={foldAllLabel} title={foldAllLabel} onClick={() => change(setAllGroups(folds, shown, !allOpen))}>
                    {allOpen ? <ArrowsInLineVertical size={16} aria-hidden /> : <ArrowsOutLineVertical size={16} aria-hidden />}
                  </button>
                )}
              </li>
            </ul>
            {shown.map((g) => {
              const items = sections.filter((s) => s.group === g.id && s.area === g.area);
              const key = navGroupKey(g);
              const open = isGroupOpen(folds, g, currentKey);
              const locked = key === currentKey;
              const showInstance = g.area === "admin" && !instanceHeading;
              if (showInstance) instanceHeading = true;
              return (
                <div key={key} className="sv-side-group" data-area={g.area} data-open={open ? "true" : "false"}>
                  {showInstance && (
                    <>
                      <h2 className="sv-side-scope" id="settings-nav-instance">
                        <ShieldCheck size={14} aria-hidden />
                        {t("Instanz", "Instance")}
                        <span>{t("nur für Admins", "admins only")}</span>
                      </h2>
                      {/* The instance's overview (#832): outside the folds. */}
                      <ul className="sv-side-list sv-side-instance-home" aria-labelledby="settings-nav-instance">
                        <li>
                          <a href={settingsHash({ area: "admin" })} data-area="admin" data-section="overview" aria-current={home === "admin" ? "page" : undefined}>
                            <SquaresFour size={17} aria-hidden />
                            <span className="sv-side-text">
                              <span>{t("Übersicht", "Overview")}</span>
                              <small>{t("Zustand und Live-Diagramme", "State and live charts")}</small>
                            </span>
                            <CaretRight size={14} className="sv-side-caret" aria-hidden />
                          </a>
                        </li>
                      </ul>
                    </>
                  )}
                  <h3 id={`settings-nav-${key}`}>
                    <button
                      type="button"
                      className="sv-side-fold"
                      aria-expanded={open}
                      aria-controls={`settings-nav-list-${key}`}
                      disabled={locked}
                      title={locked ? t("Der geöffnete Bereich bleibt sichtbar.", "The open section stays visible.") : undefined}
                      onClick={() => change(setGroupOpen(folds, g, !open))}
                    >
                      <span>{groupName(g)}</span>
                      <CaretDown size={14} className="sv-side-fold-caret" aria-hidden />
                    </button>
                  </h3>
                  <ul id={`settings-nav-list-${key}`} className="sv-side-list" aria-labelledby={`settings-nav-${key}`} hidden={!open}>
                    {items.map((s) => {
                      const summary = summaryOf(s);
                      return (
                        <li key={`${s.area}-${s.id}`}>
                          <a href={settingsHash({ area: s.area, section: s.id })} data-section={s.id} data-area={s.area} aria-current={current && current.id === s.id && current.area === s.area ? "page" : undefined}>
                            <s.Icon size={17} aria-hidden />
                            <span className="sv-side-text">
                              <span>{tx(s.title)}</span>
                              <small>{summary?.line || tx(s.description)}</small>
                            </span>
                            {summary?.badge && summary.tone && summary.tone !== "off" && summary.tone !== "info" && (
                              <span className={`sv-side-dot tone-${summary.tone}`} role="img" aria-label={summary.badge} />
                            )}
                            <MiniVisual summary={summary} />
                            <CaretRight size={14} className="sv-side-caret" aria-hidden />
                          </a>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })}
          </>
        )}
      </div>
    </nav>
  );
}
