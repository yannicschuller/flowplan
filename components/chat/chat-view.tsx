"use client";
// The chat's screen (#951): #chat shows every conversation (channels by
// space, direct messages, with "Neuer Kanal" and "Neue Direktnachricht" –
// the way in on phones), #chat/<conversation> the conversation itself, in
// the main area or the split view (components/workspace-app.tsx). Loaded
// only when the chat opens: the document page's code stays as it was.
import "@/app/chat.css";
import { useState } from "react";
import { loadView } from "../load-view";
import dynamic from "next/dynamic";
import { At, ChatsCircle, Hash, Lock, Plus, Smiley, UsersThree } from "@phosphor-icons/react";
import { useT } from "../i18n";
import { LoadState } from "../load-state";
import { ListSkeleton } from "../skeleton";
import { Avatar } from "../ui";
import { loadChatList, useChatList } from "./chat-store";
import { useChatWords } from "./chat-names";
import { PresenceDot, usePresence } from "./presence";
const NO_CHANNELS: ChannelSummary[] = [];
import { ChatConversation } from "./chat-conversation";
import { badgeOf, chatHash, conversationTitle, type ChatPlace } from "@/lib/chat-client";
import type { ComposerPage } from "./chat-composer";
import type { ChatUpload } from "./chat-upload";
import type { MediaPick } from "../media-picker";
import type { ChannelSummary } from "@/lib/chat";

const NewChannelDialog = dynamic(() => loadView(() => import("./chat-dialogs").then((m) => ({ default: m.NewChannelDialog }))), { ssr: false });
const NewDirectDialog = dynamic(() => loadView(() => import("./chat-dialogs").then((m) => ({ default: m.NewDirectDialog }))), { ssr: false });
const StatusDialog = dynamic(() => loadView(() => import("./chat-dialogs").then((m) => ({ default: m.StatusDialog }))), { ssr: false });

export type ChatContext = {
  workspaceId: string;
  me: { id: string; name: string };
  // The workspace's members (guests marked: they have no chat).
  members: readonly { id: string; name: string; email?: string; guest?: number | boolean }[];
  spaces: readonly { id: string; name: string; deleted_at?: string | null; encrypted?: number | boolean | null }[];
  // Spaces this person may create channels in (null: by the workspace role).
  writableSpaces: ReadonlySet<string> | null;
  // The pages this person may read, under the titles they know.
  pages: readonly (ComposerPage & { space_id: string })[];
  onOpenPage: (pageId: string, rowId: string | null) => void;
  navigate: (hash: string) => void;
  // The open conversation belongs to another workspace (a link, a
  // notification): the app goes there, as it does for a page.
  onOtherWorkspace?: (workspaceId: string) => void;
  upload?: (channelId: string, ...file: Parameters<ChatUpload>) => Promise<MediaPick>;
};

export default function ChatView({ ctx, place, pane = false }: { ctx: ChatContext; place: ChatPlace; pane?: boolean }) {
  if (place.channelId)
    return (
      <div className="chat-screen">
        <ChatConversation key={place.channelId} ctx={ctx} channelId={place.channelId} messageId={place.messageId} pane={pane} onBack={() => ctx.navigate(chatHash())} />
      </div>
    );
  return (
    <div className="chat-screen">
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
        <a href={`#${chatHash(c.id)}`} className={`chat-overview-row${badge.count || badge.dot ? " unread" : ""}`}>
          <span className={`chat-nav-icon${c.kind === "direct" ? " direct" : ""}`} aria-hidden="true">
            {c.kind === "direct" ? (
              others.length === 1 ? (
                <span className="chat-avatar-presence">
                  <Avatar name={others[0].name} userId={others[0].id} small />
                </span>
              ) : (
                <UsersThree size={16} />
              )
            ) : c.icon ? (
              <span className="chat-nav-emoji">{c.icon}</span>
            ) : c.private ? (
              <Lock size={15} />
            ) : (
              <Hash size={15} />
            )}
          </span>
          <span className="chat-overview-name">{conversationTitle(c, ctx.me.id, words)}</span>
          {c.joined === false && <span className="chip">{t("Nicht beigetreten", "Not joined")}</span>}
          {c.kind === "direct" && others.length === 1 && <PresenceDot presence={presence[others[0].id]} withStatus />}
          {c.archived && <span className="chip">{t("Archiviert", "Archived")}</span>}
          {badge.count > 0 && <span className={`notification-count${badge.strong ? "" : " quiet"}`}>{badge.count}</span>}
        </a>
      </li>
    );
  };
  const bySpace = ctx.spaces
    .filter((s) => !s.deleted_at)
    .map((s) => ({ space: s, channels: (list?.channels ?? []).filter((c) => c.spaceId === s.id) }))
    .filter((g) => g.channels.length);
  return (
    <div className="chat-overview utility-content">
      <header className="utility-title">
        <ChatsCircle size={30} aria-hidden="true" />
        <h1>{t("Chat", "Chat")}</h1>
        <div className="utility-title-actions">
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
      {!list && (
        <LoadState error={error} onRetry={() => void loadChatList(ctx.workspaceId, true)}>
          <ListSkeleton rows={4} avatar />
        </LoadState>
      )}
      {list && !list.enabled && <p className="muted">{t("Der Chat ist in diesem Arbeitsbereich ausgeschaltet.", "Chat is switched off in this workspace.")}</p>}
      {bySpace.map((g) => (
        <section key={g.space.id} className="chat-overview-group">
          <h2>{g.space.name}</h2>
          <ul>{g.channels.map(row)}</ul>
        </section>
      ))}
      {list && (
        <section className="chat-overview-group">
          <h2>{t("Direktnachrichten", "Direct messages")}</h2>
          {!list.direct.length ? <p className="muted">{t("Noch keine Direktnachrichten.", "No direct messages yet.")}</p> : <ul>{list.direct.map(row)}</ul>}
        </section>
      )}
      {dialog === "channel" && <NewChannelDialog ctx={ctx} onClose={() => setDialog(null)} />}
      {dialog === "direct" && <NewDirectDialog ctx={ctx} onClose={() => setDialog(null)} />}
      {dialog === "status" && <StatusDialog workspaceId={ctx.workspaceId} onClose={() => setDialog(null)} />}
    </div>
  );
}
