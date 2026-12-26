"use client";
// The settings dialog's sidebar (wide screens, modules/settings-kit/ui/settings-frame.tsx):
// a search field that has the focus on opening, then four flat lists under
// small muted headings – Account (the person's picture on its first row),
// Workspace, Features and, for administrators, the instance. No folds and
// no lines; a row is one line with an icon, the open one and the hovered
// one on the same quiet fill. Phones keep the folding sidebar (nav.tsx).
import { useMemo, useRef, useState } from "react";
import { MagnifyingGlass, SquaresFour } from "@phosphor-icons/react";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { Avatar } from "@/modules/ui/ui/ui";
import { cn } from "@/modules/ui/cn";
import { useT } from "@/modules/i18n/ui/i18n";
import { openDesktopSettings, useDesktopSettings } from "@/modules/ui/desktop-settings";
import { openMobileSettings, useMobileSettings } from "@/modules/ui/native-app";
import { OVERVIEW_HASH, settingsHash, type Text } from "@/modules/settings-kit/settings-sections";
import { searchSettings } from "@/modules/settings/settings-search";
import { dialogNavGroups, type DialogNavGroupId } from "@/modules/settings/settings-nav-groups";
import type { SectionDef } from "./registry";
import type { TileSummary } from "./shell";

const ROW =
  "flex h-7 pointer-coarse:min-h-fixed-44 items-center gap-2 rounded-md px-1.5 text-[0.875rem] font-normal text-foreground no-underline hover-any:bg-hover aria-[current=page]:bg-hover [&>svg:first-child]:size-4 [&>svg:first-child]:shrink-0 [&>svg:first-child]:text-secondary-text";
const HEADING = "m-0 px-1.5 pt-0 pb-1 text-[0.75rem] font-medium text-muted-foreground";

export type DialogHome = "overview" | "admin" | null;

export function SettingsDialogNav({
  sections,
  searchable,
  current,
  home,
  summaryOf,
  tx,
  user,
}: {
  // What the lists show (personal sections up to the person's level, the
  // instance's for administrators) and what the search finds (every level).
  sections: SectionDef[];
  searchable: SectionDef[];
  current: SectionDef | null;
  // The overview that is open, if one is.
  home: DialogHome;
  // A section's warning, as the folding list shows it: a coloured dot.
  summaryOf: (s: SectionDef) => TileSummary | undefined;
  tx: (text: Text) => string;
  user: { id: string; name: string };
}) {
  const t = useT();
  const [query, setQuery] = useState("");
  const desktop = useDesktopSettings();
  const mobile = useMobileSettings();
  const results = useMemo(() => (query.trim() ? searchSettings(searchable, query, tx, { desktop, mobile }) : null), [query, searchable, tx, desktop, mobile]);
  const list = useRef<HTMLDivElement>(null);
  const activeKey = current ? `${current.area}-${current.id}` : home;
  // The open section stays in sight in a long list.
  useLayoutSync(() => {
    const box = list.current;
    const el = activeKey ? box?.querySelector<HTMLElement>('[aria-current="page"]') : null;
    if (!box || !el || box.scrollHeight <= box.clientHeight) return;
    const b = box.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    if (r.top < b.top || r.bottom > b.bottom) box.scrollTop += r.top - b.top - b.height / 3;
  }, [activeKey]);
  const titles = {
    account: t("Konto", "Account"),
    workspace: t("Arbeitsbereich", "Workspace"),
    features: t("Funktionen", "Features"),
    instance: t("Instanz", "Instance"),
  } satisfies Record<DialogNavGroupId, string>;
  const groups = dialogNavGroups(sections);
  const row = (s: SectionDef) => {
    const summary = summaryOf(s);
    return (
    <li key={`${s.area}-${s.id}`}>
      <a href={settingsHash({ area: s.area, section: s.id })} data-section={s.id} data-area={s.area} className={ROW} aria-current={current && current.id === s.id && current.area === s.area ? "page" : undefined}>
        {s.area === "settings" && s.id === "account" ? <Avatar name={user.name} userId={user.id} small /> : <s.Icon size={16} aria-hidden />}
        <span className="min-w-0 truncate" title={tx(s.title)}>
          {tx(s.title)}
        </span>
        {summary?.badge && summary.tone && summary.tone !== "off" && summary.tone !== "info" && (
          <span
            className={cn("ml-auto size-2 shrink-0 rounded-[50%] bg-muted-foreground", summary.tone === "warn" && "bg-dot-warn", summary.tone === "error" && "bg-dot-alarm")}
            role="img"
            aria-label={summary.badge}
          />
        )}
      </a>
    </li>
    );
  };
  return (
    <nav className="sv-side settings-dialog-nav flex h-full w-60 min-w-60 shrink-0 flex-col bg-sidebar" aria-label={t("Bereiche der Einstellungen", "Settings sections")} data-search="true">
      <div className="p-2">
        <div className="flex h-8 items-center gap-2 rounded-md border border-border bg-background px-2 text-muted-foreground focus-within:border-primary focus-within:outline-2 focus-within:outline-primary/40 [&_input]:h-full [&_input]:min-w-0 [&_input]:flex-1 [&_input]:border-0 [&_input]:bg-transparent [&_input]:p-0 [&_input]:text-[0.875rem] [&_input]:text-foreground [&_input]:outline-none" role="search">
          <MagnifyingGlass size={14} aria-hidden />
          {/* The focus on opening, as the person's first move is to look for a setting. */}
          <input type="search" autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("Einstellungen suchen", "Search settings")} aria-label={t("Einstellung suchen", "Search settings")} />
        </div>
      </div>
      <div ref={list} className="sv-side-scroll min-h-0 flex-1 overflow-y-auto px-2 pt-2 pb-4">
        {results ? (
          <ul className="m-0 display-grid list-none gap-0.5 p-0 sv-side-list">
            {results.length === 0 && <li className="p-1.5 text-md text-muted-foreground">{t("Nichts gefunden.", "Nothing found.")}</li>}
            {results.map((r, i) => (
              <li key={`${r.section.area}-${r.section.id}-${i}`}>
                <a
                  href={settingsHash({ area: r.section.area, section: r.section.id, anchor: r.anchor })}
                  data-section={r.section.id}
                  data-area={r.section.area}
                  className={cn(ROW, "h-auto min-h-7 items-start py-1")}
                  onClick={(e) => {
                    // A setting of the desktop or phone app itself: its own settings.
                    if ((r.entry?.desktop && openDesktopSettings(r.entry.desktop)) || (r.entry?.mobile && openMobileSettings())) e.preventDefault();
                    setQuery("");
                  }}
                >
                  <r.section.Icon size={16} aria-hidden className="mt-0.5" />
                  <span className="display-grid min-w-0">
                    <span className="truncate" title={tx(r.entry?.title ?? r.section.title)}>
                      {tx(r.entry?.title ?? r.section.title)}
                    </span>
                    <small className="truncate text-[0.75rem] text-muted-foreground">
                      {r.section.area === "admin" ? `${t("Instanz", "Instance")} › ` : ""}
                      {r.entry?.desktop ? t("Desktop-App", "Desktop app") : r.entry?.mobile ? t("App-Einstellungen", "App settings") : r.entry ? tx(r.section.title) : tx(r.section.description)}
                    </small>
                  </span>
                </a>
              </li>
            ))}
          </ul>
        ) : (
          groups.map((g) => (
            <div key={g.id} className="sv-side-group mb-5" data-group={g.id} role="group" aria-labelledby={`settings-dialog-nav-${g.id}`}>
              <h3 id={`settings-dialog-nav-${g.id}`} className={HEADING}>
                {titles[g.id]}
              </h3>
              <ul className="sv-side-list m-0 display-grid list-none gap-0.5 p-0">
                {g.id === "instance" && (
                  <li>
                    <a href={settingsHash({ area: "admin" })} data-area="admin" data-section="overview" className={ROW} aria-current={home === "admin" ? "page" : undefined}>
                      <SquaresFour size={16} aria-hidden />
                      <span className="min-w-0 truncate">{t("Übersicht", "Overview")}</span>
                    </a>
                  </li>
                )}
                {g.sections.map(row)}
                {g.id === "account" && (
                  // The personal dashboard of the start page, now one item among the rest.
                  <li>
                    <a href={OVERVIEW_HASH} data-area="settings" data-section="overview" className={ROW} aria-current={home === "overview" ? "page" : undefined}>
                      <SquaresFour size={16} aria-hidden />
                      <span className="min-w-0 truncate">{t("Übersicht", "Overview")}</span>
                    </a>
                  </li>
                )}
              </ul>
            </div>
          ))
        )}
      </div>
    </nav>
  );
}
