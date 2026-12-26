"use client";
// The sidebar of the settings (#532): "Übersicht" (the start page), the
// personal groups – Persönlich, Verbindungen, Arbeitsbereich, Hilfe & Info –
// and, for admins only, the instance's groups under the heading "Instanz",
// led by its own "Übersicht" (#settings/instance, #832) outside the folds.
// Wide screens: a sticky column next to the section, with a search while a
// section is open (the start page has its own). Phones: #settings is the
// search and this list, one line of facts per section, led by "Übersicht"
// (the start page's cards, #settings/overview); each opens full screen.
// Each group folds by its heading (#744, modules/settings/settings-nav-groups.ts): the
// choice is remembered on the device; the group of the open section can't
// be folded (its toggle is disabled) and search results never fold.
import { useRef, useState, useSyncExternalStore, useMemo } from "react";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { ArrowsInLineVertical, ArrowsOutLineVertical, CaretDown, CaretRight, MagnifyingGlass, ShieldCheck, SquaresFour } from "@phosphor-icons/react";
import { settingsHash, type GroupMeta, type Text } from "@/modules/settings-kit/settings-sections";
import { searchSettings } from "@/modules/settings/settings-search";
import { openDesktopSettings, useDesktopSettings } from "@/modules/ui/desktop-settings";
import { openMobileSettings, useMobileSettings } from "@/modules/ui/native-app";
import { NAV_GROUPS_STORAGE_KEY, allGroupsOpen, isGroupOpen, navGroupKey, parseNavGroups, serializeNavGroups, setAllGroups, setGroupOpen, type NavGroupState } from "@/modules/settings/settings-nav-groups";
import { SETTINGS_OVERVIEW } from "@/modules/settings-kit/settings-back";
import { useT } from "@/modules/i18n/ui/i18n";
import { Sparkline } from "@/modules/ui/ui/sparkline";
import { cn } from "@/modules/ui/cn";
import type { TileSummary } from "./shell";
import type { SectionDef } from "./registry";

// The sidebar's parts (Tailwind; the old CSS is app/settings-screen.css,
// modules/settings/ui/settings.tsx has the screen's grid). LIST: a list of
// links; in a group it is a card of its own on phones (GROUP_LIST). LINK: an
// entry; on phones a finger-sized line in the text colour, its icon blue.
// GROUP_SMALL: an entry's facts under its title, phones only (the rule
// .sv-side-text small of the old CSS, shared with start.tsx, hides it).
const LIST = "display-grid m-0 list-none grid-cols-1 gap-0.5 p-0";
const GROUP_LIST = cn(
  LIST,
  "main-narrow:overflow-hidden main-narrow:rounded-[0.875rem] main-narrow:border main-narrow:border-border main-narrow:bg-background main-narrow:[&_li+li]:border-t main-narrow:[&_li+li]:border-t-border",
);
const LINK = cn(
  "flex min-h-(--sidebar-list-height) items-center gap-(--sidebar-list-gap) rounded-(--sidebar-list-radius) px-2.25 py-1 text-base font-medium text-(--sidebar-list-text) no-underline",
  "[&>svg:first-child]:size-(--sidebar-list-icon-size) [&>svg:first-child]:shrink-0 [&>svg:first-child]:text-(--sidebar-list-icon) hover-any:not-aria-[current=page]:bg-(--sidebar-list-hover) aria-[current=page]:bg-(--sidebar-list-active) aria-[current=page]:font-semibold aria-[current=page]:text-foreground",
  "main-narrow:min-h-14 main-narrow:rounded-none main-narrow:px-3 main-narrow:py-2 main-narrow:text-lg main-narrow:text-foreground main-narrow:[&>svg:first-child]:text-primary main-narrow:aria-[current=page]:[background:none] main-narrow:aria-[current=page]:font-normal main-narrow:aria-[current=page]:text-foreground",
);
const GROUP_SMALL = "main-narrow:block main-narrow:truncate";
const CARET = "hidden main-narrow:inline-flex main-narrow:text-muted-foreground";

// A small picture of a section's facts on phones: a trend or a meter.
function MiniVisual({ summary }: { summary?: TileSummary }) {
  if (!summary) return null;
  if (summary.spark && summary.spark.filter(Number.isFinite).length >= 2)
    return (
      <span className="sv-mini hidden w-18 shrink-0 items-center main-narrow:inline-flex [&_.sparkline]:w-full">
        <Sparkline values={summary.spark} label={summary.sparkLabel || ""} tone={summary.sparkTone} height={22} />
      </span>
    );
  const meter = summary.meter ?? summary.bars?.find((b) => b.share !== null)?.share ?? undefined;
  if (meter === undefined || meter === null) return null;
  return (
    <span className="sv-mini hidden w-14 shrink-0 items-center main-narrow:inline-flex">
      <progress max={1000} value={Math.round(Math.min(1, meter) * 1000)} aria-label={summary.meterLabel || summary.line || ""} />
    </span>
  );
}

function navGroupStore() {
  let folds: NavGroupState = {};
  const listeners = new Set<() => void>();
  return {
    snapshot: () => folds,
    subscribe(listener: () => void) {
      listeners.add(listener);
      try {
        const stored = localStorage.getItem(NAV_GROUPS_STORAGE_KEY);
        if (stored) folds = parseNavGroups(stored);
      } catch {}
      return () => { listeners.delete(listener); };
    },
    change(next: NavGroupState) {
      folds = next;
      listeners.forEach((listener) => listener());
      try {
        localStorage.setItem(NAV_GROUPS_STORAGE_KEY, serializeNavGroups(next));
      } catch {}
    },
  };
}

export function SettingsNav({
  sections,
  searchable,
  groups,
  groupName,
  current,
  home,
  list,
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
  // Narrow: the list is #settings itself (the search and the level around
  // it, settings.tsx); hidden on every other page, the overviews included.
  list: boolean;
  summaryOf: (s: SectionDef) => TileSummary | undefined;
  tx: (text: Text) => string;
  // The search in the sidebar (wide screens, a section open).
  searchOn: boolean;
}) {
  const t = useT();
  const [query, setQuery] = useState("");
  const desktop = useDesktopSettings();
  const mobile = useMobileSettings();
  const results = useMemo(() => searchOn && query.trim() ? searchSettings(searchable, query, tx, { desktop, mobile }) : null, [searchOn, query, searchable, tx, desktop, mobile]);
  const nav = useRef<HTMLDivElement>(null);
  const activeArea = current?.area;
  const activeId = current?.id;
  // The current section stays in sight in a long sidebar.
  useLayoutSync(() => {
    const el = nav.current?.querySelector<HTMLElement>('[aria-current="page"]');
    if (activeArea && (el?.dataset.area !== activeArea || el.dataset.section !== activeId)) return;
    if (!el || !nav.current || nav.current.scrollHeight <= nav.current.clientHeight) return;
    const box = nav.current.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    if (r.top < box.top || r.bottom > box.bottom) nav.current.scrollTop += r.top - box.top - box.height / 3;
  }, [activeId, activeArea]);
  // The folded groups: the defaults on the first paint (server and client
  // agree), the device's choices read after mount.
  const [store] = useState(navGroupStore);
  const folds = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  const change = store.change;
  const currentKey = current ? navGroupKey({ area: current.area, id: current.group }) : null;
  const shown = groups.filter((g) => sections.some((s) => s.group === g.id && s.area === g.area));
  const allOpen = allGroupsOpen(folds, shown, currentKey);
  const foldAllLabel = allOpen ? t("Alle zuklappen", "Collapse all") : t("Alle aufklappen", "Expand all");
  const firstAdmin = shown.findIndex((g) => g.area === "admin");
  return (
    <nav
      className={cn(
        "sv-side flex max-h-[calc(100vh-5.625rem)] flex-col overflow-hidden rounded-md bg-sidebar position-sticky top-3 [grid-area:side]",
        "main-narrow:order-2 main-narrow:max-h-none main-narrow:scroll-mt-3 main-narrow:overflow-visible main-narrow:[background:none] main-narrow:static main-narrow:[border:0]",
        list ? "main-narrow:block" : "main-narrow:hidden",
      )}
      aria-label={t("Bereiche der Einstellungen", "Settings sections")} data-search={searchOn ? "true" : "false"}>
      {/* The card keeps its rounded corners and clips; the list scrolls in
          here, so a classic scrollbar runs inside the rounded border
          instead of squaring off its right corners (#825, as #205). */}
      <div ref={nav} className="sv-side-scroll min-h-0 overflow-y-auto px-(--sidebar-list-inset) py-2.5 main-narrow:overflow-visible main-narrow:p-0">
        {searchOn && (
          <div className="sv-side-top mb-1.5 flex items-center gap-2">
            <div
              className="settings-search sv-side-search flex min-w-0 flex-1 items-center gap-fixed-10 bg-background text-muted-foreground mx-1.5 mb-0 min-h-9 rounded-control px-2.5 py-0 main-narrow:min-h-11 main-narrow:rounded-control [&_input]:min-h-8.5 [&_input]:px-0 [&_input]:py-1.5 [&_input]:text-base"
              role="search"
            >
              <MagnifyingGlass size={16} aria-hidden />
              <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("Suchen …", "Search …")} aria-label={t("Einstellung suchen", "Search settings")} />
            </div>
          </div>
        )}
        {results ? (
          <ul className={cn("sv-side-list", LIST)}>
            {results.length === 0 && <li className="p-2 text-md text-muted-foreground">{t("Nichts gefunden.", "Nothing found.")}</li>}
            {results.map((r, i) => (
              <li key={`${r.section.area}-${r.section.id}-${i}`}>
                <a
                  href={settingsHash({ area: r.section.area, section: r.section.id, anchor: r.anchor })}
                  className={LINK}
                  onClick={(e) => {
                    // A setting of the desktop or phone app itself: its own settings.
                    if ((r.entry?.desktop && openDesktopSettings(r.entry.desktop)) || (r.entry?.mobile && openMobileSettings())) e.preventDefault();
                    setQuery("");
                  }}
                >
                  <r.section.Icon size={20} aria-hidden />
                  <span className="sv-side-text">
                    <span title={tx(r.entry?.title ?? r.section.title)}>{tx(r.entry?.title ?? r.section.title)}</span>
                    <small className="block">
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
                unfolds every group (#826). Phones: "Übersicht" leads to the
                start page's cards (#settings/overview) instead. */}
            <ul className={cn("sv-side-list sv-side-home mb-0.5", LIST)}>
              <li className="flex items-center gap-1">
                <a href={settingsHash({ area: "settings" })} className={cn("sv-side-start", LINK, "min-w-0 flex-1 main-narrow:hidden")} aria-current={home === "settings" ? "page" : undefined}>
                  <SquaresFour size={20} aria-hidden />
                  <span className="sv-side-text">
                    <span>{t("Übersicht", "Overview")}</span>
                  </span>
                </a>
                {/* Narrow: #settings is this list, its cards a page of their own. */}
                <a
                  className={cn(LINK, "hidden min-w-0 flex-1 main-narrow:flex main-narrow:rounded-(--radius-lg) main-narrow:border main-narrow:border-border main-narrow:bg-background")}
                  href={`#${SETTINGS_OVERVIEW}`}
                >
                  <SquaresFour size={20} aria-hidden />
                  <span className="sv-side-text">
                    <span>{t("Übersicht", "Overview")}</span>
                    <small className={GROUP_SMALL}>{t("Konto, Speicher, Arbeitsbereich", "Account, storage, workspace")}</small>
                  </span>
                  <CaretRight size={14} className={CARET} aria-hidden />
                </a>
                {shown.length > 1 && (
                  <button
                    type="button"
                    className="sv-side-fold-all size-8 flex-none rounded-control p-0 text-secondary-text hover-any:text-foreground main-narrow:size-11"
                    aria-label={foldAllLabel} title={foldAllLabel} onClick={() => change(setAllGroups(folds, shown, !allOpen))}>
                    {allOpen ? <ArrowsInLineVertical size={16} aria-hidden /> : <ArrowsOutLineVertical size={16} aria-hidden />}
                  </button>
                )}
              </li>
            </ul>
            {shown.map((g, index) => {
              const items = sections.filter((s) => s.group === g.id && s.area === g.area);
              const key = navGroupKey(g);
              const open = isGroupOpen(folds, g, currentKey);
              const locked = key === currentKey;
              const showInstance = index === firstAdmin;
              return (
                <div
                  key={key}
                  className={cn("sv-side-group", showInstance ? "mt-0" : "mt-2.5 border-t border-t-border", "main-narrow:mt-0 main-narrow:[border-top:0]")}
                  data-area={g.area} data-open={open ? "true" : "false"}>
                  {showInstance && (
                    <>
                      <h2
                        className="m-0 mt-4.5 flex items-center gap-1.5 border-t border-t-border px-2 pt-3 pb-0 text-md font-demibold text-foreground main-narrow:mt-5.5 main-narrow:px-1 main-narrow:pt-3.5 main-narrow:text-lg"
                        id="settings-nav-instance"
                      >
                        <ShieldCheck size={14} aria-hidden />
                        {t("Instanz", "Instance")}
                        <span className="ml-auto rounded-control bg-blue-light px-1.75 py-px text-xs font-medium text-primary">{t("nur für Admins", "admins only")}</span>
                      </h2>
                      {/* The instance's overview (#832): outside the folds. */}
                      <ul className={cn("sv-side-list", GROUP_LIST, "mt-1.5 main-narrow:mt-2.5")} aria-labelledby="settings-nav-instance">
                        <li>
                          <a href={settingsHash({ area: "admin" })} className={LINK} data-area="admin" data-section="overview" aria-current={home === "admin" ? "page" : undefined}>
                            <SquaresFour size={20} aria-hidden />
                            <span className="sv-side-text">
                              <span>{t("Übersicht", "Overview")}</span>
                              <small className={GROUP_SMALL}>{t("Zustand und Live-Diagramme", "State and live charts")}</small>
                            </span>
                            <CaretRight size={14} className={CARET} aria-hidden />
                          </a>
                        </li>
                      </ul>
                    </>
                  )}
                  <h3 id={`settings-nav-${key}`} className="mx-0 mt-2 mb-0.5 text-sm font-semibold text-foreground main-narrow:mt-3 main-narrow:mb-1">
                    <button
                      type="button"
                      className="flex min-h-(--sidebar-list-height) w-full items-center justify-between gap-1 rounded-(--sidebar-list-radius) px-2 py-1 text-left hover-any:enabled:bg-(--sidebar-list-hover) tracking-[inherit] text-inherit [font:inherit] [text-transform:inherit] disabled:cursor-default disabled:opacity-100 disabled:hover-any:[background:none] main-narrow:min-h-11 main-narrow:px-1 main-narrow:py-1.5"
                      aria-expanded={open}
                      aria-controls={`settings-nav-list-${key}`}
                      disabled={locked}
                      title={locked ? t("Der geöffnete Bereich bleibt sichtbar.", "The open section stays visible.") : undefined}
                      onClick={() => change(setGroupOpen(folds, g, !open))}
                    >
                      <span className="min-w-0 truncate" title={groupName(g)}>{groupName(g)}</span>
                      <CaretDown
                        size={14}
                        className="flex-none text-muted-foreground [transition:transform_var(--motion-base)_var(--ease-out)] motion-reduce:[transition:none] [[aria-expanded=false]>&]:[transform:rotate(-90deg)] [:disabled>&]:opacity-40"
                        aria-hidden
                      />
                    </button>
                  </h3>
                  <ul id={`settings-nav-list-${key}`} className={cn("sv-side-list", GROUP_LIST, "[&[hidden]]:hidden")} aria-labelledby={`settings-nav-${key}`} hidden={!open}>
                    {items.map((s) => {
                      const summary = summaryOf(s);
                      return (
                        <li key={`${s.area}-${s.id}`}>
                          <a href={settingsHash({ area: s.area, section: s.id })} data-section={s.id} data-area={s.area} className={LINK} aria-current={current && current.id === s.id && current.area === s.area ? "page" : undefined}>
                            <s.Icon size={20} aria-hidden />
                            <span className="sv-side-text">
                              <span title={tx(s.title)}>{tx(s.title)}</span>
                              <small className={GROUP_SMALL}>{summary?.line || tx(s.description)}</small>
                            </span>
                            {summary?.badge && summary.tone && summary.tone !== "off" && summary.tone !== "info" && (
                              <span
                                className={cn("size-2 shrink-0 grow-0 basis-2 rounded-[50%] bg-muted-foreground p-0", summary.tone === "warn" && "bg-dot-warn", summary.tone === "error" && "bg-dot-alarm")}
                                role="img"
                                aria-label={summary.badge}
                              />
                            )}
                            <MiniVisual summary={summary} />
                            <CaretRight size={14} className={CARET} aria-hidden />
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
