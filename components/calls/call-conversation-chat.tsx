"use client";
// The chat of a conversation's call (#951 with #952): a call of a channel or
// a direct conversation writes into that conversation – what is said there
// stays with it, for everyone who may read it, like any message. A page's
// call keeps its own chat, in this tab only (components/calls/call-panel.tsx).
// In an end-to-end encrypted space, and while the chat is switched off,
// the call's chat stays the ephemeral one (call-panel.tsx CallChat decides).
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { PaperPlaneRight } from "@phosphor-icons/react";
import type { ChannelSummary } from "@/lib/chat";
import type { ChatMessage } from "@/lib/chat-client";
import { counted } from "@/lib/counted";
import { useT } from "../i18n";
import { LoadState } from "../load-state";
import { api, reportError } from "../ui";
import { CHAT_CHANGED_EVENT } from "../use-workspace-signals";
import { ChatText, NO_REFS, type ChatRefs } from "../chat/chat-text";
import { useLiveWhen } from "../focus-after";

const SHOWN = 40;
const NO_PEOPLE: ReadonlyMap<string, string> = new Map();
const NO_PAGES: ReadonlyMap<string, { title: string }> = new Map();
type Page = { channel: ChannelSummary; messages: ChatMessage[]; refs: ChatRefs };

export function ConversationCallChat({ channelId, self, mayWrite }: { channelId: string; self: { id: string; name: string }; mayWrite: boolean }) {
  const t = useT();
  const [page, setPage] = useState<Page | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLOListElement | null>(null);
  const asked = useRef(0);
  const load = useCallback(async () => {
    const request = ++asked.current;
    try {
      const next = await api<Page>(`/api/chat/messages?channel=${encodeURIComponent(channelId)}&limit=${SHOWN}`);
      if (request !== asked.current) return;
      setPage(next);
      setFailed(null);
    } catch (e) {
      // Shown only while nothing is there; the next signal tries again too.
      if (request === asked.current) setFailed(e);
    }
  }, [channelId]);
  useEffect(() => {
    void load();
    const changed = (e: Event) => {
      const ids = (e as CustomEvent<string[] | null>).detail;
      if (!ids?.length || ids.includes(channelId)) void load();
    };
    window.addEventListener(CHAT_CHANGED_EVENT, changed);
    return () => window.removeEventListener(CHAT_CHANGED_EVENT, changed);
  }, [channelId, load]);
  const live = useLiveWhen(!!page);
  const shown = (page?.messages ?? []).filter((m) => !m.deleted && (m.text || m.attachments.length));
  // By its id: a full page (SHOWN) keeps its length.
  const newest = shown.at(-1)?.id;
  useEffect(() => {
    list.current?.lastElementChild?.scrollIntoView({ block: "nearest" });
  }, [newest]);
  const submit = async () => {
    const line = text.trim();
    if (!line || busy) return;
    setBusy(true);
    try {
      await api("/api/command", { action: "chat.send", channelId, messageId: crypto.randomUUID(), text: line });
      setText("");
      await load();
    } catch (e) {
      reportError(e);
    } finally {
      setBusy(false);
    }
  };
  const key = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submit();
    }
  };
  return (
    <section className="call-chat" aria-label={t("Chat im Anruf", "Chat in the call")}>
      <p className="call-hint subtle">{t("Geht in die Unterhaltung – alle, die sie lesen dürfen, sehen es.", "Goes into the conversation – everyone who may read it sees it.")}</p>
      <div role="log" aria-live={live} aria-label={t("Nachrichten", "Messages")}>
        <ol ref={list} className="call-chat-list">
          {shown.map((m) => (
            <li key={m.id} className={m.author?.id === self.id ? "mine" : undefined}>
              <span className="call-chat-name">{m.author?.id === self.id ? t("Du", "You") : (m.author?.name ?? t("Gelöschtes Konto", "Deleted account"))}</span>
              <span className="call-chat-text">
                {m.text ? <ChatText text={m.text} refs={page?.refs ?? NO_REFS} me={self.id} people={NO_PEOPLE} pages={NO_PAGES} /> : counted(t, "files", m.attachments.length)}
              </span>
            </li>
          ))}
        </ol>
      </div>
      {!page ? (
        <LoadState
          error={failed}
          onRetry={() => {
            setFailed(null);
            void load();
          }}
          size="sm"
        >
          <p className="call-hint subtle">{t("Wird geladen …", "Loading …")}</p>
        </LoadState>
      ) : mayWrite && page.channel.mayPost ? (
        <form
          className="call-chat-form"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <textarea value={text} rows={1} maxLength={8000} placeholder={t("Nachricht an die Unterhaltung", "Message to the conversation")} aria-label={t("Nachricht an die Unterhaltung", "Message to the conversation")} onChange={(e) => setText(e.target.value)} onKeyDown={key} />
          <button type="submit" className="icon-button" aria-label={t("Senden", "Send")} title={t("Senden", "Send")} disabled={!text.trim() || busy}>
            <PaperPlaneRight size={18} />
          </button>
        </form>
      ) : (
        <p className="call-hint subtle">{t("Du kannst hier nur lesen.", "You can only read here.")}</p>
      )}
    </section>
  );
}
