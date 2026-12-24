"use client";
// The chat's screen (#951): #chat shows every conversation (channels by
// space, direct messages, with "Neuer Kanal" and "Neue Direktnachricht" –
// the way in on phones), #chat/<conversation> the conversation itself, in
// the main area or the split view (modules/app-shell/ui/workspace-app.tsx). Loaded
// only when the chat opens: the document page's code stays as it was.
import type { ChatContext } from "@/modules/chat/ui/chat-context";
export type { ChatContext } from "@/modules/chat/ui/chat-context";
import "@/modules/chat/ui/chat.css";
import { cn } from "@/modules/ui/cn";
import { AVATAR_PRESENCE, NAV_EMOJI, NAV_ICON } from "./chat-classes";
import { useState } from "react";
import dynamic from "@/modules/ui/ui/lazy-view";
import { At, Hash, Lock, Plus, Smiley, UsersThree } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Avatar } from "@/modules/ui/ui/ui";
import { useChatList } from "./chat-store";
import { useChatWords } from "./chat-names";
import { PresenceDot, usePresence } from "./presence";
const NO_CHANNELS: ChannelSummary[] = [];
import { ChatConversation } from "./chat-conversation";
import { badgeOf, chatHash, conversationTitle, type ChatPlace } from "@/modules/chat/chat-client";
import type { ChannelSummary } from "@/modules/chat/chat";

const NewChannelDialog = dynamic(() => import("./chat-dialogs").then((m) => ({ default: m.NewChannelDialog })), { ssr: false });
const NewDirectDialog = dynamic(() => import("./chat-dialogs").then((m) => ({ default: m.NewDirectDialog })), { ssr: false });
const StatusDialog = dynamic(() => import("./chat-dialogs").then((m) => ({ default: m.StatusDialog })), { ssr: false });

// A group of the overview: a space's channels, the direct messages.
const GROUP_HEADING = cn("mx-0 mt-5 mb-1.5 text-sm text-muted-foreground");
const GROUP_LIST = cn("m-0 list-none p-0");

export default function ChatView({ ctx, place, pane = false }: { ctx: ChatContext; place: ChatPlace; pane?: boolean }) {
  if (place.channelId)
    return (
      <div className="flex h-full min-h-0 flex-col">
        <ChatConversation key={place.channelId} ctx={ctx} channelId={place.channelId} messageId={place.messageId} pane={pane} onBack={() => ctx.navigate(chatHash())} />
      </div>
    );
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ChatOverview ctx={ctx} />
    </div>
  );
}

export function ChatOverview({ ctx }: { ctx: ChatContext }) {
  const t = useT();
  const { list, error } = useChatList(ctx.workspaceId);
  const [dialog, setDialog] = useState<"channel" | "direct" | "status" | null>(null);
  const presence = usePresence(ctx.workspaceId);
  const words = useChatWords(list?.channels ?? NO_CHANNELS);
  const mayCreate = ctx.writableSpaces === null || ctx.writableSpaces.size > 0;
  const row = (c: ChannelSummary) => {
    const badge = badgeOf(c);
    const others = (c.members ?? []).filter((m) => m.id !== ctx.me.id);
    return (
      <li key={c.id}>
        <a href={`#${chatHash(c.id)}`} className={cn("flex items-center gap-2.5 rounded-control px-2.5 py-2 text-secondary-text no-underline hover-hover:hover-any:bg-hover focus-visible:bg-hover", (badge.count || badge.dot) && "font-semibold text-foreground")}>
          <span className={cn(NAV_ICON, c.kind === "direct" && "w-[1.4375rem]")} aria-hidden="true">
            {c.kind === "direct" ? (
              others.length === 1 ? (
                <span className={AVATAR_PRESENCE}>
                  <Avatar name={others[0].name} userId={others[0].id} small />
                </span>
              ) : (
                <UsersThree size={16} />
              )
            ) : c.icon ? (
              <span className={NAV_EMOJI}>{c.icon}</span>
            ) : c.private ? (
              <Lock size={15} />
            ) : (
              <Hash size={15} />
            )}
          </span>
          <span className="min-w-0 flex-1 truncate">{conversationTitle(c, ctx.me.id, words)}</span>
          {c.joined === false && <span className="chip">{t("Nicht beigetreten", "Not joined")}</span>}
          {c.kind === "direct" && others.length === 1 && <PresenceDot presence={presence[others[0].id]} withStatus className="ms-auto" />}
          {c.archived && <span className="chip">{t("Archiviert", "Archived")}</span>}
          {badge.count > 0 && <span className={cn("notification-count rounded-control", !badge.strong && "bg-hover text-secondary-text")}>{badge.count}</span>}
        </a>
      </li>
    );
  };
  const bySpace = ctx.spaces
    .filter((s) => !s.deleted_at)
    .map((s) => ({ space: s, channels: (list?.channels ?? []).filter((c) => c.spaceId === s.id) }))
    .filter((g) => g.channels.length);
  return (
    // At the top: the pane is a column, where the frame's automatic margins
    // put a short list in the middle of the height (#1595).
    <div className="utility-content my-0 w-full chat-narrow:px-4 chat-narrow:pt-6 chat-narrow:pb-20">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="m-0 text-lg">{t("Chat", "Chat")}</h1>
        <div className="no-select flex flex-wrap gap-2">
          {mayCreate && (
            <button type="button" className="button" onClick={() => setDialog("channel")}>
              <Plus size={15} aria-hidden="true" /> {t("Neuer Kanal", "New channel")}
            </button>
          )}
          <button type="button" className="button" onClick={() => setDialog("direct")}>
            <At size={15} aria-hidden="true" /> {t("Neue Direktnachricht", "New direct message")}
          </button>
          <button type="button" className="button" onClick={() => setDialog("status")}>
            <Smiley size={15} aria-hidden="true" /> {t("Status", "Status")}
          </button>
        </div>
      </header>
      {error && <p className="muted">{error}</p>}
      {list && !list.enabled && <p className="muted">{t("Der Chat ist in diesem Arbeitsbereich ausgeschaltet.", "Chat is switched off in this workspace.")}</p>}
      {bySpace.map((g) => (
        <section key={g.space.id}>
          <h2 className={GROUP_HEADING}>{g.space.name}</h2>
          <ul className={GROUP_LIST}>{g.channels.map(row)}</ul>
        </section>
      ))}
      <section>
        <h2 className={GROUP_HEADING}>{t("Direktnachrichten", "Direct messages")}</h2>
        {list && !list.direct.length ? <p className="muted">{t("Noch keine Direktnachrichten.", "No direct messages yet.")}</p> : <ul className={GROUP_LIST}>{(list?.direct ?? []).map(row)}</ul>}
      </section>
      {dialog === "channel" && <NewChannelDialog ctx={ctx} onClose={() => setDialog(null)} />}
      {dialog === "direct" && <NewDirectDialog ctx={ctx} onClose={() => setDialog(null)} />}
      {dialog === "status" && <StatusDialog workspaceId={ctx.workspaceId} onClose={() => setDialog(null)} />}
    </div>
  );
}
