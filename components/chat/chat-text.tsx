"use client";
// A chat message's text (#951): Markdown of the editor's subset as React
// elements (components/ai-markdown.tsx – never HTML), with its references
// drawn in place: people as "@Name" (oneself highlighted), @channel, pages
// and records as links under the title the reader may see – "Kein Zugriff"
// otherwise (lib/chat.ts refs never carry a title the reader cannot open).
import { Fragment, type ReactNode } from "react";
import { AiMarkdown } from "../ai-markdown";
import { useT } from "../i18n";
import { pageLocationHash } from "@/lib/page-location";
import { protectTokens, restoreTokens } from "@/lib/chat-client";
import { MentionLink } from "../page-link-icons-store";
import { usePersonButton } from "../person-mentions";

export type ChatRefs = { users: Record<string, string | null>; pages: Record<string, { title: string; icon: string; kind: string } | null> };
export const NO_REFS: ChatRefs = { users: {}, pages: {} };

export function ChatText({
  text,
  refs,
  me,
  people,
  pages,
}: {
  text: string;
  refs: ChatRefs;
  me: string;
  // Who and what the reader knows already (encrypted messages come without refs).
  people: ReadonlyMap<string, string>;
  pages: ReadonlyMap<string, { title: string }>;
}) {
  const t = useT();
  const personButton = usePersonButton();
  const { text: safe, tokens } = protectTokens(text);
  const render = (part: string, key: string): ReactNode => {
    if (!//.test(part)) return part;
    return restoreTokens(part, tokens).map((p, i) => {
      const k = `${key}.${i}`;
      if (p.kind === "text") return <Fragment key={k}>{p.text}</Fragment>;
      if (p.kind === "channel")
        return (
          <span key={k} className="chat-mention channel">
            @channel
          </span>
        );
      if (p.kind === "user") {
        const name = refs.users[p.id] ?? people.get(p.id) ?? t("Unbekannt", "Unknown");
        return (
          <span key={k} className={`chat-mention${p.id === me ? " self" : ""}`} data-mention={p.id} {...personButton(p.id)}>
            @{name}
          </span>
        );
      }
      const title = refs.pages[p.id]?.title ?? pages.get(p.id)?.title;
      return title !== undefined ? (
        // A record's mention in its option's colour (#1066).
        <MentionLink key={k} className="chat-page-link" href={pageLocationHash({ pageId: p.id, rowId: p.rowId ?? undefined })}>
          {title || t("Ohne Titel", "Untitled")}
        </MentionLink>
      ) : (
        <span key={k} className="chat-page-link locked">
          {t("Kein Zugriff", "No access")}
        </span>
      );
    });
  };
  return <AiMarkdown text={safe} renderText={render} />;
}
