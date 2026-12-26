"use client";
// The row of tabs in the sidebar (#1082, modules/chat/sidebar-tabs.ts): icons, the
// active one with its name; a badge of unread chat messages on the Chat
// tab while another is shown, a dot of unread @mentions beside it, and a
// dot on the Calendar tab while a meeting is on or begins within 15
// minutes. A tablist with a roving tabindex: the arrow keys, Home and End
// move and choose; Alt + 1 / 2 / 3 … work from anywhere
// (modules/app-shell/ui/workspace-app.tsx).
//
// The fork shows the tabs of the person's sidebar layout
// (modules/shared/sidebar-layout.ts) – Home and Meetings by default –, each
// with its name, as wide as it. The person arranges the row: its menu (right click, a long
// press, the context menu key or Shift+F10) switches to the stacked sidebar
// and moves the tab it was opened on; the tabs
// are dragged into another order (with the mouse, or on touch screens held
// first), and Alt + ← / → move the focused tab. Tabs are added with the
// "+" after the last one (modules/app-shell/ui/sidebar/sidebar-tab-add.tsx);
// the menu also renames a tab in place, gives it an icon, deletes it,
// resets a built-in tab to its starting rows and hides the tabs' names.
import { elementOf } from "@/modules/ui/dom-target";
import { useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";
import { ArrowCounterClockwise, ArrowLeft, ArrowRight, CalendarBlank, ChatsCircle, CheckSquare, EnvelopeSimple, House, PencilSimple, Rows, Smiley, SlidersHorizontal, SquaresFour, TextAa, Trash } from "@phosphor-icons/react";
import { SIDEBAR_TAB_ICONS, type SidebarTabIcon, type SidebarTabPreset } from "@/modules/shared/sidebar-layout";
import { openSidebarCustomize } from "./sidebar/sidebar-customize";
import { SidebarTabAdd, TAB_ICON_COMPONENTS, TabNameInput, useTabIconName } from "./sidebar/sidebar-tab-add";
import { useT } from "@/modules/i18n/ui/i18n";
import { useChatList } from "@/modules/chat/ui/chat-store";
import { ContextMenu, type ContextMenuItem } from "@/modules/ui/ui/context-menu";
import { useSidebarTabSwipe } from "./sidebar-tab-swipe";
import { api } from "@/modules/ui/ui/ui";
import { chatBadgeTotal } from "@/modules/chat/chat-client";
import { useMailUnread } from "@/modules/mail/mail-unread";
import { meetingStatus, mentionTotal, sidebarTabDropTarget, tabBadgeText, tabForKey } from "@/modules/chat/sidebar-tabs";
import type { MeetingListItem } from "@/modules/calls/meetings";

// The tabs are the person's layout's (modules/shared/sidebar-layout.ts),
// keyed by their ids: `home`, `meetings`, or one of their own.
export const sidebarTabId = (tab: string) => `sidebar-tab-${tab}`;
export const sidebarPanelId = (tab: string) => `sidebar-panel-${tab}`;
// `icon`: one the person chose; `removable`: not the last tab that shows;
// `resettable`: a built-in tab no longer as it started ("Reset tab").
export type SidebarTabItem = { id: string; kind: string; name: string; icon?: SidebarTabIcon; removable?: boolean; resettable?: boolean };
// A built-in tab's name, else the one the person gave it.
export function useSidebarTabName() {
  const t = useT();
  return (tab: { kind: string; name?: string }) =>
    tab.name ||
    (tab.kind === "home"
      ? t("Start", "Home")
      : tab.kind === "meetings"
        ? t("Meetings", "Meetings")
        : tab.kind === "chat"
          ? t("Chat", "Chat")
          : tab.kind === "mail"
            ? t("Mail", "Mail")
            : tab.kind === "tasks"
              ? t("Aufgaben", "Tasks")
              : t("Tab", "Tab"));
}
const ICONS = { home: House, meetings: CalendarBlank, chat: ChatsCircle, mail: EnvelopeSimple, tasks: CheckSquare } as const;
const iconOf = (kind: string, icon?: SidebarTabIcon) => (icon ? TAB_ICON_COMPONENTS[icon] : kind === "home" || kind === "meetings" || kind === "chat" || kind === "mail" || kind === "tasks" ? ICONS[kind] : SquaresFour);

// Touch: held this long, a tab opens its menu – or, moved then, is dragged.
const HOLD_MS = 480;
// The mouse drags a tab once moved this far.
const DRAG_PX = 6;

export function SidebarTabBar({
  items,
  current,
  onChoose,
  onReselect,
  workspaceId,
  mac,
  onMove,
  onStacked,
  meetings,
  onIntent,
  after,
  list,
  presets,
  onAdd,
  renaming,
  onRenameStart,
  onRename,
  onRenameCancel,
  onIcon,
  onRemove,
  onReset,
  namesHidden,
  onNamesHidden,
}: {
  items: readonly SidebarTabItem[];
  current: string;
  onChoose: (tab: string) => void;
  // A click on the tab already chosen (the button's own activation, not
  // the arrow, Home or End keys of the tab list).
  onReselect?: (tab: string) => void;
  workspaceId: string;
  mac: boolean;
  // A tab moved among the ones shown (saved by the caller).
  onMove: (tab: string, step: -1 | 1 | { to: string }) => void;
  // "Alles untereinander anzeigen": the stacked sidebar.
  onStacked: () => void;
  // Scheduled meetings on: the Calendar tab's dot.
  meetings: boolean;
  // A tab is about to be chosen – hovered, pressed or reached with the
  // keyboard: its panel's code and data load ahead
  // (modules/app-shell/ui/sidebar-tab-preload.ts).
  onIntent?: (tab: string) => void;
  // Beside the row in the phone's compact drawer (the Chat tab's magnifier).
  after?: ReactNode;
  // The list below the row: it follows a swipe on the row (phones).
  list?: RefObject<HTMLElement | null>;
  // Adding a tab ("+"): the built-in ones offered again, and the choice.
  presets?: readonly SidebarTabPreset[];
  onAdd?: (choice: SidebarTabPreset | "blank") => void;
  // The tab whose name is edited in place, and the menu's other changes.
  renaming?: string | null;
  onRenameStart?: (tab: string) => void;
  onRename?: (tab: string, name: string) => void;
  onRenameCancel?: () => void;
  onIcon?: (tab: string, icon: SidebarTabIcon | undefined) => void;
  onRemove?: (tab: string) => void;
  // "Reset tab" (a built-in tab's starting rows again) and "Hide tab names"
  // (icons only, saved in the layout).
  onReset?: (tab: string) => void;
  namesHidden?: boolean;
  onNamesHidden?: (hidden: boolean) => void;
}) {
  const t = useT();
  const row = useRef<HTMLDivElement>(null);
  const tabs = items.map((item) => item.id);
  const itemOf = (tab: string) => items.find((item) => item.id === tab);
  const iconName = useTabIconName();
  // `icons`: the menu shows the icons to choose from instead.
  const [menu, setMenu] = useState<{ tab: string | null; x: number; y: number; icons?: boolean } | null>(null);
  // A tab being dragged: where it lands (null: its own place) and how far
  // the pointer moved (the tab follows it, --tab-drag-x).
  const [drag, setDrag] = useState<{ tab: string; over: string | null } | null>(null);
  const press = useRef<{ tab: string; id: number; x: number; y: number; touch: boolean; held: boolean; dragging: boolean; timer: ReturnType<typeof setTimeout> | null } | null>(null);
  // A click right after a drag or a long press does not choose the tab.
  const swallowClick = useRef(false);
  // Phones: a sideways swipe on the row shows the neighbouring tab.
  useSidebarTabSwipe(row, list, tabs, current, onChoose);
  // By id (unique per tab), so the menu items built in render hold no ref.
  const focusTab = (tab: string) => requestAnimationFrame(() => document.getElementById(sidebarTabId(tab))?.focus());

  const move = (tab: string, step: -1 | 1 | { to: string }) => onMove(tab, step);
  // The tabs are fixed (Home and Calendar): the menu offers the stacked
  // sidebar and moving the tab it was opened on.
  const menuItems = (): ContextMenuItem[] => {
    const target = menu?.tab;
    const item = target ? itemOf(target) : undefined;
    if (menu?.icons && target && item && onIcon)
      return [
        { icon: <SquaresFour size={16} aria-hidden />, label: t("Standardsymbol", "Default icon"), checked: !item.icon, run: () => onIcon(target, undefined) },
        ...SIDEBAR_TAB_ICONS.map((icon): ContextMenuItem => {
          const Icon = TAB_ICON_COMPONENTS[icon];
          return { icon: <Icon size={16} aria-hidden />, label: iconName(icon), checked: item.icon === icon, run: () => onIcon(target, icon) };
        }),
      ];
    const items: ContextMenuItem[] = [];
    if (target && item) {
      if (onRenameStart) items.push({ icon: <PencilSimple size={16} aria-hidden />, label: t("Umbenennen", "Rename"), run: () => onRenameStart(target) });
      if (onIcon) items.push({ icon: <Smiley size={16} aria-hidden />, label: t("Symbol ändern", "Change icon"), keepOpen: true, run: () => setMenu((open) => open && { ...open, icons: true }) });
      if (onRemove) items.push({ icon: <Trash size={16} aria-hidden />, label: t("Tab löschen", "Delete tab"), danger: true, disabled: !item.removable, run: () => onRemove(target) });
      if (items.length) items.push("separator");
      // Built-in tabs only (a tab of one's own starts empty).
      if (onReset && (item.kind === "home" || item.kind === "meetings" || item.kind === "chat"))
        items.push({ icon: <ArrowCounterClockwise size={16} aria-hidden />, label: t("Tab zurücksetzen", "Reset tab"), disabled: !item.resettable, run: () => onReset(target) }, "separator");
    }
    if (onNamesHidden)
      items.push({ icon: <TextAa size={16} aria-hidden />, label: t("Tabnamen ausblenden", "Hide tab names"), checkbox: true, checked: !!namesHidden, run: () => onNamesHidden(!namesHidden) });
    items.push(
      { icon: <Rows size={16} aria-hidden />, label: t("Alles untereinander anzeigen", "Show everything stacked"), run: onStacked },
      { icon: <SlidersHorizontal size={16} aria-hidden />, label: t("Seitenleiste anpassen", "Customise sidebar"), run: openSidebarCustomize },
    );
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
  const openMenu = (tab: string | null, x: number, y: number) => setMenu({ tab, x, y });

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
  const onPointerDown = (tab: string) => (e: ReactPointerEvent<HTMLButtonElement>) => {
    onIntent?.(tab);
    if (e.button !== 0) return;
    clearPress();
    const touch = e.pointerType === "touch";
    const el = e.currentTarget;
    const state: NonNullable<typeof press.current> = { tab, id: e.pointerId, x: e.clientX, y: e.clientY, touch, held: false, dragging: false, timer: null };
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
  const dropSide = (tab: string) => (drag?.over === tab ? (tabs.indexOf(tab) > tabs.indexOf(drag.tab) ? " drop-after" : " drop-before") : "");

  const tablist = (
    <div className={`sidebar-tabs${drag ? " sidebar-tabs-dragging" : ""}`}>
      <div
        ref={row}
        className="sidebar-tab-list"
        // From four tabs on, or with "Hide tab names", every tab shows only
        // its icon (the name in its tooltip and for screen readers); up to
        // three, names shorten.
        data-icons-only={tabs.length >= 4 || namesHidden ? "" : undefined}
        role="tablist"
        aria-label={t("Seitenleiste", "Sidebar")}
        // A sideways move here belongs to the tabs (a swipe to the
        // neighbouring tab on phones, dragging after a hold), not the drawer.
        data-no-edge-swipe=""
        onKeyDown={(e) => {
          const key = elementOf(e.target)?.closest<HTMLElement>("[data-sidebar-tab]")?.dataset.sidebarTab;
            const tab = tabs.find((entry) => entry === key);
          if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
            e.preventDefault();
            const box = e.target instanceof Element ? e.target.getBoundingClientRect() : e.currentTarget.getBoundingClientRect();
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
          const key = elementOf(e.target)?.closest<HTMLElement>("[data-sidebar-tab]")?.dataset.sidebarTab;
            const tab = tabs.find((entry) => entry === key);
          // From the keyboard the browser gives no place: below the tab.
          if (!e.clientX && !e.clientY) {
            const box = e.target instanceof Element ? e.target.getBoundingClientRect() : e.currentTarget.getBoundingClientRect();
            openMenu(tab ?? null, box.left + 8, box.bottom);
          } else if (!menu) openMenu(tab ?? null, e.clientX, e.clientY);
        }}
      >
        {tabs.map((tab) => {
          const item = itemOf(tab);
          const Icon = iconOf(item?.kind ?? "", item?.icon);
          const name = item?.name ?? tab;
          const active = tab === current;
          const i = tabs.indexOf(tab);
          const keys = i < 9 ? (mac ? ` (⌥ ${i + 1})` : ` (Alt + ${i + 1})`) : "";
          if (renaming === tab && onRename)
            return (
              <div key={tab} className={`sidebar-tab sidebar-tab-renaming${active ? " active" : ""}`} data-sidebar-tab={tab}>
                <Icon size={17} weight={active ? "fill" : "regular"} aria-hidden="true" />
                <TabNameInput
                  name={name}
                  label={t("Name des Tabs", "Tab name")}
                  onSave={(next) => {
                    onRename(tab, next);
                    focusTab(tab);
                  }}
                  onCancel={() => {
                    onRenameCancel?.();
                    focusTab(tab);
                  }}
                />
              </div>
            );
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
              title={`${name}${keys}`}
              data-sidebar-tab={tab}
              onClick={() => {
                if (swallowClick.current) {
                  swallowClick.current = false;
                  return;
                }
                if (active && onReselect) onReselect(tab);
                else onChoose(tab);
              }}
              onPointerDown={onPointerDown(tab)}
              onPointerEnter={(e) => e.pointerType === "mouse" && onIntent?.(tab)}
              onFocus={() => onIntent?.(tab)}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerCancel}
            >
              <span className="sidebar-tab-name sidebar-tab-label">{name}</span>
              {/* The icon stands before the name (order: -1) but comes after
                  it here: its badges are read out after the name. They sit
                  on the icon, however wide the tab is (#1576). */}
              <span className="sidebar-tab-icon">
                <Icon size={17} weight={active ? "fill" : "regular"} aria-hidden="true" />
                {item?.kind === "chat" && !active && <ChatTabBadge workspaceId={workspaceId} />}
                {item?.kind === "mail" && !active && <MailTabBadge />}
                {item?.kind === "meetings" && meetings && <CalendarTabDot workspaceId={workspaceId} />}
              </span>
            </button>
          );
        })}
      </div>
      {onAdd && <SidebarTabAdd presets={presets ?? []} onAdd={onAdd} />}
    </div>
  );
  return (
    <>
      {/* Always in the strip (without a box of its own outside the phone's
          compact drawer, app/globals.css): put around the row only once
          `after` came, it made a new row, which lost the focus and what a
          swipe or a drag held (#1742). */}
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

// Unread mail in the inboxes (docs/specs/mail.md): known only once the mail
// client is unlocked (modules/mail/mail-unread.ts, written by its chunk).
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
// (modules/chat/chat-client.ts chatBadgeTotal): from the chat's list this tab keeps
// anyway (modules/chat/ui/chat-store.ts). Unread @mentions add a dot of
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
// begins within 15 minutes (modules/chat/sidebar-tabs.ts meetingStatus). The
// meetings of today and tomorrow come from the meetings screen's list
// (GET /api/scheduling/meetings), asked for once, again every ten minutes
// while the window is in view and when the live signal says a call
// changed; the status itself is worked out every half minute.
const MEETINGS_REFRESH_MS = 10 * 60_000;
function CalendarTabDot({ workspaceId }: { workspaceId: string }) {
  const t = useT();
  const [list, setList] = useState<MeetingListItem[] | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useSubscription(() => {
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
        (cause: unknown) => console.warn("Calendar tab dot: meetings failed", cause),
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
