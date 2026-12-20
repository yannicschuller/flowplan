"use client";
// An open conversation (#951): its header (name, topic, notification
// level, settings), the messages – older ones load while scrolling up, the
// "Neu" line above the first unread one, read marks while the newest is in
// view –, the composer and a thread beside it (over it on phones). A
// message's link (#chat/<conversation>/<message>) scrolls to it, or opens
// its thread when it is a reply. In end-to-end encrypted spaces the
// messages are encrypted and decrypted here with the space key.
import { displayDateTime, displayWeekdayDate } from "@/modules/shared/display-date";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { Fragment, useCallback, useId, useRef, useState, useMemo } from "react";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { MenuContent } from "@/modules/ui/ui/menu-sheet";
import dynamic from "@/modules/ui/ui/lazy-view";
import { ArrowLeft, Bell, BellSlash, BellSimpleRinging, GearSix, Hash, Lock, PushPin, UsersThree, X } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { classifyError } from "@/modules/shared/error-kinds";
import { redactSecrets } from "@/modules/platform/redact";
import { ApiError, PageIcon, api, deviceOffline, isTransient, reportError, showNotice } from "@/modules/ui/ui/ui";
import { showToast } from "@/modules/ui/ui/toast";
import { confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { useE2ee, decryptChats, decryptedChat, encryptChat, openedSpace, openSpace } from "@/modules/auth/ui/e2ee-store";
import { ChatMessageItem, type MessageActions } from "./chat-message";
import { ChatComposer } from "./chat-composer";
import { useConversation, useThread } from "./use-conversation";
import { useChatWords } from "./chat-names";
import { loadChatList, patchConversation, useChatList } from "./chat-store";
import { TypingLine, useTypers, useTypingSender } from "./typing";
import type { ChatContext } from "@/modules/chat/ui/chat-context";
import { PENDING_SEQ, chatHash, conversationTitle, dayKey, firstUnread, mentionsOf, readMark, runsOn, type ChatMessage } from "@/modules/chat/chat-client";
import type { NotifyLevel } from "@/modules/chat/chat-access";
import type { PersonPresence } from "@/modules/chat/chat-presence";
import type { MediaPick } from "@/modules/files/ui/media-picker";
import { CallAnnounce, CallBanner, CallStartButton, startConversationCall, useConversationCall, VoiceRoomBar } from "./chat-call";
import { PresenceDot, usePresence, usePresenceWords } from "./presence";
import { uploadToChat } from "./chat-upload";
import { cn } from "@/modules/ui/cn";

// The day and "new" separators: a label between two lines.
const SEPARATOR = "mx-4 mt-3 mb-1 flex items-center gap-2 text-xs before:flex-1 before:border-t after:flex-1 after:border-t";
const CONVERSATION = "flex h-full min-h-0 flex-1";
const MESSAGES = "min-h-0 flex-1 overflow-y-auto overscroll-contain pt-2 pb-3";
const LOADING = "muted px-5 py-4";
const READONLY = "border-t border-t-border px-5 py-3 text-sm";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";

const ChannelSettingsDialog = dynamic(() => import("./channel-settings").then((m) => ({ default: m.ChannelSettingsDialog })), { ssr: false });
const MessageToDialog = dynamic(() => import("./chat-dialogs").then((m) => ({ default: m.MessageToDialog })), { ssr: false });
const RemindDialog = dynamic(() => import("./chat-dialogs").then((m) => ({ default: m.RemindDialog })), { ssr: false });
const E2eeUnlockDialog = dynamic(() => import("@/modules/auth/ui/e2ee").then((m) => ({ default: m.E2eeUnlockDialog })), { ssr: false });

class ChatLockedError extends Error {}

function reportChatFailure(cause: unknown) {
  if (cause instanceof Error && cause.name === "AbortError") return;
  const { kind, detail } = classifyError(cause instanceof Error ? cause : null);
  const refusal = cause instanceof ApiError && !cause.transient && cause.status >= 400 && cause.status < 500;
  if ((refusal || cause instanceof ChatLockedError) && detail && redactSecrets(detail) === detail) reportError({ kind, detail });
  else reportError({ kind });
}

function chatRefreshFailed(cause: unknown) {
  if (cause instanceof Error && cause.name === "AbortError") return;
  if (!deviceOffline() && !isTransient(cause)) console.warn("Chat refresh failed");
}

let pendingCounter = 0;
function nextPending() {
  return ++pendingCounter;
}

type ConversationProps = { ctx: ChatContext; channelId: string; messageId: string | null; pane: boolean; onBack: (() => void) | null };
type Target = { seq: number | null; thread: string | null; id: string | null };
const NO_TARGET: Target = { seq: null, thread: null, id: null };

export function ChatConversation(props: ConversationProps) {
  return <OpenConversation key={`${props.ctx.me.id}:${props.ctx.workspaceId}:${props.channelId}`} {...props} />;
}

function OpenConversation({ ctx, channelId, messageId, onBack }: ConversationProps) {
  const t = useT();
  const me = ctx.me.id;
  const [thread, setThread] = useState<string | null>(null);
  const [link, setLink] = useState<{ messageId: string | null; target: Target | null }>({ messageId, target: null });
  if (link.messageId !== messageId) setLink({ messageId, target: null });
  const locate = useCallback(async (signal: AbortSignal) => {
    if (!messageId) return null;
    const data = await api<{ parent: ChatMessage; replies: ChatMessage[] }>(`/api/chat/thread?message=${messageId}`, undefined, {}, signal);
    if (data.parent.channelId !== channelId) return NO_TARGET;
    const reply = data.parent.id !== messageId;
    return { seq: data.parent.seq, thread: reply || data.replies.length ? data.parent.id : null, id: messageId };
  }, [messageId, channelId]);
  useAbortableTask(locate, {
    onSuccess(target) {
      if (!target) return;
      setLink({ messageId, target });
      if (target.thread && target.thread !== messageId) setThread(target.thread);
    },
    onError() {
      setLink({ messageId, target: NO_TARGET });
    },
  });
  const target = link.target ?? NO_TARGET;
  const conv = useConversation(channelId, messageId && !link.target ? -1 : target.seq);
  const { list: chatList } = useChatList(ctx.workspaceId, me);
  const channel = conv.channel ?? chatList?.channels.find((item) => item.id === channelId) ?? chatList?.direct.find((item) => item.id === channelId) ?? null;
  const wordChannels = useMemo(() => (channel ? [channel] : []), [channel]);
  const words = useChatWords(wordChannels);
  const [settings, setSettings] = useState(false);
  const [makeOf, setMakeOf] = useState<{ m: ChatMessage; kind: "task" | "page" } | null>(null);
  const [remind, setRemind] = useState<ChatMessage | null>(null);
  const [unlock, setUnlock] = useState(false);
  const [showPins, setShowPins] = useState(false);

  // Encryption: the space's key, and the messages decrypted with it.
  const e2ee = useE2ee();
  const encrypted = !!channel?.encrypted;
  const spaceId = channel?.spaceId ?? null;
  const keyOpen = encrypted && e2ee.unlocked && !!spaceId && !!openedSpace(spaceId);
  const decrypt = useCallback(async (signal: AbortSignal) => {
    if (!encrypted || !spaceId || !e2ee.unlocked) return;
    const open = openedSpace(spaceId) ?? await openSpace(spaceId);
    if (open && !signal.aborted) await decryptChats(spaceId, channelId, conv.messages);
  }, [encrypted, spaceId, e2ee.unlocked, channelId, conv.messages]);
  useAbortableTask(decrypt, { reload: e2ee.revision, onError: chatRefreshFailed });
  const textOf = (m: ChatMessage): string | null => (m.cipher ? (decryptedChat(m.id, m.cipher) ?? null) : m.text);

  // People and pages the texts may name.
  const people = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of ctx.members) map.set(p.id, p.name);
    for (const p of channel?.members ?? []) map.set(p.id, p.name);
    return map;
  }, [ctx.members, channel?.members]);
  const pageMap = new Map(ctx.pages.map((p) => [p.id, { title: p.title }]));
  const mentionable = (channel?.kind === "direct" || channel?.private ? (channel.members ?? []) : ctx.members.filter((p) => !p.guest)).filter((p) => p.id !== me);
  // Who is online, away or in a call (#951, modules/chat/ui/presence.tsx).
  const presence = usePresence(ctx.workspaceId, { viewer: me });
  const presenceWords = usePresenceWords();
  const partner = channel?.kind === "direct" ? (channel.members ?? []).filter((p) => p.id !== me) : [];
  // The conversation's call (#952, modules/chat/ui/chat-call.tsx).
  const call = useConversationCall(channel ? channel.kind : null, channelId);
  const [announce, setAnnounce] = useState(false);
  const announceId = useId();
  const closeAnnounce = () => setAnnounce(false);

  // The "Neu" line: fixed when the conversation opens.
  const [newSince, setNewSince] = useState<string | null | undefined>(undefined);
  if (newSince === undefined && conv.loaded && conv.channel) setNewSince(firstUnread(conv.messages, conv.channel.unread, me));

  // Scrolling: to the target or the "Neu" line first, else to the end; the
  // end stays in view while one is there; older pages keep the place.
  const list = useRef<HTMLDivElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const anchor = useRef<{ height: number; top: number; first: string | undefined } | null>(null);
  const placed = useRef<string | null>(null);
  useLayoutSync(() => {
    const box = list.current;
    if (!box || !conv.loaded) return;
    if (anchor.current) {
      if (conv.messages[0]?.id === anchor.current.first) return;
      box.scrollTop = box.scrollHeight - anchor.current.height + anchor.current.top;
      anchor.current = null;
      return;
    }
    const key = `${channelId}:${target.id ?? ""}`;
    if (placed.current !== key && newSince !== undefined) {
      placed.current = key;
      const goal = (target.id && !target.thread) || (target.id && target.thread === target.id) ? target.id : newSince;
      const el = goal ? box.querySelector<HTMLElement>(`[data-chat-message="${goal}"]`) : null;
      if (el) {
        el.scrollIntoView({ block: goal === target.id ? "center" : "start" });
        if (goal === target.id) {
          el.focus({ preventScroll: true });
        }
      } else box.scrollTop = box.scrollHeight;
      return;
    }
    if (atEnd.current) box.scrollTop = box.scrollHeight;
  }, [conv.messages, conv.loaded, channelId, target, newSince]);
  // Older pages while the top is near.
  const { hasOlder, loadOlder, loaded } = conv;
  const firstRef = useLiveRef(conv.messages[0]?.id);
  useSubscription(() => {
    const el = top.current;
    const box = list.current;
    let observer: IntersectionObserver | undefined;
    let frame: number | undefined;
    let active = true;
    if (el && box && loaded && hasOlder && globalThis.IntersectionObserver) {
      observer = new IntersectionObserver(
        ([entry]) => {
          if (!active || !entry.isIntersecting || anchor.current) return;
          const position = { height: box.scrollHeight, top: box.scrollTop, first: firstRef.current ?? undefined };
          anchor.current = position;
          loadOlder().finally(() => {
            if (active) frame = requestAnimationFrame(() => {
              if (anchor.current === position) anchor.current = null;
            });
          }).catch(chatRefreshFailed);
        },
        { root: box, rootMargin: "300px 0px 0px 0px" },
      );
      observer.observe(el);
    }
    return () => {
      active = false;
      observer?.disconnect();
      if (frame !== undefined) cancelAnimationFrame(frame);
      anchor.current = null;
    };
  }, [hasOlder, loadOlder, loaded, firstRef]);

  // Read marks: the newest message while the end is in view and the tab shown.
  const readSent = useRef(0);
  const markRead = useCallback(() => {
    if (!atEnd.current || document.visibilityState !== "visible") return;
    const seq = readMark(conv.messages, readSent.current);
    if (seq === null || (conv.channel && conv.channel.unread === 0 && readSent.current > 0)) return;
    readSent.current = seq;
    patchConversation(ctx.workspaceId, channelId, { unread: 0, mentions: 0 });
    api("/api/command", { action: "chat.read", channelId, seq }).catch((cause) => {
      if (readSent.current === seq) readSent.current = 0;
      chatRefreshFailed(cause);
    });
  }, [conv.messages, conv.channel, ctx.workspaceId, channelId]);
  useSubscription(() => {
    const timer = window.setTimeout(markRead, 600);
    const shown = () => markRead();
    document.addEventListener("visibilitychange", shown);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", shown);
    };
  }, [markRead]);

  // ---- Writing ----

  const mayPost = !!channel?.mayPost;
  const contentOf = async (messageId: string, text: string) => {
    if (!encrypted) return { text };
    if (!spaceId || !keyOpen) throw new ChatLockedError(t("Entsperre den Bereich, um zu schreiben.", "Unlock the space to write."));
    const mentions = mentionsOf(text);
    return { cipher: await encryptChat(spaceId, channelId, messageId, text), mentions: mentions.people, mentionsChannel: mentions.channel };
  };
  const send = async (text: string, files: MediaPick[], threadId: string | null = null, alsoChannel = false, existing?: ChatMessage, sendAt?: number) => {
    const id = existing?.id ?? crypto.randomUUID();
    if (sendAt) {
      try {
        await api("/api/command", { action: "chat.schedule", channelId, ...(await contentOf(id, text)), ...(!!threadId && { threadId, alsoChannel }), attachments: files.map((f) => f.id), sendAt });
        loadScheduled();
        showToast({ text: t(`Wird am ${displayDateTime(new Date(sendAt))} gesendet.`, `Will be sent on ${displayDateTime(new Date(sendAt))}.`) });
        return true;
      } catch (e) {
        reportChatFailure(e);
        return false;
      }
    }
    const pending: ChatMessage = existing
      ? { ...existing, failed: false, pending: true }
      : {
          id,
          channelId,
          seq: PENDING_SEQ + nextPending(),
          author: { id: me, name: ctx.me.name },
          text,
          cipher: null,
          threadId,
          alsoChannel,
          replyCount: 0,
          lastReplyAt: null,
          createdAt: Date.now(),
          editedAt: null,
          deleted: false,
          reactions: [],
          attachments: files.map((f) => ({ id: f.id, name: f.name, mime: f.mime, size: f.size, url: f.url })),
          links: [],
          mayEdit: false,
          mayDelete: false,
          pending: true,
        };
    const place = (message: ChatMessage) => {
      if (!threadId || alsoChannel) conv.put([message]);
      if (threadId && threadId === thread) threadState.put([message]);
    };
    place(pending);
    atEnd.current = true;
    setNewSince(null);
    try {
      const body = await contentOf(id, existing ? (existing.text ?? "") : text);
      const { message } = await api<{ message: ChatMessage }>("/api/command", {
        action: "chat.send",
        channelId,
        messageId: id,
        ...body,
        ...(!!threadId && { threadId, alsoChannel }),
        ...(!!files.length && { attachments: files.map((f) => f.id) }),
      });
      place(message);
      return true;
    } catch (e) {
      place({ ...pending, pending: false, failed: true });
      reportChatFailure(e);
      return true;
    }
  };
  const actions: MessageActions = {
    react: (m, emoji, on) => {
      api<{ reactions: ChatMessage["reactions"] }>("/api/command", { action: "chat.react", messageId: m.id, emoji, on })
        .then(({ reactions }) => {
          conv.put(conv.messages.filter((x) => x.id === m.id).map((x) => ({ ...x, reactions })));
          if (thread) threadState.reload().catch(chatRefreshFailed);
        })
        .catch(reportChatFailure);
    },
    thread: (m) => setThread(m.id),
    edit: async (m, text) => {
      try {
        const { message } = await api<{ message: ChatMessage }>("/api/command", { action: "chat.edit", messageId: m.id, ...(await contentOf(m.id, text)) });
        conv.put(conv.messages.some((x) => x.id === m.id) ? [message] : []);
        if (thread) threadState.put([message]);
        return true;
      } catch (e) {
        reportChatFailure(e);
        return false;
      }
    },
    remove: (m) => {
      confirmDanger(t("Diese Nachricht löschen?", "Delete this message?"), t("Löschen", "Delete")).then(async (ok) => {
        if (!ok) return;
        await api("/api/command", { action: "chat.delete", messageId: m.id });
        await conv.catchUp();
        if (thread) threadState.reload().catch(chatRefreshFailed);
      }).catch(reportChatFailure);
    },
    toTask: (m) => {
      api<{ pageId: string; rowId: string }>("/api/command", { action: "chat.toTask", messageId: m.id })
        .then((made) =>
          showToast({ text: t("Aufgabe erstellt.", "Task created."), action: { label: t("Öffnen", "Open"), run: () => ctx.onOpenPage(made.pageId, made.rowId) } }),
        )
        .catch(() => setMakeOf({ m, kind: "task" }));
    },
    toPage: (m) => {
      if (!channel?.spaceId) return setMakeOf({ m, kind: "page" });
      api<{ pageId: string }>("/api/command", { action: "chat.toPage", messageId: m.id })
        .then((made) => showToast({ text: t("Seite erstellt.", "Page created."), action: { label: t("Öffnen", "Open"), run: () => ctx.onOpenPage(made.pageId, null) } }))
        .catch(() => setMakeOf({ m, kind: "page" }));
    },
    remind: (m) => setRemind(m),
    pin: channel?.mayPost
      ? (m, on) => {
          api<{ pinned: string[] }>("/api/command", { action: "chat.pin", messageId: m.id, on })
            .then((r) => conv.setPinned(r.pinned))
            .catch(reportChatFailure);
        }
      : undefined,
    copyLink: (m) => {
      const link = `${location.origin}${location.pathname}#${chatHash(channelId, m.id)}`;
      if (!navigator.clipboard) return showNotice(link);
      navigator.clipboard.writeText(link).then(
        () => showNotice(t("Link kopiert.", "Link copied.")),
        () => showNotice(link),
      );
    },
    retry: (m) => {
      send(m.text ?? "", m.attachments, m.threadId, m.alsoChannel, m).catch(reportChatFailure);
    },
    openPage: (pageId, rowId) => ctx.onOpenPage(pageId, rowId),
  };
  const threadState = useThread(channelId, thread);
  // One's own messages waiting to be sent later.
  const [scheduled, setScheduled] = useState<{ id: string; text: string | null; sendAt: number }[]>([]);
  const lastSeq = conv.channel?.lastSeq;
  const [scheduleRequest, setScheduleRequest] = useState({ lastSeq, revision: 0 });
  if (scheduleRequest.lastSeq !== lastSeq) setScheduleRequest({ lastSeq, revision: scheduleRequest.revision + 1 });
  const loadScheduled = () => setScheduleRequest((r) => ({ ...r, revision: r.revision + 1 }));
  const requestScheduled = useCallback((signal: AbortSignal) =>
    api<{ scheduled: typeof scheduled }>(`/api/chat/scheduled?channel=${channelId}`, undefined, {}, signal), [channelId]);
  useAbortableTask(requestScheduled, {
    reload: scheduleRequest.revision,
    onSuccess: (result) => setScheduled(result.scheduled),
    onError: chatRefreshFailed,
  });

  const setLevel = (level: NotifyLevel | null) => {
    api<{ notify: NotifyLevel; own: boolean }>("/api/command", { action: "chat.notify", channelId, level })
      .then((r) => {
        conv.setChannel({ notify: r.notify, notifyOwn: r.own });
        patchConversation(ctx.workspaceId, channelId, { notify: r.notify, notifyOwn: r.own });
      })
      .catch(reportChatFailure);
  };

  const title = channel ? conversationTitle(channel, me, words) : "";
  const placeholder = channel
    ? channel.kind === "direct"
      ? t(`Nachricht an ${title}`, `Message ${title}`)
      : t(`Nachricht an #${title}`, `Message #${title}`)
    : "";
  const composerPages = ctx.pages;
  // "… schreibt" (modules/chat/ui/typing.tsx): one's own only while one may
  // post and shows it ("Anzeigen, wenn ich schreibe"); the others' here and
  // in the open thread.
  const showTyping = chatList?.showTyping !== false;
  const typingOn = mayPost && showTyping && (!encrypted || keyOpen);
  const sayTyping = useTypingSender(channelId, null, typingOn);
  const sayThreadTyping = useTypingSender(channelId, thread, typingOn && !!thread);
  const typers = useTypers(channelId, null, me);
  const threadTypers = useTypers(channelId, thread, me);
  const levelLabel = {
    all: t("Alle Nachrichten", "All messages"),
    mentions: t("Nur Erwähnungen", "Mentions only"),
    muted: t("Stumm", "Muted"),
  } satisfies Record<NotifyLevel, string>;

  const renderList = (messages: ChatMessage[], inThread: boolean) => {
    let lastDay = "";
    return messages.map((m, i) => {
      const day = dayKey(m.createdAt);
      const dayBreak = day !== lastDay;
      lastDay = day;
      return (
        <Fragment key={m.id}>
          {dayBreak && (
            <div className={cn(SEPARATOR, "text-muted-foreground before:border-t-border after:border-t-border")} role="separator">
              <span>{displayWeekdayDate(m.createdAt, LOCALE_TAG, "long")}</span>
            </div>
          )}
          {!inThread && newSince === m.id && (
            <div className={cn(SEPARATOR, "font-semibold text-danger before:border-danger-border after:border-danger-border")} role="separator" aria-label={t("Neue Nachrichten", "New messages")}>
              <span>{t("Neu", "New")}</span>
            </div>
          )}
          <ChatMessageItem
            m={m}
            text={textOf(m)}
            refs={inThread ? threadState.refs : conv.refs}
            me={me}
            people={people}
            pages={pageMap}
            composerPages={composerPages}
            runOn={!dayBreak && runsOn(messages[i - 1], m) && newSince !== m.id}
            highlight={target.id === m.id}
            mayPost={mayPost}
            encrypted={encrypted}
            pinned={conv.pinned.includes(m.id)}
            actions={inThread ? { ...actions, thread: undefined } : actions}
          />
        </Fragment>
      );
    });
  };

  if (conv.error)
    return (
      <div className={cn(CONVERSATION, "flex-col items-center justify-center gap-3 px-4 py-10")}>
        <p>{conv.error}</p>
        {onBack && (
          <button type="button" className="button" onClick={onBack}>
            {t("Zu allen Unterhaltungen", "To all conversations")}
          </button>
        )}
      </div>
    );
  const pinnedMessages = conv.messages.filter((m) => conv.pinned.includes(m.id));
  // Read receipts of a direct conversation: who read one's own last message.
  const lastStored = [...conv.messages].reverse().find((m) => !m.pending && !m.deleted);
  const seenBy =
    channel?.kind === "direct" && lastStored?.author?.id === me && channel.receipts
      ? channel.receipts.filter((r) => r.seq >= lastStored.seq).map((r) => people.get(r.userId) ?? "")
      : [];
  return (
    <div className={CONVERSATION} data-chat-channel={channelId}>
      <section className={cn("flex min-h-0 min-w-0 flex-1 flex-col", thread && "chat-narrow:hidden")} aria-label={title}>
        <header className="chat-header relative flex min-h-13 items-center gap-2 border-b border-b-border px-4 py-2.5">
          {onBack && (
            <button type="button" className="icon-button hidden chat-narrow:inline-flex" aria-label={t("Zu allen Unterhaltungen", "To all conversations")} onClick={onBack}>
              <ArrowLeft size={18} />
            </button>
          )}
          <span className="inline-flex text-muted-foreground" aria-hidden="true">
            {channel?.kind === "direct" ? <UsersThree size={18} /> : channel?.icon ? <span className="text-[1.125rem] leading-none">{channel.icon}</span> : channel?.private ? <Lock size={18} /> : <Hash size={18} />}
          </span>
          <div className="min-w-0 flex-1">
            <h1 className="m-0 truncate text-base">
              {partner.length === 1 && <PresenceDot presence={presence[partner[0].id]} className="me-1.5" />}
              {title || "…"}
            </h1>
            {channel?.topic && <p className="m-0 truncate text-sm text-muted-foreground">{channel.topic}</p>}
            {partner.length === 1 && presence[partner[0].id] && <p className="m-0 truncate text-sm text-muted-foreground">{presenceWords(presence[partner[0].id])}</p>}
          </div>
          {channel?.linkedPage && (
            // The linked page (schema 185): only sent to who may read it.
            <button
              type="button"
              className="chat-bookmark inline-flex max-w-55 flex-none items-center gap-1.5 rounded-control border border-border [background:var(--bg)] px-2.5 py-1 text-sm-plus text-secondary-text hover:[background:var(--hover)] hover:text-foreground chat-narrow:p-1.5 [&_span]:truncate chat-narrow:[&_span]:hidden"
              title={t("Verknüpfte Seite öffnen", "Open the linked page")}
              onClick={() => ctx.onOpenPage(channel.linkedPage!.id, null)}
            >
              <PageIcon name={ctx.pages.find((p) => p.id === channel.linkedPage!.id)?.icon || channel.linkedPage.icon || (channel.linkedPage.kind === "database" ? "table" : "file")} size={15} />
              <span>{ctx.pages.find((p) => p.id === channel.linkedPage!.id)?.title || channel.linkedPage.title || t("Ohne Titel", "Untitled")}</span>
            </button>
          )}
          {channel?.archived && <span className="chip">{t("Archiviert", "Archived")}</span>}
          {conv.pinned.length > 0 && (
            <button type="button" className="icon-button w-auto gap-0.5 px-1.5 py-0 text-xs" aria-expanded={showPins} aria-label={t(`${conv.pinned.length} angeheftet`, `${conv.pinned.length} pinned`)} title={t("Angeheftete Nachrichten", "Pinned messages")} onClick={() => setShowPins(!showPins)}>
              <PushPin size={17} />
              <span>{conv.pinned.length}</span>
            </button>
          )}
          {channel && !channel.archived && !channel.rules.voice && (channel.mayCall || call.mine) && (
            <CallStartButton
              call={call}
              open={channel.kind === "channel" ? announce : undefined}
              controls={announceId}
              onStart={() => {
                if (channel.kind === "direct") startConversationCall(ctx, "direct", channelId, "").catch(reportChatFailure);
                else setAnnounce((a) => !a);
              }}
            />
          )}
          {channel && (
            <Dropdown.Root>
              <Dropdown.Trigger className="icon-button" aria-label={t(`Benachrichtigungen: ${levelLabel[channel.notify]}`, `Notifications: ${levelLabel[channel.notify]}`)} title={levelLabel[channel.notify]}>
                {channel.notify === "muted" ? <BellSlash size={18} /> : channel.notify === "all" ? <BellSimpleRinging size={18} /> : <Bell size={18} />}
              </Dropdown.Trigger>
              <Dropdown.Portal>
                <MenuContent className="dropdown pointer-coarse:[&_.dropdown-item]:min-h-11" data-chat-notify-menu="" align="end" sideOffset={4} collisionPadding={safeCollisionPadding()}>
                  <Dropdown.Label className="menu-label">{t("Benachrichtigen bei", "Notify me about")}</Dropdown.Label>
                  <Dropdown.RadioGroup value={channel.notify} onValueChange={(v) => {
                    if (v === "all" || v === "mentions" || v === "muted") setLevel(v);
                  }}>
                    {(["all", "mentions", "muted"] as const).map((level) => (
                      <Dropdown.RadioItem key={level} value={level} className="dropdown-item">
                        {levelLabel[level]}
                      </Dropdown.RadioItem>
                    ))}
                  </Dropdown.RadioGroup>
                  {channel.notifyOwn && (
                    <>
                      <Dropdown.Separator className="dropdown-separator" />
                      <Dropdown.Item className="dropdown-item" onSelect={() => setLevel(null)}>
                        {t("Standard", "Default")}
                      </Dropdown.Item>
                    </>
                  )}
                </MenuContent>
              </Dropdown.Portal>
            </Dropdown.Root>
          )}
          {channel && (
            <button type="button" className="icon-button" aria-label={t("Einstellungen der Unterhaltung", "Conversation settings")} title={t("Einstellungen der Unterhaltung", "Conversation settings")} onClick={() => setSettings(true)}>
              <GearSix size={18} />
            </button>
          )}
          {announce && channel?.kind === "channel" && <CallAnnounce ctx={ctx} id={announceId} channelId={channelId} people={mentionable} onClose={closeAnnounce} />}
        </header>
        {channel && !channel.rules.voice && <CallBanner ctx={ctx} kind={channel.kind} channelId={channelId} call={call} />}
        {/* A voice room (schema 187): its call always open, one click in. */}
        {channel && channel.rules.voice && !channel.archived && <VoiceRoomBar ctx={ctx} channelId={channelId} mayStart={channel.mayCall} call={call} />}
        {showPins && pinnedMessages.length > 0 && (
          <div className="flex max-h-40 flex-col gap-0.5 overflow-auto border-b border-b-border bg-surface px-4 py-1.5" aria-label={t("Angeheftete Nachrichten", "Pinned messages")}>
            {pinnedMessages.map((m) => (
              <a key={m.id} href={`#${chatHash(channelId, m.id)}`} className="flex items-baseline gap-1.5 truncate text-sm text-secondary-text no-underline">
                <PushPin size={12} aria-hidden="true" /> <strong>{m.author?.name}</strong> <span>{(textOf(m) ?? "").slice(0, 120)}</span>
              </a>
            ))}
          </div>
        )}
        {encrypted && !keyOpen && (
          <div className="flex items-center gap-2 bg-locked-note px-4 py-2 text-sm text-locked-note-fg" role="status">
            <Lock size={14} aria-hidden="true" />
            <span>{t("Die Nachrichten dieses Bereichs sind Ende-zu-Ende verschlüsselt.", "This space's messages are end-to-end encrypted.")}</span>
            <button type="button" className="button compact" onClick={() => setUnlock(true)}>
              {t("Entsperren", "Unlock")}
            </button>
          </div>
        )}
        <div
          className={MESSAGES}
          ref={list}
          role="log"
          aria-live="polite"
          aria-relevant="additions"
          aria-label={t("Nachrichten", "Messages")}
          onScroll={(e) => {
            const box = e.currentTarget;
            atEnd.current = box.scrollHeight - box.scrollTop - box.clientHeight < 48;
            if (atEnd.current) markRead();
          }}
        >
          <div ref={top} className="min-h-px">
            {conv.loaded && !conv.hasOlder && (
              <p className="mx-5 mt-6 mb-3 text-sm text-muted-foreground">
                {channel?.kind === "direct"
                  ? t(`Der Anfang eurer Unterhaltung mit ${title}.`, `The beginning of your conversation with ${title}.`)
                  : t(`Der Anfang von #${title}.`, `The beginning of #${title}.`)}
              </p>
            )}
          </div>
          {!conv.loaded ? <p className={LOADING}>{t("Lädt …", "Loading…")}</p> : renderList(conv.messages, false)}
          {seenBy.length > 0 && (
            <p className="muted mt-0.5 mr-5 mb-0 ml-15.5 text-xs" data-chat-seen="">
              {(channel?.members?.length ?? 0) <= 2 ? t("Gesehen", "Seen") : t(`Gesehen von ${seenBy.join(", ")}`, `Seen by ${seenBy.join(", ")}`)}
            </p>
          )}
        </div>
        {scheduled.length > 0 && (
          <details className="mx-4 mt-0 mb-1.5 text-sm text-secondary-text">
            <summary className="cursor-pointer">{scheduled.length === 1 ? t("1 Nachricht geplant", "1 message scheduled") : t(`${scheduled.length} Nachrichten geplant`, `${scheduled.length} messages scheduled`)}</summary>
            <ul className="mx-0 mt-1 mb-0 list-none p-0">
              {scheduled.map((s) => (
                <li key={s.id} className="flex items-center gap-2 px-0 py-0.5">
                  <time>{displayDateTime(new Date(s.sendAt))}</time>
                  <span className="min-w-0 flex-1 truncate">{s.text ?? t("Verschlüsselte Nachricht", "Encrypted message")}</span>
                  <button
                    type="button"
                    className="button compact"
                    onClick={() => {
                      api("/api/command", { action: "chat.schedule.cancel", id: s.id }).then(loadScheduled).catch(reportChatFailure);
                    }}
                  >
                    {t("Nicht senden", "Don't send")}
                  </button>
                </li>
              ))}
            </ul>
          </details>
        )}
        <TypingLine ids={typers} people={people} />
        {channel && !channel.mayPost ? (
          <p className={cn(READONLY, "muted")}>{channel.archived ? t("Diese Unterhaltung ist archiviert.", "This conversation is archived.") : t("Du kannst hier nur lesen.", "You can only read here.")}</p>
        ) : channel && !channel.mayPostTop ? (
          // The channel's post rule (modules/chat/chat-rules.ts): new messages only
          // from editors or channel admins; with "threads only" one replies.
          <p className={cn(READONLY, "text-secondary-text")} data-chat-rule="">
            {channel.rules.post === "admins"
              ? t("Neue Beiträge schreiben hier nur Kanal-Admins.", "Only channel admins write new posts here.")
              : t("Neue Beiträge schreiben hier nur Bearbeiter und Kanal-Admins.", "Only editors and channel admins write new posts here.")}{" "}
            {channel.mayReply && t("Du kannst in Threads antworten.", "You can reply in threads.")}
          </p>
        ) : (
          <>
          {channel?.rules.slowMode && !channel.mayAdmin && (
            <p className="mx-4 mt-0 mb-1 text-sm text-muted-foreground" data-chat-slow="">
              {channel.rules.slowMode === 60
                ? t("Langsamer Modus: eine Nachricht pro Minute.", "Slow mode: one message per minute.")
                : channel.rules.slowMode < 60
                ? t(`Langsamer Modus: eine Nachricht alle ${channel.rules.slowMode} Sekunden.`, `Slow mode: one message every ${channel.rules.slowMode} seconds.`)
                : t(`Langsamer Modus: eine Nachricht alle ${Math.round(channel.rules.slowMode / 60)} Minuten.`, `Slow mode: one message every ${Math.round(channel.rules.slowMode / 60)} minutes.`)}
            </p>
          )}
          <ChatComposer
            key={channelId}
            draftKey={`chat:${me}:${channelId}`}
            label={placeholder}
            placeholder={placeholder}
            people={mentionable}
            channelMention={channel?.kind === "channel" && channel.mayMentionChannel}
            pages={composerPages}
            workspaceId={ctx.workspaceId}
            attach={!encrypted}
            upload={!encrypted ? (file) => (ctx.upload ? ctx.upload(channelId, file) : uploadToChat(channelId, file, t("Die Datei konnte nicht hochgeladen werden. Versuche es noch einmal.", "The file could not be uploaded. Try again."))) : undefined}
            clips={!encrypted}
            presence={presence}
            disabled={!channel || (encrypted && !keyOpen)}
            onSend={(text, files) => send(text, files)}
            schedule={(text, files, at) => send(text, files, null, false, undefined, at)}
            onTyping={sayTyping}
          />
          </>
        )}
      </section>
      {thread && (
        <aside className="flex min-h-0 w-[min(26.25rem,42%)] flex-col border-l border-l-border bg-background chat-narrow:w-full chat-narrow:[border-left:0]" aria-label={t("Thread", "Thread")}>
          <header className="chat-header relative flex min-h-13 items-center gap-2 border-b border-b-border px-4 py-2.5">
            <h2 className="m-0 flex-1 truncate text-base">{t("Thread", "Thread")}</h2>
            <button type="button" className="icon-button" aria-label={t("Thread schließen", "Close thread")} onClick={() => setThread(null)}>
              <X size={18} />
            </button>
          </header>
          <div className={MESSAGES} role="log" aria-label={t("Antworten", "Replies")}>
            {threadState.parent ? renderList([threadState.parent, ...threadState.replies], true) : <p className={LOADING}>{threadState.error ?? t("Lädt …", "Loading…")}</p>}
          </div>
          <TypingLine ids={threadTypers} people={people} />
          {mayPost && channel?.mayReply !== false && (
            <ThreadComposer
              key={thread}
              ctx={ctx}
              threadId={thread}
              people={mentionable}
              channelMention={channel?.kind === "channel" && channel.mayMentionChannel}
              alsoChannel={channel?.mayAlsoChannel !== false}
              disabled={encrypted && !keyOpen}
              attach={!encrypted}
              presence={presence}
              upload={!encrypted ? (file) => uploadToChat(channelId, file, t("Die Datei konnte nicht hochgeladen werden. Versuche es noch einmal.", "The file could not be uploaded. Try again.")) : undefined}
              onSend={(text, files, also) => send(text, files, thread, also)}
              onTyping={sayThreadTyping}
            />
          )}
        </aside>
      )}
      {settings && channel && (
        <ChannelSettingsDialog
          ctx={ctx}
          channel={channel}
          onClose={() => setSettings(false)}
          onChanged={() => {
            loadChatList(ctx.workspaceId).catch(chatRefreshFailed);
            conv.catchUp().catch(chatRefreshFailed);
          }}
          onLeft={() => {
            setSettings(false);
            loadChatList(ctx.workspaceId).catch(chatRefreshFailed);
            onBack?.();
          }}
        />
      )}
      {makeOf && <MessageToDialog ctx={ctx} message={makeOf.m} kind={makeOf.kind} spaceId={channel?.spaceId ?? null} onClose={() => setMakeOf(null)} />}
      {remind && <RemindDialog message={remind} onClose={() => setRemind(null)} />}
      {unlock && <E2eeUnlockDialog open onClose={() => setUnlock(false)} onDone={() => setUnlock(false)} />}
    </div>
  );
}

function ThreadComposer({
  ctx,
  threadId,
  people,
  channelMention,
  alsoChannel,
  disabled,
  attach,
  presence,
  upload,
  onSend,
  onTyping,
}: {
  ctx: ChatContext;
  threadId: string;
  people: readonly { id: string; name: string }[];
  channelMention: boolean;
  // "Auch in den Kanal senden": not with "threads only" (modules/chat/chat-rules.ts).
  alsoChannel: boolean;
  disabled: boolean;
  attach: boolean;
  presence: Readonly<Record<string, PersonPresence>>;
  upload?: (file: File) => Promise<MediaPick>;
  onSend: (text: string, files: MediaPick[], alsoChannel: boolean) => Promise<boolean>;
  onTyping: (active: boolean) => void;
}) {
  const t = useT();
  const [also, setAlso] = useState(false);
  return (
    <ChatComposer
      draftKey={`thread:${ctx.me.id}:${threadId}`}
      label={t("Antworten", "Reply")}
      placeholder={t("Antworten …", "Reply …")}
      people={people}
      channelMention={channelMention}
      pages={ctx.pages}
      workspaceId={ctx.workspaceId}
      attach={attach}
      upload={upload}
      presence={presence}
      disabled={disabled}
      autoFocus
      onTyping={onTyping}
      onSend={async (text, files) => {
        const ok = await onSend(text, files, also && alsoChannel);
        if (ok) setAlso(false);
        return ok;
      }}
      extra={
        alsoChannel && <label className="order-2 flex flex-[1_0_100%] flex-row items-center gap-1.5 px-1.5 py-0 text-sm whitespace-nowrap text-secondary-text">
          <input type="checkbox" className="m-0 w-4 flex-none" checked={also} onChange={(e) => setAlso(e.target.checked)} />
          {t("Auch in den Kanal senden", "Also send to channel")}
        </label>
      }
    />
  );
}
