"use client";
// Administration → Überwachung: the live dashboard of the instance in five
// tabs, each with its own address and only its own data and code:
//   Übersicht   (#settings/instance/monitoring[/overview]) monitoring-overview.tsx
//   Nutzung     (…/usage)      monitoring-usage.tsx
//   Fehler & Sicherheit (…/security) monitoring-security.tsx
//   Chat & Anrufe (…/comms)    monitoring-comms.tsx
//   Betrieb     (…/operations) monitoring-operations.tsx
// A tab's code loads when it is opened, its data comes from
// /api/admin/monitoring?view=<tab> (every 15 s while visible). The old
// addresses of single cards (…/errors, …/server, …/chat-calls …) open their
// tab and scroll to the card (monitoring-tabs.ts). The maintenance notice
// has its own section (#settings/instance/maintenance).
import { useRef, useState, type KeyboardEvent } from "react";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import dynamic from "@/modules/ui/ui/lazy-view";
import { parseSettingsHash, settingsHash } from "@/modules/settings-kit/settings-sections";
import { useT } from "@/modules/i18n/ui/i18n";
import { AdminLoading } from "../shell";
import type { ErrorSlot } from "./monitoring-errors";
import type { Range } from "@/modules/settings/ui/admin/monitoring-range";
import { cardOfAnchor, MONITORING_TABS, tabOfAnchor, type MonitoringTab } from "./monitoring-tabs";

const OverviewTab = dynamic(() => import("./monitoring-overview"), { ssr: false, loading: () => <AdminLoading /> });
const UsageTab = dynamic(() => import("./monitoring-usage"), { ssr: false, loading: () => <AdminLoading /> });
const SecurityTab = dynamic(() => import("./monitoring-security"), { ssr: false, loading: () => <AdminLoading /> });
const CommsCard = dynamic(() => import("./monitoring-comms").then((m) => m.CommsCard), { ssr: false, loading: () => <AdminLoading /> });
const OperationsTab = dynamic(() => import("./monitoring-operations"), { ssr: false, loading: () => <AdminLoading /> });

// The anchor of the address while it is this section.
const anchorNow = () => {
  const parsed = globalThis.location === undefined ? null : parseSettingsHash(globalThis.location.hash);
  return parsed?.area === "admin" && parsed.section === "monitoring" ? (parsed.anchor ?? null) : null;
};

export default function MonitoringSection() {
  const t = useT();
  const [anchor, setAnchor] = useState<string | null>(anchorNow);
  useSubscription(() => {
    const follow = () => {
      const parsed = parseSettingsHash(location.hash);
      if (parsed?.area === "admin" && parsed.section === "monitoring") setAnchor(parsed.anchor ?? null);
    };
    // Back and forward: hashchange alone was seen to leave the tab of
    // the entry before (rare, with other routers reacting first); read
    // the address again once they are done.
    let frame = 0;
    const settle = () => {
      follow();
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(follow);
    };
    follow();
    window.addEventListener("hashchange", settle);
    window.addEventListener("popstate", settle);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("hashchange", settle);
      window.removeEventListener("popstate", settle);
    };
  }, []);
  const tab = tabOfAnchor(anchor);
  const card = cardOfAnchor(anchor);
  // The range the charts of Nutzung, Fehler & Sicherheit and Betrieb share.
  const [range, setRange] = useState<Range>("24h");
  // A time slot picked in the error chart (Nutzung): the error details
  // (Fehler & Sicherheit) show only it.
  const [slot, setSlot] = useState<ErrorSlot | null>(null);
  const changeRange = (next: Range) => {
    if (range !== next) setSlot(null);
    setRange(next);
  };

  // A card's address: scroll to it once its tab has drawn it (the settings
  // shell tries only a few seconds, a tab's code and data may take longer).
  useSubscription(() => {
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const find = (id: string) => {
      const target = document.getElementById(id);
      if (target) target.scrollIntoView({ block: "start" });
      else if (tries++ < 60) timer = setTimeout(() => find(id), 200);
    };
    if (card) timer = setTimeout(() => find(card), 0);
    return () => clearTimeout(timer);
  }, [card]);

  const names = {
    overview: t("Übersicht", "Overview"),
    usage: t("Nutzung", "Usage||monitoring"),
    security: t("Fehler & Sicherheit", "Errors & security"),
    comms: t("Chat & Anrufe", "Chat & calls"),
    operations: t("Betrieb", "Operations"),
  } satisfies Record<MonitoringTab, string>;
  const open = (next: MonitoringTab) => {
    const hash = settingsHash({ area: "admin", section: "monitoring", anchor: next });
    if (location.hash !== hash) location.hash = hash;
    else setAnchor(next);
  };
  return (
    <div className="mon">
      <TabBar tab={tab} names={names} onOpen={open} />
      <div className="[&>.setting-group]:min-w-0 [&>.setting-group]:m-0 [&>.setting-group]:mb-3.5 [&>.danger-zone]:mt-0" role="tabpanel" id={`mon-panel-${tab}`} aria-labelledby={`mon-tab-${tab}`} data-tab={tab}>
        {tab === "overview" && <OverviewTab />}
        {tab === "usage" && (
          <UsageTab
            range={range}
            onRange={changeRange}
            onPickErrors={(from, to) => {
              setSlot({ from, to });
              location.hash = settingsHash({ area: "admin", section: "monitoring", anchor: "errors" });
            }}
          />
        )}
        {tab === "security" && <SecurityTab range={range} onRange={changeRange} slot={slot} onSlot={setSlot} />}
        {tab === "comms" && <CommsCard />}
        {tab === "operations" && <OperationsTab range={range} onRange={changeRange} />}
      </div>
    </div>
  );
}

// The tabs (WAI-ARIA tabs with automatic activation): arrow keys, Home and
// End move between them. Each is a link-like button that sets the address,
// so back and forward go through the tabs. On narrow screens the row
// scrolls sideways by itself, never the page.
const TAB_LIST = "mon-tabs relative flex gap-0.5 m-0 mb-4 overflow-x-auto overscroll-x-contain scrollbar-none [&::-webkit-scrollbar]:hidden border-b border-b-border";
const TAB = "relative flex-none min-h-10.5 m-0 px-3.5 py-0 rounded-control [background:none] text-[0.875rem] font-[550] whitespace-nowrap hover-any:bg-hover hover-any:text-foreground focus-visible:-outline-offset-3";
const SELECTED_TAB = "text-foreground after:absolute after:inset-x-2.5 after:bottom-0 after:h-0.5 after:rounded-[0.125rem] after:bg-primary";

function TabBar({ tab, names, onOpen }: { tab: MonitoringTab; names: Record<MonitoringTab, string>; onOpen: (tab: MonitoringTab) => void }) {
  const t = useT();
  const refs = useRef<Partial<Record<MonitoringTab, HTMLButtonElement | null>>>({});
  const list = useRef<HTMLDivElement>(null);
  // The chosen tab inside the row (narrow screens), without moving the page.
  useLayoutSync(() => {
    const row = list.current,
      button = refs.current[tab];
    if (!row || !button || row.scrollWidth <= row.clientWidth) return;
    const left = button.offsetLeft;
    if (left < row.scrollLeft) row.scrollLeft = left - 16;
    else if (left + button.offsetWidth > row.scrollLeft + row.clientWidth) row.scrollLeft = left + button.offsetWidth - row.clientWidth + 16;
  }, [tab]);
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    // From the focused tab, not the chosen one: a second key pressed before
    // the address change has re-rendered would otherwise step from the old tab.
    const focused = MONITORING_TABS.find((id) => refs.current[id] === e.target);
    const at = MONITORING_TABS.indexOf(focused ?? tab);
    const rtl = getComputedStyle(e.currentTarget).direction === "rtl";
    const step = e.key === "ArrowRight" ? (rtl ? -1 : 1) : e.key === "ArrowLeft" ? (rtl ? 1 : -1) : 0;
    const next = e.key === "Home" ? 0 : e.key === "End" ? MONITORING_TABS.length - 1 : step ? (at + step + MONITORING_TABS.length) % MONITORING_TABS.length : -1;
    if (next < 0) return;
    e.preventDefault();
    const target = MONITORING_TABS[next];
    onOpen(target);
    refs.current[target]?.focus();
  };
  return (
    <div className={TAB_LIST} ref={list} role="tablist" aria-label={t("Bereiche der Überwachung", "Parts of the monitoring")} onKeyDown={onKey}>
      {MONITORING_TABS.map((id) => (
        <button
          key={id}
          className={tab === id ? `${TAB} ${SELECTED_TAB}` : `${TAB} text-secondary-text`}
          ref={(el) => {
            refs.current[id] = el;
          }}
          type="button"
          role="tab"
          id={`mon-tab-${id}`}
          aria-selected={tab === id}
          aria-controls={tab === id ? `mon-panel-${id}` : undefined}
          tabIndex={tab === id ? 0 : -1}
          onClick={() => onOpen(id)}
        >
          {names[id]}
        </button>
      ))}
    </div>
  );
}
