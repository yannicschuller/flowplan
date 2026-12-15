"use client";
// The chat of a conversation's call (#951 with #952): a call of a channel or
// a direct conversation writes into that conversation – what is said there
// stays with it, for everyone who may read it, like any message. A page's
// call keeps its own chat, in this tab only (modules/calls/ui/call-panel.tsx, which shows this through the shell's slot, modules/app-shell/ui/host-registration.ts).
// In an end-to-end encrypted space, and while the chat is switched off,
// the call's chat stays the ephemeral one (call-panel.tsx CallChat decides).
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { useWindowListener } from "@/modules/ui/ui/browser-effects";
import { useCallback, useRef, useState, type KeyboardEvent } from "react";
import { PaperPlaneRight } from "@phosphor-icons/react";
import type { ChannelSummary } from "@/modules/chat/chat";
import type { ChatMessage } from "@/modules/chat/chat-client";
import { useT } from "@/modules/i18n/ui/i18n";
import { CHAT, CHAT_FIELD, CHAT_FORM, CHAT_LINE, CHAT_LIST, CHAT_TEXT, chatName, hint } from "@/modules/calls/ui/call-parts";
import { api, reportError } from "@/modules/ui/ui/ui";
import { CHAT_CHANGED_EVENT } from "@/modules/ui/ui/use-workspace-signals";
import { useComposerDraft } from "./chat-composer";
import { ChatText, NO_REFS, type ChatRefs } from "./chat-text";

const SHOWN = 40;
const NO_PEOPLE: ReadonlyMap<string, string> = new Map();
const NO_PAGES: ReadonlyMap<string, { title: string }> = new Map();
type Page = { channel: ChannelSummary; messages: ChatMessage[]; refs: ChatRefs };

type CallChatProps = { channelId: string; self: { id: string; name: string }; mayWrite: boolean };

export function ConversationCallChat(props: CallChatProps) {
  return <CallMessages key={`${props.self.id}:${props.channelId}`} {...props} />;
}

function CallMessages({ channelId, self, mayWrite }: CallChatProps) {
  const t = useT();
  const [page, setPage] = useState<Page | null>(null);
  const { draft: { text, refs }, inputProps, edit, beginSend, clearSent, endSend } = useComposerDraft();
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLOListElement | null>(null);
  const lifetime = useRef<AbortSignal | null>(null);
  const latest = useRef(0);
  const load = useCallback(async (given?: AbortSignal | null) => {
    const signal = given === undefined ? lifetime.current : given;
    if (!signal || signal.aborted) return;
    lifetime.current = signal;
    const request = ++latest.current;
    try {
      const next = await api<Page>(`/api/chat/messages?channel=${encodeURIComponent(channelId)}&limit=${SHOWN}`, undefined, {}, signal);
      if (!signal.aborted && request === latest.current) setPage(next);
    } catch {
      // The next signal tries again.
    }
  }, [channelId]);
  useAbortableTask(load, { onError: reportError });
  useWindowListener(CHAT_CHANGED_EVENT, (event) => {
    const ids: string[] | null = event instanceof CustomEvent ? event.detail : null;
    if (!ids || ids.includes(channelId)) load().catch(reportError);
  });
  const shown = (page?.messages ?? []).filter((m) => !m.deleted && (m.text || m.attachments.length));
  useLayoutSync(() => {
    if (shown.length) list.current?.lastElementChild?.scrollIntoView({ block: "nearest" });
  }, [shown.length]);
  const submit = async () => {
    const line = text.trim();
    if (!line || busy || !beginSend()) return;
    setBusy(true);
    try {
      await api("/api/command", { action: "chat.send", channelId, messageId: crypto.randomUUID(), text: line });
      clearSent();
      await load();
    } catch (e) {
      reportError(e);
    }
    endSend();
    setBusy(false);
  };
  const key = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit().catch(reportError);
    }
  };
  return (
    <section className={CHAT} aria-label={t("Chat im Anruf", "Chat in the call")}>
      <p className={hint("subtle")}>{t("Geht in die Unterhaltung – alle, die sie lesen dürfen, sehen es.", "Goes into the conversation – everyone who may read it sees it.")}</p>
      <ol ref={list} className={CHAT_LIST}>
        {shown.map((m) => (
          <li key={m.id} className={CHAT_LINE}>
            <span className={chatName(m.author?.id === self.id)}>{m.author?.id === self.id ? t("Du", "You") : (m.author?.name ?? t("Gelöschtes Konto", "Deleted account"))}</span>
            <span className={CHAT_TEXT}>
              {m.text ? <ChatText text={m.text} refs={page?.refs ?? NO_REFS} me={self.id} people={NO_PEOPLE} pages={NO_PAGES} /> : t(`${m.attachments.length} Datei(en)`, `${m.attachments.length} file(s)`)}
            </span>
          </li>
        ))}
      </ol>
      {mayWrite && page?.channel.mayPost ? (
        <form
          className={CHAT_FORM}
          onSubmit={(e) => {
            e.preventDefault();
            submit().catch(reportError);
          }}
        >
          <textarea className={CHAT_FIELD} value={text} rows={1} maxLength={8000} placeholder={t("Nachricht an die Unterhaltung", "Message to the conversation")} aria-label={t("Nachricht an die Unterhaltung", "Message to the conversation")} {...inputProps} onChange={(e) => edit({ text: e.target.value, refs }, e.target.selectionStart)} onKeyDown={key} />
          <button type="submit" className="icon-button" aria-label={t("Senden", "Send")} title={t("Senden", "Send")} disabled={!text.trim() || busy}>
            <PaperPlaneRight size={18} />
          </button>
        </form>
      ) : (
        <p className={hint("subtle")}>{t("Du kannst hier nur lesen.", "You can only read here.")}</p>
      )}
    </section>
  );
}
