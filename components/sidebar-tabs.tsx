"use client";
// The row of tabs in the sidebar (#1082, lib/sidebar-tabs.ts): icons, the
// active one with its name; a badge of unread chat messages on the Chat
// tab while another is shown, a dot of unread @mentions beside it, and a
// dot on the Calendar tab while a meeting is on or begins within 15
// minutes. When not every full name fits (measured on the row, below:
// useTabLabels), the tabs show only their icons and the chosen one its
// full name; on the phone's drawer every tab is named while they all fit.
// A name is never cut short. A tablist with a roving tabindex: the arrow keys, Home and End
// move and choose; Alt + 1 / 2 / 3 … work from anywhere
// (components/workspace-app.tsx).
//
// The person arranges the row: its menu (right click, a long press, the
// context menu key or Shift+F10) switches to the stacked sidebar, shows or
// hides each tab (one stays) and moves the tab it was opened on; the tabs
// are dragged into another order (with the mouse, or on touch screens held
// first), and Alt + ← / → move the focused tab.
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from "react";
import { ArrowLeft, ArrowRight, CalendarBlank, ChatsCircle, CheckSquare, EnvelopeSimple, Files, Rows, Square, Star } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { useChatList } from "./chat/chat-store";
import { ContextMenu, type ContextMenuItem } from "./context-menu";
import { useSidebarTabSwipe } from "./sidebar-tab-swipe";
import { api } from "./ui";
import { chatBadgeTotal } from "@/lib/chat-client";
import { useMailUnread } from "@/lib/mail-unread";
import {
  meetingStatus,
  mentionTotal,
  moveSidebarTab,
  setSidebarTabShown,
  sidebarTabDropTarget,
  sidebarTabLabels,
  sidebarTabWidths,
  sidebarTabsOffered,
  tabBadgeText,
  tabForKey,
  type SidebarTab,
  type SidebarTabLabels,
  type SidebarTabLayout,
  type SidebarTabsAvailable,
} from "@/lib/sidebar-tabs";
import type { MeetingListItem } from "./scheduling/meeting-format";

export const sidebarTabId = (tab: SidebarTab) => `sidebar-tab-${tab}`;
export const sidebarPanelId = (tab: SidebarTab) => `sidebar-panel-${tab}`;

export function useSidebarTabNames(): Record<SidebarTab, string> {
  const t = useT();
  return {
    pages: t("Seiten", "Pages"),
    chat: t("Chat", "Chat"),
    calendar: t("Kalender", "Calendar"),
    mail: t("Mail", "Mail"),
    tasks: t("Aufgaben", "Tasks"),
    favorites: t("Favoriten", "Favourites"),
  };
}
const ICONS = { pages: Files, chat: ChatsCircle, calendar: CalendarBlank, mail: EnvelopeSimple, tasks: CheckSquare, favorites: Star } as const;

// Touch: held this long, a tab opens its menu – or, moved then, is dragged.
const HOLD_MS = 480;
// The mouse drags a tab once moved this far.
const DRAG_PX = 6;

export function SidebarTabBar({
  tabs,
  current,
  onChoose,
  workspaceId,
  mac,
  layout,
  available,
  onLayout,
  onStacked,
  meetings,
  onIntent,
  after,
  list,
}: {
  tabs: readonly SidebarTab[];
  current: SidebarTab;
  onChoose: (tab: SidebarTab) => void;
  workspaceId: string;
  mac: boolean;
  // The person's order and hidden tabs, what could show, and a new layout
  // to keep (saved by the caller).
  layout: SidebarTabLayout;
  available: SidebarTabsAvailable;
  onLayout: (next: SidebarTabLayout) => void;
  // "Alles untereinander anzeigen": the stacked sidebar.
  onStacked: () => void;
  // Scheduled meetings on: the Calendar tab's dot.
  meetings: boolean;
  // A tab is about to be chosen – hovered, pressed or reached with the
  // keyboard: its panel's code and data load ahead
  // (components/sidebar-tab-preload.ts).
  onIntent?: (tab: SidebarTab) => void;
  // Beside the row (the phone's compact drawer: the filter's magnifier).
  after?: ReactNode;
  // The list below the row: it follows a swipe on the row (phones).
  list?: RefObject<HTMLElement | null>;
}) {
  const t = useT();
  const row = useRef<HTMLDivElement>(null);
  const names = useSidebarTabNames();
  const [menu, setMenu] = useState<{ tab: SidebarTab | null; x: number; y: number } | null>(null);
  // A tab being dragged: where it lands (null: its own place) and how far
  // the pointer moved (the tab follows it, --tab-drag-x).
  const [drag, setDrag] = useState<{ tab: SidebarTab; over: SidebarTab | null } | null>(null);
  const press = useRef<{ tab: SidebarTab; id: number; x: number; y: number; touch: boolean; held: boolean; dragging: boolean; timer: ReturnType<typeof setTimeout> | null } | null>(null);
  // A click right after a drag or a long press does not choose the tab.
  const swallowClick = useRef(false);
  // Phones: a sideways swipe on the row shows the neighbouring tab.
  useSidebarTabSwipe(row, list, tabs, current, onChoose);
  useTabLabels(row, tabs.map((tab) => names[tab]).join("\n"), current);
  const focusTab = (tab: SidebarTab) => requestAnimationFrame(() => row.current?.querySelector<HTMLElement>(`#${sidebarTabId(tab)}`)?.focus());

  const move = (tab: SidebarTab, step: -1 | 1 | { to: SidebarTab }) => {
    const next = moveSidebarTab(layout, tab, tabs, step);
    if (next !== layout) onLayout(next);
  };
  const menuItems = (): ContextMenuItem[] => {
    const offered = sidebarTabsOffered(layout, available);
    const shownCount = offered.filter((tab) => !layout.hidden.includes(tab)).length;
    const items: ContextMenuItem[] = [
      { icon: <Rows size={16} aria-hidden />, label: t("Alles untereinander anzeigen", "Show everything stacked"), run: onStacked },
      "separator",
      ...offered.map((tab): ContextMenuItem => {
        const on = !layout.hidden.includes(tab);
        return {
          icon: on ? <CheckSquare size={16} weight="fill" aria-hidden /> : <Square size={16} aria-hidden />,
          label: names[tab],
          checkbox: true,
          checked: on,
          keepOpen: true,
          // The last tab shown stays.
          disabled: on && shownCount <= 1,
          run: () => onLayout(setSidebarTabShown(layout, tab, !on, available)),
        };
      }),
    ];
    const target = menu?.tab;
    if (target && tabs.includes(target) && tabs.length > 1) {
      const at = tabs.indexOf(target);
      items.push(
        "separator",
        { icon: <ArrowLeft size={16} aria-hidden />, label: t("Nach links", "Move left"), disabled: at === 0, run: () => (move(target, -1), focusTab(target)) },
        { icon: <ArrowRight size={16} aria-hidden />, label: t("Nach rechts", "Move right"), disabled: at === tabs.length - 1, run: () => (move(target, 1), focusTab(target)) },
      );
    }
    return items;
  };
  const openMenu = (tab: SidebarTab | null, x: number, y: number) => setMenu({ tab, x, y });

  // ---- Dragging (pointer; touch after holding) ----
  const mids = () =>
    tabs.map((tab) => {
      const box = row.current?.querySelector<HTMLElement>(`#${sidebarTabId(tab)}`)?.getBoundingClientRect();
      return box ? box.left + box.width / 2 : 0;
    });
  const clearPress = () => {
    if (press.current?.timer) clearTimeout(press.current.timer);
    press.current = null;
  };
  const onPointerDown = (tab: SidebarTab) => (e: ReactPointerEvent<HTMLButtonElement>) => {
    onIntent?.(tab);
    if (e.button !== 0) return;
    clearPress();
    const touch = e.pointerType === "touch";
    const el = e.currentTarget;
    const state = { tab, id: e.pointerId, x: e.clientX, y: e.clientY, touch, held: false, dragging: false, timer: null as ReturnType<typeof setTimeout> | null };
    if (touch)
      state.timer = setTimeout(() => {
        if (press.current !== state) return;
        state.held = true;
        navigator.vibrate?.(10);
        el.setAttribute("data-held", "");
      }, HOLD_MS);
    press.current = state;
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const state = press.current;
    if (!state || state.id !== e.pointerId) return;
    const dx = e.clientX - state.x,
      dy = e.clientY - state.y;
    if (!state.dragging) {
      if (state.touch && !state.held) {
        // Moved before holding long enough: a swipe or a scroll, not ours.
        if (Math.hypot(dx, dy) > 8) clearPress();
        return;
      }
      if (!state.touch && Math.abs(dx) < DRAG_PX) return;
      if (tabs.length < 2) return;
      state.dragging = true;
      e.currentTarget.setPointerCapture?.(e.pointerId);
    }
    e.preventDefault();
    e.currentTarget.style.setProperty("--tab-drag-x", `${dx}px`);
    const over = sidebarTabDropTarget(tabs, state.tab, e.clientX, mids());
    setDrag((d) => (d && d.tab === state.tab && d.over === over ? d : { tab: state.tab, over }));
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const state = press.current;
    if (!state || state.id !== e.pointerId) return;
    clearPress();
    e.currentTarget.removeAttribute("data-held");
    e.currentTarget.style.removeProperty("--tab-drag-x");
    if (state.dragging) {
      swallowClick.current = true;
      const over = sidebarTabDropTarget(tabs, state.tab, e.clientX, mids());
      setDrag(null);
      if (over) move(state.tab, { to: over });
      focusTab(state.tab);
    } else if (state.held) {
      // Held and let go: the menu, at the finger.
      swallowClick.current = true;
      openMenu(state.tab, state.x, state.y);
    }
  };
  const onPointerCancel = (e: ReactPointerEvent<HTMLButtonElement>) => {
    clearPress();
    e.currentTarget.removeAttribute("data-held");
    e.currentTarget.style.removeProperty("--tab-drag-x");
    setDrag(null);
  };

  // While dragging, the tab it would land on shows the side it goes to.
  const dropSide = (tab: SidebarTab) => (drag?.over === tab ? (tabs.indexOf(tab) > tabs.indexOf(drag.tab) ? " drop-after" : " drop-before") : "");

  const tablist = (
      <div
        ref={row}
        className={`sidebar-tabs${drag ? " sidebar-tabs-dragging" : ""}`}
        role="tablist"
        aria-label={t("Seitenleiste", "Sidebar")}
        // A sideways move here belongs to the tabs (a swipe to the
        // neighbouring tab on phones, dragging after a hold), not the drawer.
        data-no-edge-swipe=""
        onKeyDown={(e) => {
          const tab = (e.target as HTMLElement).closest<HTMLElement>("[data-sidebar-tab]")?.dataset.sidebarTab as SidebarTab | undefined;
          if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
            e.preventDefault();
            const box = (e.target as HTMLElement).getBoundingClientRect();
            openMenu(tab ?? null, box.left + 8, box.bottom);
            return;
          }
          // Alt + ← / →: the focused tab moves (not the browser's back).
          if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
            e.preventDefault();
            if (tab) {
              move(tab, e.key === "ArrowLeft" ? -1 : 1);
              focusTab(tab);
            }
            return;
          }
          if (e.altKey || e.ctrlKey || e.metaKey) return;
          const next = tabForKey(e.key, tabs, current);
          if (!next) return;
          e.preventDefault();
          onChoose(next);
          row.current?.querySelector<HTMLElement>(`#${sidebarTabId(next)}`)?.focus();
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          // A touch held on a tab opens the menu when let go (or drags).
          if (press.current?.touch) return;
          const tab = (e.target as HTMLElement).closest<HTMLElement>("[data-sidebar-tab]")?.dataset.sidebarTab as SidebarTab | undefined;
          // From the keyboard the browser gives no place: below the tab.
          if (!e.clientX && !e.clientY) {
            const box = (e.target as HTMLElement).getBoundingClientRect();
            openMenu(tab ?? null, box.left + 8, box.bottom);
          } else if (!menu) openMenu(tab ?? null, e.clientX, e.clientY);
        }}
      >
        {tabs.map((tab) => {
          const Icon = ICONS[tab];
          const active = tab === current;
          const i = tabs.indexOf(tab);
          const keys = i < 9 ? (mac ? ` (⌥ ${i + 1})` : ` (Alt + ${i + 1})`) : "";
          return (
            <button
              key={tab}
              id={sidebarTabId(tab)}
              type="button"
              role="tab"
              className={`sidebar-tab${active ? " active" : ""}${drag?.tab === tab ? " dragging" : ""}${dropSide(tab)}`}
              aria-selected={active}
              aria-controls={sidebarPanelId(tab)}
              tabIndex={active ? 0 : -1}
              title={`${names[tab]}${keys}`}
              data-sidebar-tab={tab}
              // An icon-only tab's name on keyboard focus (app/globals.css).
              data-tip={names[tab]}
              onClick={() => {
                if (swallowClick.current) {
                  swallowClick.current = false;
                  return;
                }
                onChoose(tab);
              }}
              onPointerDown={onPointerDown(tab)}
              onPointerEnter={(e) => e.pointerType === "mouse" && onIntent?.(tab)}
              onFocus={() => onIntent?.(tab)}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerCancel}
            >
              {/* Shown or only read out as app/globals.css says for the
                  row's data-labels; the row itself always has the name. */}
              <span className="sidebar-tab-name">{names[tab]}</span>
              {/* The icon stands before the name (order: -1) but comes after
                  it here: its badges are read out after the name. They sit
                  on the icon, however wide the tab is (#1576). */}
              <span className="sidebar-tab-icon">
                <Icon size={17} weight={active ? "fill" : "regular"} aria-hidden="true" />
                {tab === "chat" && !active && <ChatTabBadge workspaceId={workspaceId} />}
                {tab === "mail" && !active && <MailTabBadge />}
                {tab === "calendar" && meetings && <CalendarTabDot workspaceId={workspaceId} />}
              </span>
            </button>
          );
        })}
      </div>
  );
  return (
    <>
      {/* Always in the strip (without a box of its own on larger screens,
          app/globals.css): put around the row only once `after` came, it
          made a new row that was never measured, so after the start the
          drawer named only the chosen tab until another one was opened
          (#1742). */}
      <div className="sidebar-tab-strip">
        {tablist}
        {after}
      </div>
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          label={t("Tabs der Seitenleiste", "Sidebar tabs")}
          items={menuItems()}
          onClose={() => {
            const tab = menu.tab ?? current;
            setMenu(null);
            if (tabs.includes(tab)) focusTab(tab);
          }}
        />
      )}
    </>
  );
}

// How much of the names the row shows (lib/sidebar-tabs.ts
// sidebarTabLabels): measured whenever the row's width changes
// (ResizeObserver), its names or the chosen tab change or the web font
// arrives. The names'
// widths come from a canvas at the tabs' font (bold, as the chosen tab is),
// the rest from the computed style (the tabs' padding and least width from
// the row's --sidebar-tab-pad / --sidebar-tab-min, which stay the same
// whatever the row shows) – only reads, then one attribute
// written on the row (data-labels), so no layout is forced in between and
// React does not render again. The row's own width does not follow its
// tabs, so writing it never feeds back. Before the first measurement the
// CSS treats the row as "active".
let measureCanvas: CanvasRenderingContext2D | null | undefined;
function useTabLabels(row: RefObject<HTMLDivElement | null>, names: string, current: SidebarTab) {
  useLayoutEffect(() => {
    const el = row.current;
    if (!el) return;
    const measure = () => {
      const tabs = [...el.querySelectorAll<HTMLElement>("[data-sidebar-tab]")];
      const rowStyle = getComputedStyle(el);
      const width = el.clientWidth - parseFloat(rowStyle.paddingLeft) - parseFloat(rowStyle.paddingRight);
      if (!tabs.length || width <= 0) return; // hidden (the closed drawer): keep what it was
      const sample = tabs.find((tab) => !tab.classList.contains("active")) ?? tabs[0];
      const style = getComputedStyle(sample);
      const icon = sample.querySelector("svg");
      const px = (v: string) => parseFloat(v) || 0;
      if (measureCanvas === undefined) measureCanvas = document.createElement("canvas").getContext("2d");
      const ctx = measureCanvas;
      if (!ctx) return;
      ctx.font = `${style.fontStyle} 600 ${style.fontSize} ${style.fontFamily}`;
      const need = sidebarTabWidths({
        names: tabs.map((tab) => ctx.measureText(tab.querySelector(".sidebar-tab-name")?.textContent ?? "").width + 1),
        active: tabs.findIndex((tab) => tab.dataset.sidebarTab === current),
        icon: icon ? px(getComputedStyle(icon).width) : 0,
        padding: 2 * px(rowStyle.getPropertyValue("--sidebar-tab-pad")),
        gap: px(style.columnGap),
        between: px(rowStyle.columnGap),
        min: px(rowStyle.getPropertyValue("--sidebar-tab-min")),
      });
      const before = (el.dataset.labels as SidebarTabLabels | undefined) ?? null;
      const next = sidebarTabLabels({ width, all: need.all, active: need.active, current: before });
      if (next !== before) el.dataset.labels = next;
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    let stopped = false;
    document.fonts?.ready.then(() => !stopped && measure(), () => {});
    return () => {
      stopped = true;
      observer.disconnect();
    };
  }, [row, names, current]);
}

// Unread mail in the inboxes (docs/specs/mail.md): known only once the mail
// client is unlocked (lib/mail-unread.ts, written by its chunk).
function MailTabBadge() {
  const t = useT();
  const count = useMailUnread();
  const text = tabBadgeText(count);
  if (!text) return null;
  return (
    <span className="notification-count sidebar-tab-badge" data-sidebar-tab-badge="">
      <span aria-hidden="true">{text}</span>
      <span className="sr-only">{t(`, ${count} ungelesen`, `, ${count} unread`)}</span>
    </span>
  );
}

// Unread messages and mentions, as the Chat section counts them
// (lib/chat-client.ts chatBadgeTotal): from the chat's list this tab keeps
// anyway (components/chat/chat-store.ts). Unread @mentions add a dot of
// their own.
function ChatTabBadge({ workspaceId }: { workspaceId: string }) {
  const t = useT();
  const { list } = useChatList(workspaceId);
  if (!list) return null;
  const all = [...list.channels.filter((c) => !c.archived), ...list.direct];
  const total = chatBadgeTotal(all);
  const mentions = mentionTotal(all);
  const text = tabBadgeText(total.count);
  const mention = mentions > 0 && (
    <span className="sidebar-tab-mention" data-sidebar-tab-mention="">
      <span aria-hidden="true">@</span>
      <span className="sr-only">{mentions === 1 ? t(", 1 Erwähnung", ", 1 mention") : t(`, ${mentions} Erwähnungen`, `, ${mentions} mentions`)}</span>
    </span>
  );
  if (text)
    return (
      <>
        <span className="notification-count sidebar-tab-badge" data-sidebar-tab-badge="">
          <span aria-hidden="true">{text}</span>
          <span className="sr-only">{t(`, ${total.count} ungelesen`, `, ${total.count} unread`)}</span>
        </span>
        {mention}
      </>
    );
  return (
    <>
      {total.dot && (
        <span className="sidebar-tab-dot" data-sidebar-tab-badge="">
          <span className="sr-only">{t(", neue Nachrichten", ", new messages")}</span>
        </span>
      )}
      {mention}
    </>
  );
}

// The Calendar tab's dot: a scheduled meeting is on (its call started) or
// begins within 15 minutes (lib/sidebar-tabs.ts meetingStatus). The
// meetings of today and tomorrow come from the meetings screen's list
// (GET /api/scheduling/meetings), asked for once, again every ten minutes
// while the window is in view and when the live signal says a call
// changed; the status itself is worked out every half minute.
const MEETINGS_REFRESH_MS = 10 * 60_000;
function CalendarTabDot({ workspaceId }: { workspaceId: string }) {
  const t = useT();
  const [list, setList] = useState<MeetingListItem[] | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let stopped = false,
      loaded = 0,
      soon = 0;
    const load = () => {
      if (document.visibilityState === "hidden") return;
      loaded = Date.now();
      const from = new Date().setHours(0, 0, 0, 0);
      const q = new URLSearchParams({ workspace: workspaceId, from: String(from), to: String(from + 2 * 86_400_000) });
      api<{ meetings: MeetingListItem[] }>(`/api/scheduling/meetings?${q}`).then(
        (answer) => !stopped && (setList(answer.meetings), setNow(Date.now())),
        () => {},
      );
    };
    load();
    const refresh = window.setInterval(load, MEETINGS_REFRESH_MS);
    const tick = window.setInterval(() => setNow(Date.now()), 30_000);
    const visible = () => document.visibilityState === "visible" && Date.now() - loaded > 60_000 && load();
    const calls = () => {
      window.clearTimeout(soon);
      soon = window.setTimeout(load, 2000);
    };
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("flowplan:calls-changed", calls);
    return () => {
      stopped = true;
      window.clearInterval(refresh);
      window.clearInterval(tick);
      window.clearTimeout(soon);
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("flowplan:calls-changed", calls);
    };
  }, [workspaceId]);
  const status = list ? meetingStatus(list, now) : null;
  if (!status) return null;
  return (
    <span className={`sidebar-tab-meeting ${status}`} data-sidebar-tab-meeting={status}>
      <span className="sr-only">{status === "live" ? t(", Meeting läuft", ", meeting in progress") : t(", Meeting beginnt bald", ", meeting starts soon")}</span>
    </span>
  );
}

// "Als Tabs anzeigen" on a section's heading of the stacked sidebar (right
// click, long press, the context menu key): back to the tabs.
export function StackedSectionMenu({ x, y, onTabs, onClose }: { x: number; y: number; onTabs: () => void; onClose: () => void }) {
  const t = useT();
  return (
    <ContextMenu
      x={x}
      y={y}
      label={t("Seitenleiste", "Sidebar")}
      items={[{ icon: <Files size={16} aria-hidden />, label: t("Als Tabs anzeigen", "Show as tabs"), run: onTabs }]}
      onClose={onClose}
    />
  );
}
