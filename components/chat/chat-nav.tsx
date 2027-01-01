"use client";
// "Chat" in the sidebar (#951): the channels of the workspace's spaces this
// person may read (grouped by space when there are several) and the direct
// conversations (the latest first), each with its unread badge. A row opens
// the conversation in the main area – or, like a page, with ⌘/Ctrl+Shift
// or the middle button in the split view or a new tab. Folding is kept in
// the account (lib/sidebar-folds.ts, g:chat). Only shown while chat is on
// for the workspace and the person is a full member; loaded with it.
// A voice room (schema 187, lib/chat-rules.ts) has a "Beitreten" button
// beside its row – one click joins its call – and the people in it listed
// below (live: the list is fetched again when its call changes,
// components/chat/chat-store.ts).
// In the sidebar's Chat tab (#1082, lib/sidebar-tabs.ts: `inTab`) the
// section has the sidebar's whole height and does not fold; a field above
// filters the conversations by name, and the toggle at its right end
// ("Ungelesene zuerst", remembered on this device) puts those with new
// messages first in each group.
import "@/app/chat.css";
import { useState, useSyncExternalStore } from "react";
import { loadView } from "../load-view";
import { MenuContent } from "../menu-sheet";
import { MagnifyingGlass, SortDescending } from "@phosphor-icons/react";
import dynamic from "next/dynamic";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { At, ChatsCircle, Hash, Lock, PhoneCall, Plus, Smiley, SpeakerHigh, UsersThree } from "@phosphor-icons/react";
import { useT } from "../i18n";
import { Collapse } from "../motion";
import { Avatar } from "../ui";
import { CountBadge, IconButton, SectionHeader } from "../ui-kit";
import { ListSkeleton } from "../skeleton";
import { safeCollisionPadding } from "../safe-area";
import { LoadState } from "../load-state";
import { loadChatList, useChatList } from "./chat-store";
import { useChatWords } from "./chat-names";
import { badgeOf, chatBadgeTotal, chatHash, conversationTitle } from "@/lib/chat-client";
import { unreadFirstOrder } from "@/lib/sidebar-tabs";
import type { ChannelSummary } from "@/lib/chat";
import { PresenceDot, usePresence } from "./presence";
import { moduleShownIn } from "@/lib/feature-modules";
import { useHiddenModules } from "@/lib/feature-modules-client";
import { activeCall, callKey, serverActiveCall, subscribeActiveCall } from "../calls/call-store";
import { enterVoiceRoom } from "./voice-room";

const StatusDialog = dynamic(() => loadView(() => import("./chat-dialogs").then((m) => ({ default: m.StatusDialog }))), { ssr: false });
// The call log with the badge of missed calls (lib/calls/history.ts).
const CallLogButton = dynamic(() => loadView(() => import("../calls/call-history-views").then((m) => ({ default: m.CallLogButton })), { quiet: true }), { ssr: false });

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
}: {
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
  const { list, error } = useChatList(workspaceId);
  // Folded only as a section of the one list, never in the tab.
  const shut = folded && !inTab;
  // Who of the direct conversations is online (#951, components/chat/presence.tsx).
  const presence = usePresence(workspaceId);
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
  const shownDirect = query ? direct : direct.filter((c, i) => i < DIRECT_SHOWN || c.unread > 0 || c.id === current);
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
  const row = (c: ChannelSummary) => {
    const title = conversationTitle(c, userId, words);
    const badge = badgeOf(c);
    const others = (c.members ?? []).filter((m) => m.id !== userId);
    const unreadText =
      badge.count > 0
        ? c.mentions > 0 && c.kind === "channel"
          ? c.mentions === 1 ? t("1 Erwähnung", "1 mention") : t(`${c.mentions} Erwähnungen`, `${c.mentions} mentions`)
          : t(`${badge.count} ungelesen`, `${badge.count} unread`)
        : badge.dot
          ? t("Neue Nachrichten", "New messages")
          : "";
    return (
      <a
        key={c.id}
        href={`#${chatHash(c.id)}`}
        className={`favorite-nav chat-nav-row${current === c.id ? " selected" : ""}${badge.count || badge.dot ? " unread" : ""}${c.notify === "muted" || (c.mutedUntil ?? 0) > Date.now() ? " muted" : ""}`}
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
        <span className={`chat-nav-icon${c.kind === "direct" ? " direct" : ""}`} aria-hidden="true">
          {c.kind === "direct" ? (
            others.length === 1 ? (
              <span className="chat-avatar-presence">
                <Avatar name={others[0].name} userId={others[0].id} small />
                <PresenceDot presence={presence[others[0].id]} />
              </span>
            ) : (
              <UsersThree size={16} />
            )
          ) : c.rules?.voice ? (
            <SpeakerHigh size={15} />
          ) : c.icon ? (
            <span className="chat-nav-emoji">{c.icon}</span>
          ) : c.private ? (
            <Lock size={15} />
          ) : (
            <Hash size={15} />
          )}
        </span>
        <span className="chat-nav-title">{title}</span>
        {c.kind === "direct" && others.length === 1 && presence[others[0].id]?.status?.emoji && (
          <span className="chat-status-emoji" aria-hidden="true">
            {presence[others[0].id].status!.emoji}
          </span>
        )}
        {badge.count > 0 ? (
          // Read out through the row's name (aria-label above).
          <CountBadge className="chat-nav-count" emphasis={badge.strong} count={badge.count} />
        ) : badge.dot ? (
          <span className="chat-nav-dot" aria-hidden="true" />
        ) : null}
      </a>
    );
  };
  // A voice room: the row, "Beitreten" beside it and who is in it below.
  const channelRow = (c: ChannelSummary) => {
    if (!c.rules?.voice || !callsShown) return row(c);
    const people = c.voicePeople ?? [];
    const mine = active?.key === callKey({ kind: "channel", id: c.id });
    const title = conversationTitle(c, userId, words);
    const may = mine || people.length > 0 || c.mayCall;
    return (
      <div key={c.id} className={`chat-voice-room${people.length ? " busy" : ""}${mine ? " mine" : ""}`} data-voice-room={c.id}>
        <div className="chat-voice-row">
          {row(c)}
          {may && (
            <button
              type="button"
              className="icon-button chat-voice-join"
              aria-label={mine ? t(`Zum Sprachraum ${title}`, `Go to the voice room ${title}`) : t(`Sprachraum ${title} beitreten`, `Join the voice room ${title}`)}
              title={mine ? t("Zum Sprachraum", "Go to the voice room") : t("Beitreten", "Join")}
              onClick={() => void enterVoiceRoom(c.id, { id: userId, name: userName })}
            >
              <PhoneCall size={14} weight={mine ? "fill" : "regular"} />
            </button>
          )}
        </div>
        {people.length > 0 && (
          <ul className="chat-voice-people" aria-label={t(`Im Sprachraum ${title}`, `In the voice room ${title}`)}>
            {people.map((p) => (
              <li key={p.id}>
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
    <section className={`nav-section chat-section${shut ? " space-collapsed" : ""}${inTab ? " chat-section-tab" : ""}`} aria-label={t("Chat", "Chat")} data-chat-nav="">
      <SectionHeader
        heading={inTab ? 2 : undefined}
        label={
          <>
            {t("Chat", "Chat")}
            {!inTab && folded && total.count > 0 && (
              <CountBadge className="chat-nav-count" emphasis count={total.count} label={t(`${total.count} ungelesen`, `${total.count} unread`)} />
            )}
          </>
        }
        collapsed={folded}
        onToggle={inTab ? undefined : () => onFold(!folded)}
        controls="chat-nav-list"
        actions={
          <>
            <a
              href={`#${chatHash()}`}
              className="ui-icon-button ui-size-sm chat-nav-overview"
              data-active={current === "" || undefined}
              aria-current={current === "" ? "page" : undefined}
              aria-label={t("Alle Unterhaltungen", "All conversations")}
              title={t("Alle Unterhaltungen", "All conversations")}
              data-open-place=""
              onClick={(e) => {
                e.preventDefault();
                onOpen(chatHash(), e);
              }}
            >
              <ChatsCircle />
            </a>
            <IconButton size="sm" label={t("Dein Status", "Your status")} icon={<Smiley />} onClick={() => setStatus(true)} />
            {callsShown && <CallLogButton workspaceId={workspaceId} onOpen={(id, e) => onOpen(chatHash(id), e)} />}
            <Dropdown.Root>
              <Dropdown.Trigger asChild>
                <IconButton size="sm" label={t("Neue Unterhaltung", "New conversation")} icon={<Plus />} />
              </Dropdown.Trigger>
              <Dropdown.Portal>
                <MenuContent className="dropdown chat-menu" align="end" sideOffset={4} collisionPadding={safeCollisionPadding()}>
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
          </>
        }
      />
      {inTab && (
        <div className="chat-nav-tools">
          <div className="tree-filter chat-nav-filter">
            <MagnifyingGlass size={14} aria-hidden="true" />
            <input
              type="search"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              onKeyDown={(e) => e.key === "Escape" && setFilter("")}
              placeholder={t("Unterhaltungen filtern", "Filter conversations")}
              aria-label={t("Unterhaltungen filtern", "Filter conversations")}
            />
            <button
              type="button"
              className={`chat-nav-unread-first${unreadFirst ? " active" : ""}`}
              aria-pressed={unreadFirst}
              aria-label={t("Ungelesene zuerst", "Unread first")}
              title={t("Ungelesene zuerst", "Unread first")}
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
            {list && query && !channels.length && !direct.length && (
              <p className="sidebar-empty">{t("Keine Unterhaltung heißt so.", "No conversation has that name.")}</p>
            )}
            {!list && (
              <LoadState size="sm" error={error} onRetry={() => void loadChatList(workspaceId, true)}>
                <ListSkeleton rows={4} avatar />
              </LoadState>
            )}
            {groups.map(([spaceId, items]) => (
              <div key={spaceId} className="chat-nav-group" role="group" aria-label={groups.length > 1 ? spaceName(spaceId) : t("Kanäle", "Channels")}>
                {groups.length > 1 && <div className="collection-nav-heading chat-nav-heading">{spaceName(spaceId)}</div>}
                {items.map(channelRow)}
              </div>
            ))}
            {list && (!query || direct.length > 0) && (
              <div className="chat-nav-group" role="group" aria-label={t("Direktnachrichten", "Direct messages")}>
                <div className="collection-nav-heading chat-nav-heading">{t("Direktnachrichten", "Direct messages")}</div>
                {shownDirect.map(row)}
                {!allDirect.length && (
                  <button type="button" className="favorite-nav chat-nav-row chat-nav-add" onClick={onNewDirect}>
                    <Plus size={16} aria-hidden="true" />
                    <span>{t("Jemandem direkt schreiben", "Write to someone directly")}</span>
                  </button>
                )}
                {!query && direct.length > shownDirect.length && (
                  <a
                    href={`#${chatHash()}`}
                    className="sidebar-empty chat-nav-more"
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
      {status && <StatusDialog workspaceId={workspaceId} onClose={() => setStatus(false)} />}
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
