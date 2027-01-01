"use client";
// What a conversation's row shows, the same in the sidebar (chat-nav.tsx) and
// in the overview (chat-view.tsx): its icon, and in words for the row's name
// its unread messages and whether it is muted.
import type { ReactNode } from "react";
import { BellSlash, Hash, Lock, SpeakerHigh, UsersThree } from "@phosphor-icons/react";
import { Avatar } from "../ui";
import { badgeOf, mutedNow } from "@/lib/chat-client";
import type { ChannelSummary } from "@/lib/chat";

export function rowState(c: ChannelSummary, t: (de: string, en: string) => string) {
  const badge = badgeOf(c);
  const unread =
    badge.count > 0
      ? c.mentions > 0 && c.kind === "channel"
        ? c.mentions === 1 ? t("1 Erwähnung", "1 mention") : t(`${c.mentions} Erwähnungen`, `${c.mentions} mentions`)
        : t(`${badge.count} ungelesen`, `${badge.count} unread`)
      : badge.dot
        ? t("Neue Nachrichten", "New messages")
        : "";
  const muted = mutedNow(c);
  const stateText = [unread, muted && t("Stumm", "Muted")].filter(Boolean).join(", ");
  return { badge, muted, stateText, className: `${badge.count || badge.dot ? " unread" : ""}${muted ? " muted" : ""}` };
}

// A muted conversation (for good or for a while): a small crossed-out bell
// where its number would be. Said through the row's name (stateText).
export const MutedMark = () => <BellSlash className="chat-muted-mark" size={14} aria-hidden="true" />;

// `children`: on the picture of a direct message's person (who is online).
export function ConversationIcon({ conversation: c, userId, children }: { conversation: ChannelSummary; userId: string; children?: ReactNode }) {
  const others = (c.members ?? []).filter((m) => m.id !== userId);
  return (
    <span className={`chat-nav-icon${c.kind === "direct" ? " direct" : ""}`} aria-hidden="true">
      {c.kind === "direct" ? (
        others.length === 1 ? (
          <span className="chat-avatar-presence">
            <Avatar name={others[0].name} userId={others[0].id} small />
            {children}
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
  );
}
