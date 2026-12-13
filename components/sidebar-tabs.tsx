"use client";
// The row of tabs in the sidebar (#1082, lib/sidebar-tabs.ts): icons, the
// active one with its name; a badge of unread chat messages on the Chat
// tab while another is shown. A tablist with a roving tabindex: the arrow
// keys, Home and End move and choose; Alt + 1 / 2 / 3 work from anywhere
// (components/workspace-app.tsx).
import { useRef } from "react";
import { CalendarBlank, ChatsCircle, Files } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { useChatList } from "./chat/chat-store";
import { chatBadgeTotal } from "@/lib/chat-client";
import { tabBadgeText, tabForKey, type SidebarTab } from "@/lib/sidebar-tabs";

export const sidebarTabId = (tab: SidebarTab) => `sidebar-tab-${tab}`;
export const sidebarPanelId = (tab: SidebarTab) => `sidebar-panel-${tab}`;

export function SidebarTabBar({
  tabs,
  current,
  onChoose,
  workspaceId,
  mac,
}: {
  tabs: readonly SidebarTab[];
  current: SidebarTab;
  onChoose: (tab: SidebarTab) => void;
  workspaceId: string;
  mac: boolean;
}) {
  const t = useT();
  const row = useRef<HTMLDivElement>(null);
  const names: Record<SidebarTab, string> = { pages: t("Seiten", "Pages"), chat: t("Chat", "Chat"), calendar: t("Kalender", "Calendar") };
  const icons = { pages: Files, chat: ChatsCircle, calendar: CalendarBlank } as const;
  return (
    <div
      ref={row}
      className="sidebar-tabs"
      role="tablist"
      aria-label={t("Seitenleiste", "Sidebar")}
      onKeyDown={(e) => {
        const next = tabForKey(e.key, tabs, current);
        if (!next) return;
        e.preventDefault();
        onChoose(next);
        row.current?.querySelector<HTMLElement>(`#${sidebarTabId(next)}`)?.focus();
      }}
    >
      {tabs.map((tab, i) => {
        const Icon = icons[tab];
        const active = tab === current;
        const keys = mac ? `⌥ ${i + 1}` : `Alt + ${i + 1}`;
        return (
          <button
            key={tab}
            id={sidebarTabId(tab)}
            type="button"
            role="tab"
            className={`sidebar-tab${active ? " active" : ""}`}
            aria-selected={active}
            aria-controls={sidebarPanelId(tab)}
            tabIndex={active ? 0 : -1}
            title={`${names[tab]} (${keys})`}
            data-sidebar-tab={tab}
            onClick={() => onChoose(tab)}
          >
            <Icon size={17} weight={active ? "fill" : "regular"} aria-hidden="true" />
            <span className={active ? "sidebar-tab-label" : "sr-only"}>{names[tab]}</span>
            {tab === "chat" && !active && <ChatTabBadge workspaceId={workspaceId} />}
          </button>
        );
      })}
    </div>
  );
}

// Unread messages and mentions, as the Chat section counts them
// (lib/chat-client.ts chatBadgeTotal): from the chat's list this tab keeps
// anyway (components/chat/chat-store.ts).
function ChatTabBadge({ workspaceId }: { workspaceId: string }) {
  const t = useT();
  const { list } = useChatList(workspaceId);
  if (!list) return null;
  const total = chatBadgeTotal([...list.channels.filter((c) => !c.archived), ...list.direct]);
  const text = tabBadgeText(total.count);
  if (text)
    return (
      <span className="notification-count sidebar-tab-badge" data-sidebar-tab-badge="">
        <span aria-hidden="true">{text}</span>
        <span className="sr-only">{t(`, ${total.count} ungelesen`, `, ${total.count} unread`)}</span>
      </span>
    );
  return total.dot ? (
    <span className="sidebar-tab-dot" data-sidebar-tab-badge="">
      <span className="sr-only">{t(", neue Nachrichten", ", new messages")}</span>
    </span>
  ) : null;
}
