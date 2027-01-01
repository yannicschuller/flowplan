"use client";
// Tabs inside a long settings section (lib/settings-tabs.ts): WAI-ARIA tabs
// with automatic activation – arrow keys, Home and End move between them.
// Each tab has its own address (#settings/…/<section>/<tab>), so back and
// forward go through the tabs and links can name one; an address of a card
// inside a tab opens that tab (the settings shell then scrolls to the card).
// Only the chosen tab's content is drawn. On narrow screens the row scrolls
// sideways by itself, never the page. The look follows the monitoring's
// tabs (app/settings-screen.css, .settings-tabs).
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { parseSettingsHash, settingsHash } from "@/lib/settings-sections";
import { tabOfAnchor, type SectionTabs } from "@/lib/settings-tabs";
import { fadeAtEnd } from "../scroll-fade";

// The anchor of the address while it is this section.
function anchorOf(def: SectionTabs): string | null {
  if (typeof location === "undefined") return null;
  const parsed = parseSettingsHash(location.hash);
  return parsed?.area === def.area && parsed.section === def.section ? (parsed.anchor ?? null) : null;
}

// The tab the address points to (follows hash changes).
export function useSettingsTab(def: SectionTabs): [string, (tab: string) => void] {
  const [anchor, setAnchor] = useState<string | null>(() => anchorOf(def));
  useEffect(() => {
    const follow = () => {
      const parsed = parseSettingsHash(location.hash);
      if (parsed?.area === def.area && parsed.section === def.section) setAnchor(parsed.anchor ?? null);
    };
    follow();
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, [def]);
  const open = (tab: string) => {
    const hash = settingsHash({ area: def.area, section: def.section, anchor: tab });
    if (location.hash !== hash) location.hash = hash;
    else setAnchor(tab);
  };
  return [tabOfAnchor(def, anchor), open];
}

export function SettingsTabs({
  def,
  label,
  names,
  children,
}: {
  def: SectionTabs;
  // The tab list's name for screen readers ("Bereiche von KI").
  label: string;
  // Each tab's visible name.
  names: Record<string, string>;
  // The chosen tab's content.
  children: (tab: string) => ReactNode;
}) {
  const [tab, open] = useSettingsTab(def);
  const ids = def.tabs.map((x) => x.id);
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => fadeAtEnd(list.current), []);
  const prefix = `settings-tab-${def.section}`;
  // The chosen tab inside the row (narrow screens), without moving the page.
  useEffect(() => {
    const row = list.current,
      button = refs.current[tab];
    if (!row || !button || row.scrollWidth <= row.clientWidth) return;
    // The row is positioned (CSS), so offsetLeft counts from its start.
    const left = button.offsetLeft;
    if (left < row.scrollLeft) row.scrollLeft = left - 16;
    else if (left + button.offsetWidth > row.scrollLeft + row.clientWidth) row.scrollLeft = left + button.offsetWidth - row.clientWidth + 16;
  }, [tab]);
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    // From the focused tab, not the chosen one: a second key pressed before
    // the address change has re-rendered would otherwise step from the old tab.
    const focused = ids.find((id) => refs.current[id] === e.target);
    const at = ids.indexOf(focused ?? tab);
    const rtl = getComputedStyle(e.currentTarget).direction === "rtl";
    const step = e.key === "ArrowRight" ? (rtl ? -1 : 1) : e.key === "ArrowLeft" ? (rtl ? 1 : -1) : 0;
    const next = e.key === "Home" ? 0 : e.key === "End" ? ids.length - 1 : step ? (at + step + ids.length) % ids.length : -1;
    if (next < 0) return;
    e.preventDefault();
    open(ids[next]);
    refs.current[ids[next]]?.focus();
  };
  return (
    <div className="settings-tabbed" data-tabs={def.section}>
      <div className="settings-tabs" ref={list} role="tablist" aria-label={label} onKeyDown={onKey}>
        {ids.map((id) => (
          <button
            key={id}
            ref={(el) => {
              refs.current[id] = el;
            }}
            type="button"
            role="tab"
            id={`${prefix}-${id}`}
            data-tab={id}
            aria-selected={tab === id}
            aria-controls={tab === id ? `${prefix}-panel` : undefined}
            tabIndex={tab === id ? 0 : -1}
            onClick={() => open(id)}
          >
            {names[id]}
          </button>
        ))}
      </div>
      <div className="settings-tab-panel" role="tabpanel" id={`${prefix}-panel`} aria-labelledby={`${prefix}-${tab}`} data-tab={tab}>
        {children(tab)}
      </div>
    </div>
  );
}
