"use client";
// "Chat" in the sidebar (#951): the channels of the workspace's spaces this
// person may read (grouped by space when there are several) and the direct
// conversations (the latest first), each with its unread badge. A row opens
// the conversation in the main area – or, like a page, with ⌘/Ctrl+Shift
// or the middle button in the split view or a new tab. Folding is kept in
// the account (modules/ui/sidebar-folds.ts, g:chat). Only shown while chat is on
// for the workspace and the person is a full member; loaded with it.
// A voice room (schema 187, modules/chat/chat-rules.ts) has a "Beitreten" button
// beside its row – one click joins its call – and the people in it listed
// below (live: the list is fetched again when its call changes,
// modules/chat/ui/chat-store.ts).
// In the sidebar's Chat tab (#1082, modules/chat/sidebar-tabs.ts: `inTab`) the
// section has the sidebar's whole height and does not fold; a field above
// filters the conversations by name, and the toggle at its right end
// ("Ungelesene zuerst", remembered on this device) puts those with new
// messages first in each group.
import "@/modules/chat/ui/chat.css";
import { cn } from "@/modules/ui/cn";
import { AVATAR_DOT, AVATAR_PRESENCE, STATUS_EMOJI } from "./chat-classes";
import { useState, useSyncExternalStore, type ReactNode } from "react";
import { MenuContent } from "@/modules/ui/ui/menu-sheet";
import dynamic from "@/modules/ui/ui/lazy-view";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { At, CaretRight, ChatsCircle, Hash, Lock, MagnifyingGlass, PhoneCall, Plus, Smiley, SortDescending, SpeakerHigh, UsersThree } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Collapse } from "@/modules/ui/ui/motion";
import { Avatar } from "@/modules/ui/ui/ui";
import { ListSkeleton } from "@/modules/ui/ui/skeleton";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import { useChatList } from "./chat-store";
import { useChatWords } from "./chat-names";
import { badgeOf, chatBadgeTotal, chatHash, conversationTitle } from "@/modules/chat/chat-client";
import { unreadFirstOrder } from "@/modules/chat/sidebar-tabs";
import type { ChannelSummary } from "@/modules/chat/chat";
import { PresenceDot, usePresence } from "./presence";
import { moduleShownIn } from "@/modules/instance/feature-modules";
import { useHiddenModules } from "@/modules/feature-modules/feature-modules-client";
import { activeCall, callKey, serverActiveCall, subscribeActiveCall } from "@/modules/calls/ui/call-store";
import { enterVoiceRoom } from "./voice-room";

const StatusDialog = dynamic(() => import("./chat-dialogs").then((m) => ({ default: m.StatusDialog })), { ssr: false });
// The call log with the badge of missed calls (modules/calls/history.ts).
const CallLogButton = dynamic(() => import("@/modules/calls/ui/call-history-views").then((m) => ({ default: m.CallLogButton })), { ssr: false });

// "Keine Unterhaltung heißt so." and "Alle 12 Direktnachrichten" under the rows.
const NAV_NOTE = cn("mx-3 my-0.5 block text-left text-sm text-muted-foreground");
const NAV_ICON = "inline-flex size-(--sidebar-list-icon-size) flex-none items-center justify-center overflow-visible text-(color:--sidebar-list-icon)";

// Direct conversations shown without unread messages.
const DIRECT_SHOWN = 8;

export default function ChatNav({
  workspaceId,
  userId,
  userName = "",
  spaces,
  current,
  folded,
  onFold,
  onOpen,
  onNewChannel,
  onNewDirect,
  inTab = false,
  directLimit = DIRECT_SHOWN,
  headingTools,
}: {
  // Show N (the sidebar's layout): direct conversations listed without
  // unread messages (DIRECT_SHOWN by default); the channels all show.
  directLimit?: number;
  // Further buttons at the heading's end (the sidebar's section menu).
  headingTools?: ReactNode;
  workspaceId: string;
  userId: string;
  // The name the call shows (a voice room joined from here).
  userName?: string;
  spaces: readonly { id: string; name: string; deleted_at?: string | null }[];
  // The open conversation ("" for the overview, null: no chat open).
  current: string | null;
  folded: boolean;
  onFold: (folded: boolean) => void;
  // A place (#chat…) with the click that chose it (for the open mode).
  onOpen: (place: string, event: React.MouseEvent) => void;
  onNewChannel: (() => void) | null;
  onNewDirect: () => void;
  // In the sidebar's Chat tab: no folding, a filter and "unread first".
  inTab?: boolean;
}) {
  const t = useT();
  const { list } = useChatList(workspaceId, userId);
  // Folded only as a section of the one list, never in the tab.
  const shut = folded && !inTab;
  // Who of the direct conversations is online (#951, modules/chat/ui/presence.tsx).
  const presence = usePresence(workspaceId, { viewer: userId });
  const [status, setStatus] = useState(false);
  // Voice rooms: only while calls are on; this tab's call marks its room.
  const callsShown = moduleShownIn(useHiddenModules(), "calls");
  const active = useSyncExternalStore(subscribeActiveCall, activeCall, serverActiveCall);
  // Public channels one left (schema 185) stay out unless open; the
  // overview (#chat) lists them to join again.
  const [filter, setFilter] = useState("");
  const [unreadFirst, setUnreadFirst] = useState(storedUnreadFirst);
  const words = useChatWords(list?.channels ?? []);
  const query = inTab ? filter.trim().toLocaleLowerCase() : "";
  const matches = (c: ChannelSummary) => !query || conversationTitle(c, userId, words).toLocaleLowerCase().includes(query);
  const order = (items: ChannelSummary[]) => (inTab && unreadFirst ? unreadFirstOrder(items) : items);
  const allChannels = (list?.channels ?? []).filter((c) => !c.archived && (c.joined !== false || c.id === current));
  const channels = order(allChannels.filter(matches));
  const allDirect = list?.direct ?? [];
  const direct = order(allDirect.filter(matches));
  const shownDirect = query ? direct : direct.filter((c, i) => i < directLimit || c.unread > 0 || c.id === current);
  const total = chatBadgeTotal([...allChannels, ...allDirect]);
  const spaceName = (id: string | null) => spaces.find((s) => s.id === id)?.name ?? "";
  // Spaces in the sidebar's order; a channel of a space not listed at the end.
  const bySpace = new Map<string, ChannelSummary[]>();
  for (const c of channels) {
    const key = c.spaceId ?? "";
    bySpace.set(key, [...(bySpace.get(key) ?? []), c]);
  }
  const groups = [...bySpace.entries()].sort(
    (a, b) => (spaces.findIndex((s) => s.id === a[0]) + 1 || 1e6) - (spaces.findIndex((s) => s.id === b[0]) + 1 || 1e6),
  );
  // `voice`: the row of a voice room (beside its "Beitreten"); `busy`: people are in it.
  const row = (c: ChannelSummary, voice?: { busy: boolean }) => {
    const title = conversationTitle(c, userId, words);
    const badge = badgeOf(c);
    const others = (c.members ?? []).filter((m) => m.id !== userId);
    const unreadText =
      badge.count > 0
        ? c.mentions > 0 && c.kind === "channel"
          ? t(`${c.mentions} Erwähnungen`, `${c.mentions} mentions`)
          : t(`${badge.count} ungelesen`, `${badge.count} unread`)
        : badge.dot
          ? t("Neue Nachrichten", "New messages")
          : "";
    return (
      <a
        key={c.id}
        href={`#${chatHash(c.id)}`}
        className={cn(
          "favorite-nav flex justify-start items-center no-underline",
          current === c.id ? "selected presence-sidebar-active" : "presence-sidebar hover:presence-hover",
          voice && "min-w-0 flex-1",
        )}
        aria-current={current === c.id ? "page" : undefined}
        aria-label={unreadText ? `${title}, ${unreadText}` : title}
        data-chat-conversation={c.id}
        data-open-place=""
        onClick={(e) => {
          e.preventDefault();
          onOpen(chatHash(c.id), e);
        }}
        onAuxClick={(e) => {
          if (e.button !== 1) return;
          e.preventDefault();
          onOpen(chatHash(c.id), e);
        }}
      >
        <span className={cn(NAV_ICON, voice?.busy && "text-voice-on")} aria-hidden="true">
          {c.kind === "direct" ? (
            others.length === 1 ? (
              <span className={AVATAR_PRESENCE}>
                <Avatar name={others[0].name} userId={others[0].id} small />
                <PresenceDot presence={presence[others[0].id]} className={AVATAR_DOT} />
              </span>
            ) : (
              <UsersThree size="100%" />
            )
          ) : c.rules?.voice ? (
            <SpeakerHigh size="100%" />
          ) : c.icon ? (
            <span className="overflow-visible text-(length:--sidebar-list-icon-size) leading-none">{c.icon}</span>
          ) : c.private ? (
            <Lock size="100%" />
          ) : (
            <Hash size="100%" />
          )}
        </span>
        <span className={cn("chat-nav-title min-w-0 flex-1", (badge.count || badge.dot) && "font-semibold text-foreground", c.notify === "muted" && "text-muted-foreground")}>{title}</span>
        {c.kind === "direct" && others.length === 1 && presence[others[0].id]?.status?.emoji && (
          <span className={STATUS_EMOJI} aria-hidden="true">
            {presence[others[0].id].status!.emoji}
          </span>
        )}
        {badge.count > 0 ? (
          <span className={cn("notification-count rounded-control chat-nav-count ml-auto flex-none", !badge.strong && "bg-hover text-secondary-text")} aria-hidden="true">
            {badge.count > 99 ? "99+" : badge.count}
          </span>
        ) : badge.dot ? (
          <span className="ml-auto size-1.75 flex-none rounded-[50%] bg-primary" aria-hidden="true" />
        ) : null}
      </a>
    );
  };
  // A voice room: the row, "Beitreten" beside it and who is in it below.
  const channelRow = (c: ChannelSummary) => {
    if (!c.rules?.voice || !callsShown) return row(c);
    const busy = (c.voicePeople ?? []).length > 0;
    const people = c.voicePeople ?? [];
    const mine = active?.key === callKey({ kind: "channel", id: c.id });
    const title = conversationTitle(c, userId, words);
    const may = mine || people.length > 0 || c.mayCall;
    return (
      <div key={c.id} data-voice-room={c.id}>
        <div className="group flex items-center">
          {row(c, { busy })}
          {may && (
            <button
              type="button"
              className={cn(
                "icon-button mr-2 flex-none text-muted-foreground opacity-0 group-hover-any:opacity-100 group-focus-within:opacity-100 hover-none:opacity-100",
                (busy || mine) && "opacity-100",
                mine && "text-voice-on",
              )}
              aria-label={mine ? t(`Zum Sprachraum ${title}`, `Go to the voice room ${title}`) : t(`Sprachraum ${title} beitreten`, `Join the voice room ${title}`)}
              title={mine ? t("Zum Sprachraum", "Go to the voice room") : t("Beitreten", "Join")}
              onClick={() => enterVoiceRoom(c.id, { id: userId, name: userName })}
            >
              <PhoneCall size={14} weight={mine ? "fill" : "regular"} />
            </button>
          )}
        </div>
        {people.length > 0 && (
          <ul className="chat-voice-people m-0 mr-3 mb-1 list-none p-0 pl-[calc(var(--sidebar-list-inset)+0.5625rem+var(--sidebar-list-icon-size)+var(--sidebar-list-gap))]" aria-label={t(`Im Sprachraum ${title}`, `In the voice room ${title}`)}>
            {people.map((p) => (
              <li key={p.id} className="flex items-center gap-1.5 px-0 py-0.5 text-sm text-secondary-text [&>span]:min-w-0 [&>span]:truncate">
                <Avatar name={p.name} userId={p.id} small />
                <span>{p.name}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  };
  return (
    <section className={`nav-section chat-section${shut ? " space-collapsed" : ""}`} aria-label={t("Chat", "Chat")} data-chat-nav="">
      <div className="nav-section-title">
        {inTab ? (
          <h2 className="space-toggle m-0 cursor-default font-inherit">
            <span className="space-name">{t("Chat", "Chat")}</span>
          </h2>
        ) : (
        <button type="button" className="space-toggle" aria-expanded={!folded} aria-controls="chat-nav-list" onClick={() => onFold(!folded)}>
          <CaretRight size={10} className="space-caret" aria-hidden="true" />
          <span className="space-name">{t("Chat", "Chat")}</span>
          {folded && total.count > 0 && (
            <span className="notification-count rounded-control chat-nav-count flex-none" aria-label={t(`${total.count} ungelesen`, `${total.count} unread`)}>
              {total.count > 99 ? "99+" : total.count}
            </span>
          )}
        </button>
        )}
        <span className="nav-section-tools">
          <a
            href={`#${chatHash()}`}
            className={cn("icon-button", current === "" && "selected text-primary")}
            aria-label={t("Alle Unterhaltungen", "All conversations")}
            title={t("Alle Unterhaltungen", "All conversations")}
            data-open-place=""
            onClick={(e) => {
              e.preventDefault();
              onOpen(chatHash(), e);
            }}
          >
            <ChatsCircle size={14} />
          </a>
          <button type="button" className="icon-button" aria-label={t("Dein Status", "Your status")} title={t("Dein Status", "Your status")} onClick={() => setStatus(true)}>
            <Smiley size={14} />
          </button>
          {callsShown && <CallLogButton workspaceId={workspaceId} onOpen={(id, e) => onOpen(chatHash(id), e)} />}
          <Dropdown.Root>
            <Dropdown.Trigger className="icon-button" aria-label={t("Neue Unterhaltung", "New conversation")} title={t("Neue Unterhaltung", "New conversation")}>
              <Plus size={14} />
            </Dropdown.Trigger>
            <Dropdown.Portal>
              <MenuContent className="dropdown pointer-coarse:[&_.dropdown-item]:min-h-11" align="end" sideOffset={4} collisionPadding={safeCollisionPadding()}>
                {onNewChannel && (
                  <Dropdown.Item className="dropdown-item" onSelect={onNewChannel}>
                    <Hash /> {t("Neuer Kanal", "New channel")}
                  </Dropdown.Item>
                )}
                <Dropdown.Item className="dropdown-item" onSelect={onNewDirect}>
                  <At /> {t("Neue Direktnachricht", "New direct message")}
                </Dropdown.Item>
              </MenuContent>
            </Dropdown.Portal>
          </Dropdown.Root>
          {headingTools}
        </span>
      </div>
      {inTab && (
        <div className="position-sticky top-0 z-4 mx-2.5 mb-1.5 bg-sidebar">
          <div className="tree-filter chat-nav-filter flex items-center gap-fixed-7 pl-fixed-9 text-muted-foreground">
            <MagnifyingGlass size={14} aria-hidden="true" />
            <input
              type="search"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              onKeyDown={(e) => {
                // Escape empties the field first; the next one closes the phone's drawer.
                if (e.key !== "Escape" || e.nativeEvent.isComposing || !filter) return;
                e.preventDefault();
                e.stopPropagation();
                setFilter("");
              }}
              placeholder={t("Unterhaltungen filtern", "Filter conversations")}
              aria-label={t("Unterhaltungen filtern", "Filter conversations")}
            />
            <button
              type="button"
              className={`chat-nav-unread-first${unreadFirst ? " active" : ""}`}
              aria-pressed={unreadFirst}
              aria-label={t("Ungelesene zuerst", "Unread first")}
              title={t("Ungelesene zuerst", "Unread first")}
              // The field keeps the focus: leaving it empty folds this row on phones.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setUnreadFirst(!unreadFirst);
                storeUnreadFirst(!unreadFirst);
              }}
            >
              <SortDescending size={15} weight={unreadFirst ? "bold" : "regular"} aria-hidden="true" />
            </button>
          </div>
        </div>
      )}
      <Collapse open={!shut} className="space-tree">
        {!shut ? (
          <div id="chat-nav-list">
            {list && query && !channels.length && !direct.length && <p className={cn("sidebar-empty pl-fixed-25", NAV_NOTE)}>{t("Keine Unterhaltung heißt so.", "No conversation has that name.")}</p>}
            {!list && <ListSkeleton rows={4} avatar />}
            {groups.map(([spaceId, items]) => (
              <div key={spaceId} role="group" aria-label={groups.length > 1 ? spaceName(spaceId) : t("Kanäle", "Channels")}>
                {groups.length > 1 && <div className="collection-nav-heading text-muted-foreground text-sm font-semibold overflow-hidden whitespace-nowrap text-ellipsis mt-1.5">{spaceName(spaceId)}</div>}
                {items.map(channelRow)}
              </div>
            ))}
            {list && (!query || direct.length > 0) && (
              <div role="group" aria-label={t("Direktnachrichten", "Direct messages")}>
                <div className="collection-nav-heading text-muted-foreground text-sm font-semibold overflow-hidden whitespace-nowrap text-ellipsis mt-1.5">{t("Direktnachrichten", "Direct messages")}</div>
                {shownDirect.map((c) => row(c))}
                {!allDirect.length && (
                  <button type="button" className="favorite-nav flex justify-start items-center text-left" onClick={onNewDirect}>
                    <Plus className={NAV_ICON} aria-hidden="true" />
                    <span>{t("Jemandem direkt schreiben", "Write to someone directly")}</span>
                  </button>
                )}
                {!query && direct.length > shownDirect.length && (
                  <a
                    href={`#${chatHash()}`}
                    className={cn("sidebar-empty pl-fixed-25", NAV_NOTE)}
                    onClick={(e) => {
                      e.preventDefault();
                      onOpen(chatHash(), e);
                    }}
                  >
                    {t(`Alle ${direct.length} Direktnachrichten`, `All ${direct.length} direct messages`)}
                  </a>
                )}
              </div>
            )}
          </div>
        ) : null}
      </Collapse>
      {status && <StatusDialog key={userId} workspaceId={workspaceId} onClose={() => setStatus(false)} />}
    </section>
  );
}

// "Ungelesene zuerst" in the Chat tab (#1082): on this device only.
const UNREAD_FIRST_KEY = "flowplan.chat-unread-first";
function storedUnreadFirst(): boolean {
  try {
    return localStorage.getItem(UNREAD_FIRST_KEY) === "1";
  } catch {
    return false;
  }
}
function storeUnreadFirst(on: boolean) {
  try {
    if (on) localStorage.setItem(UNREAD_FIRST_KEY, "1");
    else localStorage.removeItem(UNREAD_FIRST_KEY);
  } catch {
    // Private mode or storage switched off: for this visit.
  }
}
