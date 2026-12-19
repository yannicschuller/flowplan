"use client";
// Tabs inside a long settings section (modules/settings/settings-tabs.ts): WAI-ARIA tabs
// with automatic activation – arrow keys, Home and End move between them.
// Each tab has its own address (#settings/…/<section>/<tab>), so back and
// forward go through the tabs and links can name one; an address of a card
// inside a tab opens that tab (the settings shell then scrolls to the card).
// Only the chosen tab's content is drawn. On narrow screens the row scrolls
// sideways by itself, never the page.
import { Fragment, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { parseSettingsHash, settingsHash } from "@/modules/settings-kit/settings-sections";
import { tabOfAnchor, type SectionTabs } from "@/modules/settings/settings-tabs";
import { useSettingsDialog } from "@/modules/settings-kit/ui/settings-frame";

const FRAME = "min-w-0 [.security-center_&]:display-grid [.security-center_&]:gap-4.5";
const LIST = "relative flex gap-0.5 mb-4 border-b border-b-border overflow-x-auto overscroll-x-contain scrollbar-none [&::-webkit-scrollbar]:hidden at-sm:-mx-0.5 [.security-center_&]:mb-0";
const TAB = "relative flex-none min-h-10.5 m-0 rounded-control px-3.5 py-0 [background:none] text-base font-[550] whitespace-nowrap focus-visible:-outline-offset-3 at-sm:px-3";
const SELECTED = "text-foreground after:absolute after:inset-x-2.5 after:bottom-0 after:h-0.5 after:rounded-[0.125rem] after:bg-primary";
const INACTIVE = "text-secondary-text hover:bg-hover hover:text-foreground";

// The anchor of the address while it is this section.
function anchorOf(def: SectionTabs): string | null {
  if (globalThis.location === undefined) return null;
  const parsed = parseSettingsHash(location.hash);
  return parsed?.area === def.area && parsed.section === def.section ? (parsed.anchor ?? null) : null;
}

// The tab the address points to (follows hash changes).
export function useSettingsTab(def: SectionTabs): [string, (tab: string) => void] {
  const [anchor, setAnchor] = useState<string | null>(() => anchorOf(def));
  useSubscription(() => {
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
  merge = false,
}: {
  def: SectionTabs;
  // The tab list's name for screen readers ("Bereiche von KI").
  label: string;
  // Each tab's visible name.
  names: Record<string, string>;
  // The chosen tab's content.
  children: (tab: string) => ReactNode;
  // In the settings dialog (wide screens) the tabs are sections of one
  // scrolling page: every tab's content one after the other, no tab row.
  merge?: boolean;
}) {
  const dialog = useSettingsDialog();
  const [tab, open] = useSettingsTab(def);
  const ids = def.tabs.map((x) => x.id);
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const list = useRef<HTMLDivElement>(null);
  const prefix = `settings-tab-${def.section}`;
  // The chosen tab inside the row (narrow screens), without moving the page.
  useLayoutSync(() => {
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
  if (merge && dialog)
    return (
      <div className={FRAME} data-tabs={def.section} data-merged="true">
        {def.tabs.map((x) => (
          <Fragment key={x.id}>{children(x.id)}</Fragment>
        ))}
      </div>
    );
  return (
    <div className={FRAME} data-tabs={def.section}>
      <div className={LIST} ref={list} role="tablist" aria-label={label} onKeyDown={onKey}>
        {ids.map((id) => (
          <button
            key={id}
            className={`${TAB} ${tab === id ? SELECTED : INACTIVE}`}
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
      <div className={`${FRAME} [&>:last-child]:mb-0`} role="tabpanel" id={`${prefix}-panel`} aria-labelledby={`${prefix}-${tab}`} data-tab={tab}>
        {children(tab)}
      </div>
    </div>
  );
}
