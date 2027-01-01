"use client";
// An open conversation (#951): its header (name, topic, notification
// level, settings), the messages – older ones load while scrolling up, the
// "Neu" line above the first unread one, read marks while the newest is in
// view –, the composer and a thread beside it (over it on phones). A
// message's link (#chat/<conversation>/<message>) scrolls to it, or opens
// its thread when it is a reply. In end-to-end encrypted spaces the
// messages are encrypted and decrypted here with the space key.
import { clockOptions } from "@/lib/clock";
import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { loadView } from "../load-view";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { copyOrShow } from "../copy-refused";
import { MenuContent } from "../menu-sheet";
import dynamic from "next/dynamic";
import { ArrowDown, ArrowLeft, Bell, BellSlash, BellSimpleRinging, GearSix, Hash, Lock, PushPin, UsersThree, X } from "@phosphor-icons/react";
import { useT } from "../i18n";
import { LoadFailed, LoadState } from "../load-state";
import { ListSkeleton } from "../skeleton";
import { PageIcon, api, reportError, showNotice } from "../ui";
import { focusSoon, useLiveWhen } from "../focus-after";
import { useBackLayer } from "../use-back-layer";
import { showToast, showUndo } from "../toast";
import { confirmDanger } from "../confirm-dialog";
import { useE2ee, decryptChats, decryptedChat, encryptChat, openSpace } from "../e2ee-store";
import { ChatMessageItem, useSteadyActions, type MessageActions } from "./chat-message";
import { ChatComposer } from "./chat-composer";
import { useMessageKeys } from "./message-keys";
import { useConversation, useThread } from "./use-conversation";
import { useChatWords } from "./chat-names";
import { useLoad } from "../use-load";
import { conversationOf, loadChatList, patchConversation, useChatList } from "./chat-store";
import { ThreadMessages } from "./thread-messages";
import { TypingLine, useTypingSender } from "./typing";
import type { ChatContext } from "./chat-view";
import { PENDING_SEQ, chatHash, conversationTitle, countSince, dayKey, lastStoredSeq, mentionsOf, readMark, runsOn, scrollToMessage, unreadLine, unreadLineOlder, type ChatMessage, type UnreadLine } from "@/lib/chat-client";
import { chatDraftKey, forgetConversationDrafts } from "@/lib/chat-drafts";
import { dropUnsent, inOrder, keepUnsent, onUnsentChange, unsentOf } from "@/lib/chat-outbox";
import { LOCALE_TAG } from "@/lib/locale-tag";
import type { NotifyLevel } from "@/lib/chat";
import type { MediaPick } from "../media-picker";
import { CallAnnounce, CallBanner, CallStartButton, startConversationCall, useConversationCall, VoiceRoomBar } from "./chat-call";
import { PersonDot, PersonPresenceLine } from "./presence";
import { uploadToChat, type ChatUpload } from "./chat-upload";
import { safeCollisionPadding } from "../safe-area";
import { usingKeyboard } from "../input-modality";

const ChannelSettingsDialog = dynamic(() => loadView(() => import("./channel-settings").then((m) => ({ default: m.ChannelSettingsDialog }))), { ssr: false });
const MessageToDialog = dynamic(() => loadView(() => import("./chat-dialogs").then((m) => ({ default: m.MessageToDialog }))), { ssr: false });
const RemindDialog = dynamic(() => loadView(() => import("./chat-dialogs").then((m) => ({ default: m.RemindDialog }))), { ssr: false });
const E2eeUnlockDialog = dynamic(() => loadView(() => import("../e2ee").then((m) => ({ default: m.E2eeUnlockDialog }))), { ssr: false });
const nearEnd = (box: HTMLElement) => box.scrollHeight - box.scrollTop - box.clientHeight < 48;
// How far below the list's top edge a message ends.
const endOf = (box: HTMLElement, el: Element) => el.getBoundingClientRect().bottom - box.getBoundingClientRect().top;
// What one reads: the first message in view, and where it ends.
function reading(box: HTMLElement) {
  const el = [...box.querySelectorAll("[data-chat-message]")].find((message) => endOf(box, message) > 0);
  return el ? { id: el.getAttribute("data-chat-message"), end: endOf(box, el) } : null;
}

// One's own message to be sent later (GET /api/chat/scheduled).
type Scheduled = { id: string; text: string | null; cipher: string | null; threadId: string | null; alsoChannel: boolean; mentions?: string[]; mentionsChannel?: boolean; attachments: string[]; sendAt: number };

// The list under the pin: the messages themselves, also from further back
// than what the conversation has loaded (`shown`: those follow an edit).
function PinnedMessages({ channelId, pinned, shown, spaceId }: { channelId: string; pinned: string[]; shown: ChatMessage[]; spaceId: string | null }) {
  const t = useT();
  const { data, error, reload } = useLoad(async () => (await api<{ messages: ChatMessage[] }>(`/api/chat/pins?channel=${channelId}`)).messages, { key: channelId });
  const messages = useMemo(() => data?.map((m) => shown.find((now) => now.id === m.id) ?? m), [data, shown]);
  const ids = pinned.join();
  const seen = useRef(ids);
  useEffect(() => {
    if (seen.current === ids) return;
    seen.current = ids;
    void reload();
  }, [ids, reload]);
  useE2ee();
  useEffect(() => {
    if (spaceId && messages) void decryptChats(spaceId, channelId, messages);
  }, [spaceId, channelId, messages]);
  return (
    <div className="chat-pins" role="group" aria-label={t("Angeheftete Nachrichten", "Pinned messages")}>
      {messages ? (
        messages
          .filter((m) => pinned.includes(m.id))
          .map((m) => (
            <a key={m.id} href={`#${chatHash(channelId, m.id)}`} className="chat-pin">
              <PushPin size={12} aria-hidden="true" /> <strong>{m.author?.name}</strong> <span>{((m.cipher ? decryptedChat(m.id, m.cipher) : m.text) ?? "").slice(0, 120)}</span>
            </a>
          ))
      ) : (
        <LoadState error={error} onRetry={() => void reload()} size="sm">
          <p className="muted">{t("Wird geladen …", "Loading …")}</p>
        </LoadState>
      )}
    </div>
  );
}

export function ChatConversation({ ctx, channelId, messageId, pane, onBack }: { ctx: ChatContext; channelId: string; messageId: string | null; pane: boolean; onBack: (() => void) | null }) {
  const t = useT();
  const me = ctx.me.id;
  // A message's link: its number (to load the messages around it) and its thread.
  const [target, setTarget] = useState<{ seq: number | null; thread: string | null; id: string | null }>({ seq: null, thread: null, id: null });
  const [targetReady, setTargetReady] = useState(!messageId);
  useEffect(() => {
    if (!messageId) {
      setTarget({ seq: null, thread: null, id: null });
      setTargetReady(true);
      return;
    }
    setTargetReady(false);
    let alive = true;
    void api<{ parent: ChatMessage; replies: ChatMessage[] }>(`/api/chat/thread?message=${messageId}`)
      .then((data) => {
        if (!alive) return;
        const reply = data.parent.id !== messageId;
        setTarget({ seq: data.parent.seq, thread: reply || data.replies.length ? data.parent.id : null, id: messageId });
        if (reply) setThread(data.parent.id);
      })
      .catch(() => alive && setTarget({ seq: null, thread: null, id: null }))
      .finally(() => alive && setTargetReady(true));
    return () => {
      alive = false;
    };
  }, [messageId]);
  const conv = useConversation(channelId, targetReady ? target.seq : -1, me);
  const channel = conv.channel ?? conversationOf(ctx.workspaceId, channelId) ?? null;
  // A link into another workspace: the app follows, else nothing new would
  // arrive (its live signal is per workspace). Once per opened conversation,
  // so that switching the workspace by hand is not undone.
  const home = conv.channel?.workspaceId;
  const follow = useRef(ctx);
  follow.current = ctx;
  useEffect(() => {
    if (!pane && home && home !== follow.current.workspaceId) follow.current.onOtherWorkspace?.(home);
  }, [home, pane]);
  const words = useChatWords(useMemo(() => (channel ? [channel] : []), [channel]));
  const [thread, setThread] = useState<string | null>(null);
  useEffect(() => setThread(null), [channelId]);
  const root = useRef<HTMLDivElement>(null);
  // In the thread first, where a message can stand a second time.
  const messageEl = (id: string) => [...(root.current?.querySelectorAll<HTMLElement>(`[data-chat-message="${CSS.escape(id)}"]`) ?? [])].at(-1);
  const closeThread = () => {
    setThread(null);
    if (thread) focusSoon(() => (root.current?.querySelector(".chat-thread") ? null : messageEl(thread)));
  };
  useBackLayer(!!thread, closeThread);
  const [settings, setSettings] = useState(false);
  const [makeOf, setMakeOf] = useState<{ m: ChatMessage; kind: "task" | "page" } | null>(null);
  const [remind, setRemind] = useState<ChatMessage | null>(null);
  const [unlock, setUnlock] = useState(false);
  const [showPins, setShowPins] = useState(false);

  // Encryption: the space's key, and the messages decrypted with it.
  const e2ee = useE2ee();
  const encrypted = !!channel?.encrypted;
  // What is typed stays on this device, but never in an encrypted
  // conversation: only once the server said just now that it is none.
  const keepsDrafts = conv.fresh && conv.channel?.encrypted === false;
  useEffect(() => {
    if (encrypted) forgetConversationDrafts(me, channelId);
  }, [encrypted, me, channelId]);
  const spaceId = channel?.spaceId ?? null;
  const [keyOpen, setKeyOpen] = useState(false);
  useEffect(() => {
    if (!encrypted || !spaceId || !e2ee.unlocked) return setKeyOpen(false);
    void openSpace(spaceId)
      .then((open) => setKeyOpen(!!open))
      .catch(() => setKeyOpen(false));
  }, [encrypted, spaceId, e2ee.unlocked]);
  useEffect(() => {
    if (keyOpen && spaceId) void decryptChats(spaceId, channelId, conv.messages);
  }, [keyOpen, spaceId, channelId, conv.messages, e2ee.revision]);
  const textOf = useCallback((m: ChatMessage): string | null => (m.cipher ? (decryptedChat(m.id, m.cipher) ?? null) : m.text), []);

  // People and pages the texts may name.
  const people = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of ctx.members) map.set(p.id, p.name);
    for (const p of channel?.members ?? []) map.set(p.id, p.name);
    return map;
  }, [ctx.members, channel?.members]);
  const pageMap = useMemo(() => new Map(ctx.pages.map((p) => [p.id, { title: p.title }])), [ctx.pages]);
  const mentionable = useMemo(
    () => (channel?.kind === "direct" || channel?.private ? (channel.members ?? []) : ctx.members.filter((p) => !p.guest)).filter((p) => p.id !== me),
    [channel, ctx.members, me],
  );
  const partner = channel?.kind === "direct" ? (channel.members ?? []).filter((p) => p.id !== me) : [];
  // The conversation's call (#952, components/chat/chat-call.tsx).
  const call = useConversationCall(channel ? channel.kind : null, channelId);
  const [announce, setAnnounce] = useState(false);
  const announceId = useId();
  const closeAnnounce = useCallback(() => setAnnounce(false), []);
  useEffect(() => setAnnounce(false), [channelId]);

  // The "Neu" line: fixed when the conversation opens (at a linked message
  // further back, once the newest ones are there to count from). With more
  // unread than are loaded it moves up as the older ones come.
  const [newLine, setNewLine] = useState<UnreadLine | undefined>(undefined);
  const newSince = newLine?.at;
  useEffect(() => setNewLine(undefined), [channelId]);
  useEffect(() => {
    if (newLine) setNewLine(unreadLineOlder(newLine, conv.messages, me));
    else if (conv.fresh && !conv.hasNewer && conv.channel) setNewLine(unreadLine(conv.messages, conv.channel.unread, me));
  }, [newLine, conv.fresh, conv.hasNewer, conv.channel, conv.messages, me]);

  // Scrolling: to the target or the "Neu" line first, else to the end; the
  // end stays in view while one is there; older pages keep the place. The
  // end is the newest message, not the last one loaded so far.
  const list = useRef<HTMLDivElement>(null);
  const keys = useMessageKeys();
  const listKeys = keys.ref;
  const listRef = useCallback(
    (el: HTMLDivElement | null) => {
      list.current = el;
      const end = listKeys(el);
      return () => {
        list.current = null;
        end?.();
      };
    },
    [listKeys],
  );
  const top = useRef<HTMLDivElement>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  // The newest message when the end was left (null: one is there), so the
  // button back can say how many came since.
  const [left, setLeft] = useState<number | null>(null);
  const setAtEnd = (now: boolean) => {
    atEnd.current = now;
    // Further back, the newer ones still to load are not new.
    setLeft((seq) => (now ? null : (seq ?? (conv.hasNewer && conv.channel ? conv.channel.lastSeq : lastStoredSeq(conv.messages)) ?? 0)));
  };
  const lastTop = useRef(0);
  const anchor = useRef<{ answers: number; at: ReturnType<typeof reading> } | null>(null);
  // Newer messages were still to load; something was written meanwhile.
  const behind = useRef(false);
  const toEnd = useRef(false);
  const placed = useRef<string | null>(null);
  // Scrolled up before the server answered (use-conversation.ts): what one
  // reads there stays in view.
  const early = useRef<ReturnType<typeof reading>>(null);
  const [flash, setFlash] = useState<string | null>(null);
  useLayoutEffect(() => {
    const box = list.current;
    if (!box) return;
    if (!conv.loaded) {
      // Another part follows (a link, or the conversation without one): placed anew.
      setAtEnd(true);
      behind.current = toEnd.current = false;
      placed.current = anchor.current = early.current = null;
      return;
    }
    if (behind.current && !conv.hasNewer) {
      setAtEnd(toEnd.current || nearEnd(box));
      toEnd.current = false;
    }
    behind.current = conv.hasNewer;
    if (anchor.current) {
      // Newer messages came before the older ones: the place is still to keep.
      if (conv.olderAnswers === anchor.current.answers) return;
      // By the message, not by the list's height: newer ones can come along,
      // and a browser may have kept the place already.
      const { at } = anchor.current;
      const el = at && box.querySelector(`[data-chat-message="${at.id}"]`);
      if (el) box.scrollTop += endOf(box, el) - at.end;
      anchor.current = null;
      return;
    }
    const key = `${channelId}:${target.id ?? ""}`;
    if (early.current && conv.fresh) {
      const at = early.current;
      early.current = null;
      const el = box.querySelector(`[data-chat-message="${at.id}"]`);
      if (el) {
        box.scrollTop += endOf(box, el) - at.end;
        placed.current = key;
        return;
      }
    }
    if (placed.current !== key && (newSince !== undefined || conv.hasNewer)) {
      placed.current = key;
      // A linked reply further back: its thread's message.
      const goal = target.id && (!target.thread || target.thread === target.id) ? target.id : conv.hasNewer ? target.thread : newSince;
      const el = goal ? box.querySelector<HTMLElement>(`[data-chat-message="${goal}"]`) : null;
      if (el) {
        const line = goal === newSince ? box.querySelector(".chat-new-line") : null;
        box.scrollTop += scrollToMessage(box.getBoundingClientRect(), el.getBoundingClientRect(), line?.getBoundingClientRect() ?? null, goal === target.id || goal !== newSince);
        if (goal === target.id) {
          setFlash(goal);
          el.focus({ preventScroll: true });
        }
      } else box.scrollTop = box.scrollHeight;
      // Known at once, not only with the scroll event: the observer below
      // would take a message in the middle for the end.
      setAtEnd(!conv.hasNewer && nearEnd(box));
      lastTop.current = box.scrollTop;
      return;
    }
    if (atEnd.current) box.scrollTop = box.scrollHeight;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setAtEnd is new on every render and reads only what is listed here
  }, [conv.messages, conv.loaded, conv.fresh, conv.hasNewer, conv.olderAnswers, channelId, target, newSince]);
  // Pictures and link previews get their height only once they are there,
  // the box a smaller one with the keyboard: the end stays in view then too.
  const count = conv.messages.length;
  useEffect(() => {
    const box = list.current;
    if (!box || !conv.loaded || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (!atEnd.current || anchor.current) return;
      box.scrollTop = box.scrollHeight;
      // A higher box (the phone's bottom bar goes as the keyboard comes) moves
      // the list up by itself: the event of that is nobody scrolling up.
      lastTop.current = box.scrollTop;
    });
    observer.observe(box);
    for (const child of box.children) observer.observe(child);
    return () => observer.disconnect();
  }, [conv.loaded, channelId, count]);
  // Older pages while the top is near.
  const [olderComing, setOlderComing] = useState(false);
  useEffect(() => setOlderComing(false), [conv.olderAnswers, conv.loaded]);
  const live = useLiveWhen(conv.loaded && !olderComing);
  const answers = useRef(0);
  answers.current = conv.olderAnswers;
  useEffect(() => {
    const el = top.current,
      box = list.current;
    if (!el || !box || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting || !conv.loadOlder()) return;
        anchor.current = { answers: answers.current, at: reading(box) };
        setOlderComing(true);
      },
      { root: box, rootMargin: "300px 0px 0px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [conv.hasOlder, conv.loadOlder, conv.loaded, conv.fresh]);
  // Newer ones while the end of a part further back is near; looked at again
  // with every page, the end can still be in view then.
  useEffect(() => {
    const el = bottom.current,
      box = list.current;
    if (!el || !box || !conv.hasNewer || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([entry]) => entry.isIntersecting && void conv.loadNewer(), { root: box, rootMargin: "0px 0px 300px 0px" });
    io.observe(el);
    return () => io.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- conv is a new object on every render; only these parts matter here
  }, [conv.hasNewer, conv.loadNewer, conv.messages]);

  const arrived = left === null ? 0 : countSince(conv.messages, left, me);
  // From a part further back to the newest messages (the layout effect above
  // scrolls once they are there); false: they could not be loaded.
  const fromFurtherBack = async () => {
    toEnd.current = true;
    const there = await conv.toLatest();
    if (!there) toEnd.current = false;
    return there;
  };
  // The button goes: on to the message it led to (a finger would only bring
  // up that message's tools).
  const focusLatest = () => {
    if (usingKeyboard()) [...(list.current?.querySelectorAll<HTMLElement>("[data-chat-message]") ?? [])].at(-1)?.focus({ preventScroll: true });
  };
  const toLatest = async () => {
    const box = list.current;
    if (!box) return;
    if (conv.hasNewer) {
      if (await fromFurtherBack()) requestAnimationFrame(focusLatest);
      return;
    }
    setAtEnd(true);
    box.scrollTop = box.scrollHeight;
    focusLatest();
  };

  // Read marks: the newest message while the end is in view and the tab shown.
  const readSent = useRef(0);
  useEffect(() => {
    readSent.current = 0;
  }, [channelId]);
  const markRead = useCallback(() => {
    if (!conv.fresh || !atEnd.current || conv.hasNewer || document.visibilityState !== "visible") return;
    const seq = readMark(conv.messages, readSent.current);
    if (seq === null || (conv.channel && conv.channel.unread === 0 && readSent.current > 0)) return;
    readSent.current = seq;
    patchConversation(ctx.workspaceId, channelId, { unread: 0, mentions: 0, readSeq: seq });
    void api("/api/command", { action: "chat.read", channelId, seq }).catch(() => {
      // Not stored: the server's count holds again, and it is said once more.
      readSent.current = 0;
      patchConversation(ctx.workspaceId, channelId, { readSeq: 0 });
    });
  }, [conv.fresh, conv.messages, conv.hasNewer, conv.channel, ctx.workspaceId, channelId]);
  useEffect(() => {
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
    if (!spaceId || !keyOpen) throw new Error(t("Entsperre den Bereich, um zu schreiben.", "Unlock the space to write."));
    const mentions = mentionsOf(text);
    return { cipher: await encryptChat(spaceId, channelId, messageId, text), mentions: mentions.people, mentionsChannel: mentions.channel };
  };
  const send = async (text: string, files: MediaPick[], threadId: string | null = null, alsoChannel = false, existing?: ChatMessage, sendAt?: number) => {
    const id = existing?.id ?? crypto.randomUUID();
    if (sendAt) {
      try {
        await api("/api/command", { action: "chat.schedule", channelId, messageId: id, ...(await contentOf(id, text)), ...(threadId ? { threadId, alsoChannel } : {}), attachments: files.map((f) => f.id), sendAt });
        loadScheduled();
        showToast({ text: t(`Wird am ${new Date(sendAt).toLocaleString(LOCALE_TAG, clockOptions({ dateStyle: "medium", timeStyle: "short" }))} gesendet.`, `Will be sent on ${new Date(sendAt).toLocaleString(LOCALE_TAG, clockOptions({ dateStyle: "medium", timeStyle: "short" }))}.`) });
        return true;
      } catch (e) {
        reportError(e);
        return false;
      }
    }
    const pending: ChatMessage = existing
      ? { ...existing, failed: false, pending: true }
      : {
          id,
          channelId,
          seq: Math.max(PENDING_SEQ, ...unsentOf(me, channelId, keepsDrafts).map((m) => m.seq)) + 1,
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
          attachments: files.map((f) => ({ id: f.id, name: f.name, mime: f.mime, size: f.size, url: f.url, width: f.width, height: f.height })),
          links: [],
          mayEdit: false,
          mayDelete: false,
          pending: true,
        };
    // Shown from there, also after leaving the conversation (lib/chat-outbox.ts).
    keepUnsent(me, pending, keepsDrafts);
    if (!threadId || alsoChannel) {
      setAtEnd(true);
      // From further back: on to the newest messages, where it stands.
      if (conv.hasNewer) void fromFurtherBack();
    }
    setNewLine({ at: null, left: 0 });
    try {
      const body = await contentOf(id, existing ? (existing.text ?? "") : text);
      const { message } = await inOrder(channelId, () =>
        api<{ message: ChatMessage }>("/api/command", {
          action: "chat.send",
          channelId,
          messageId: id,
          ...body,
          ...(threadId ? { threadId, alsoChannel } : {}),
          ...(pending.attachments.length ? { attachments: pending.attachments.map((f) => f.id) } : {}),
        }),
      );
      dropUnsent(me, channelId, [id]);
      if (!threadId || alsoChannel) conv.put([message]);
      if (threadId) threadState.put([message]);
      return true;
    } catch (e) {
      keepUnsent(me, { ...pending, pending: false, failed: true }, keepsDrafts);
      reportError(e);
      return true;
    }
  };
  const actions: MessageActions = {
    react: (m, emoji, on) => {
      void api<{ reactions: ChatMessage["reactions"] }>("/api/command", { action: "chat.react", messageId: m.id, emoji, on })
        .then(({ reactions }) => {
          conv.put(conv.messages.filter((x) => x.id === m.id).map((x) => ({ ...x, reactions })));
          if (thread) void threadState.reload();
        })
        .catch(reportError);
    },
    thread: (m) => setThread(m.id),
    edit: async (m, text) => {
      try {
        const { message } = await api<{ message: ChatMessage }>("/api/command", { action: "chat.edit", messageId: m.id, ...(await contentOf(m.id, text)) });
        conv.put(conv.messages.some((x) => x.id === m.id) ? [message] : []);
        if (thread) threadState.put([message]);
        return true;
      } catch (e) {
        reportError(e);
        return false;
      }
    },
    remove: (m) => {
      void confirmDanger(t("Diese Nachricht löschen?", "Delete this message?"), t("Löschen", "Delete")).then(async (ok) => {
        if (!ok) return;
        const el = messageEl(m.id);
        const from = el?.contains(document.activeElement) ? document.activeElement : document.body;
        try {
          await api("/api/command", { action: "chat.delete", messageId: m.id });
          await conv.catchUp();
          // Its tools go away, the message itself stays.
          focusSoon(() => (el?.querySelector(".chat-message-tools") ? null : el), from);
          if (thread) void threadState.reload();
        } catch (e) {
          reportError(e);
        }
      });
    },
    toTask: (m) => {
      void api<{ pageId: string; rowId: string }>("/api/command", { action: "chat.toTask", messageId: m.id })
        .then((made) =>
          showToast({ text: t("Aufgabe erstellt.", "Task created."), action: { label: t("Öffnen", "Open"), run: () => ctx.onOpenPage(made.pageId, made.rowId) } }),
        )
        .catch(() => setMakeOf({ m, kind: "task" }));
    },
    toPage: (m) => {
      if (!channel?.spaceId) return setMakeOf({ m, kind: "page" });
      void api<{ pageId: string }>("/api/command", { action: "chat.toPage", messageId: m.id })
        .then((made) => showToast({ text: t("Seite erstellt.", "Page created."), action: { label: t("Öffnen", "Open"), run: () => ctx.onOpenPage(made.pageId, null) } }))
        .catch(() => setMakeOf({ m, kind: "page" }));
    },
    remind: (m) => setRemind(m),
    pin: channel?.mayPost
      ? (m, on) => {
          void api<{ pinned: string[] }>("/api/command", { action: "chat.pin", messageId: m.id, on })
            .then((r) => conv.setPinned(r.pinned))
            .catch(reportError);
        }
      : undefined,
    copyLink: (m) => {
      const link = `${location.origin}${location.pathname}#${chatHash(channelId, m.id)}`;
      void copyOrShow(link).then((copied) => copied && showNotice(t("Link kopiert.", "Link copied.")));
    },
    retry: (m) => void send(m.text ?? "", [], m.threadId, m.alsoChannel, m),
    discard: (m) => {
      dropUnsent(me, channelId, [m.id]);
      conv.drop(m.id);
      threadState.drop(m.id);
    },
    openPage: (pageId, rowId) => ctx.onOpenPage(pageId, rowId),
  };
  const steadyActions = useSteadyActions(actions);
  const threadActions = useMemo(() => ({ ...steadyActions, thread: undefined }), [steadyActions]);
  const threadState = useThread(channelId, thread);
  const threadLive = useLiveWhen(!!threadState.parent);
  // One's own messages not confirmed yet: shown here again after leaving the
  // conversation or reloading, until they went out or were discarded.
  const { put: putMessages, messages: shownMessages, loaded } = conv;
  const { put: putReplies, replies: shownReplies, parent: threadParent } = threadState;
  useEffect(() => {
    if (!loaded || !conv.channel) return;
    const show = () => {
      const waiting = unsentOf(me, channelId, keepsDrafts);
      if (!waiting.length) return;
      const arrived = new Set([...shownMessages, ...shownReplies].filter((m) => m.seq < PENDING_SEQ).map((m) => m.id));
      const done = waiting.filter((m) => arrived.has(m.id));
      if (done.length) dropUnsent(me, channelId, done.map((m) => m.id));
      const differs = (list: readonly ChatMessage[], m: ChatMessage) => {
        const now = list.find((x) => x.id === m.id);
        return !now || !!now.failed !== !!m.failed || !!now.pending !== !!m.pending;
      };
      const open = waiting.filter((m) => !arrived.has(m.id));
      const main = open.filter((m) => (!m.threadId || m.alsoChannel) && differs(shownMessages, m));
      if (main.length) putMessages(main);
      const replies = threadParent ? open.filter((m) => m.threadId === thread && differs(shownReplies, m)) : [];
      if (replies.length) putReplies(replies);
    };
    show();
    return onUnsentChange(show);
  }, [me, channelId, keepsDrafts, loaded, conv.channel, shownMessages, shownReplies, thread, threadParent, putMessages, putReplies]);
  // One's own messages waiting to be sent later.
  const [scheduled, setScheduled] = useState<Scheduled[]>([]);
  const loadScheduled = useCallback(() => {
    void api<{ scheduled: Scheduled[] }>(`/api/chat/scheduled?channel=${channelId}`)
      .then((r) => setScheduled(r.scheduled))
      .catch(() => {});
  }, [channelId]);
  useEffect(loadScheduled, [loadScheduled, conv.channel?.lastSeq]);
  const dontSend = async (s: Scheduled) => {
    try {
      await api("/api/command", { action: "chat.schedule.cancel", id: s.id });
      showUndo(t("Nachricht wird nicht gesendet.", "Message will not be sent."), () =>
        api("/api/command", {
          action: "chat.schedule",
          channelId,
          messageId: s.id,
          ...(s.cipher ? { cipher: s.cipher, mentions: s.mentions, mentionsChannel: s.mentionsChannel } : { text: s.text ?? "" }),
          ...(s.threadId ? { threadId: s.threadId, alsoChannel: s.alsoChannel } : {}),
          attachments: s.attachments,
          // Due while the offer stood: a moment from now, the server takes nothing sooner.
          sendAt: Math.max(s.sendAt, Date.now() + 45_000),
        }).then(loadScheduled, reportError),
      );
    } catch (e) {
      reportError(e);
    }
    loadScheduled();
  };

  const setLevel = (level: NotifyLevel | null) => {
    void api<{ notify: NotifyLevel; own: boolean }>("/api/command", { action: "chat.notify", channelId, level })
      .then((r) => {
        conv.setChannel({ notify: r.notify, notifyOwn: r.own });
        patchConversation(ctx.workspaceId, channelId, { notify: r.notify, notifyOwn: r.own });
      })
      .catch(reportError);
  };

  // Muted for a while (the channel's settings): shown at the bell, over when
  // its time is – nothing comes from the server then.
  const { setChannel } = conv;
  const mutedUntil = channel?.mutedUntil ?? null;
  const unmuted = useCallback(() => {
    setChannel({ mutedUntil: null });
    patchConversation(ctx.workspaceId, channelId, { mutedUntil: null });
  }, [setChannel, ctx.workspaceId, channelId]);
  useEffect(() => {
    if (mutedUntil === null) return;
    const timer = window.setTimeout(unmuted, Math.max(0, mutedUntil - Date.now()));
    return () => window.clearTimeout(timer);
  }, [mutedUntil, unmuted]);
  const unmute = () => void api("/api/command", { action: "chat.notify", channelId, mutedUntil: null }).then(unmuted, reportError);

  const title = channel ? conversationTitle(channel, me, words) : "";
  const placeholder = channel
    ? channel.kind === "direct"
      ? t(`Nachricht an ${title}`, `Message ${title}`)
      : t(`Nachricht an #${title}`, `Message #${title}`)
    : "";
  const composerPages = ctx.pages;
  // "… schreibt" (components/chat/typing.tsx): one's own only while one may
  // post and shows it ("Anzeigen, wenn ich schreibe"); the others' here and
  // in the open thread.
  const showTyping = useChatList(ctx.workspaceId).list?.showTyping !== false;
  const typingOn = mayPost && showTyping && (!encrypted || keyOpen);
  const sayTyping = useTypingSender(channelId, null, typingOn);
  const sayThreadTyping = useTypingSender(channelId, thread, typingOn && !!thread);
  const levelLabel: Record<NotifyLevel, string> = {
    all: t("Alle Nachrichten", "All messages"),
    mentions: t("Nur Erwähnungen", "Mentions only"),
    muted: t("Stumm", "Muted"),
  };

  const paused = mutedUntil !== null && channel?.notify !== "muted";
  const pausedText = paused ? new Date(mutedUntil).toLocaleString(LOCALE_TAG, clockOptions({ weekday: "short", hour: "2-digit", minute: "2-digit" })) : "";
  const bellText = paused ? t(`Stumm bis ${pausedText}`, `Muted until ${pausedText}`) : channel ? levelLabel[channel.notify] : "";

  const renderList = (messages: ChatMessage[], inThread: boolean) => {
    let lastDay = "";
    return messages.map((m, i) => {
      const day = dayKey(m.createdAt);
      const dayBreak = day !== lastDay;
      lastDay = day;
      return (
        <Fragment key={m.id}>
          {dayBreak && (
            <div className="chat-day" role="separator">
              <span>{new Date(m.createdAt).toLocaleDateString(LOCALE_TAG, { weekday: "long", day: "numeric", month: "long" })}</span>
            </div>
          )}
          {!inThread && newSince === m.id && (
            <div className="chat-new-line" role="separator" aria-label={t("Neue Nachrichten", "New messages")}>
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
            highlight={flash === m.id || (inThread && target.id === m.id)}
            mayPost={mayPost}
            encrypted={encrypted}
            pinned={conv.pinned.includes(m.id)}
            actions={inThread ? threadActions : steadyActions}
          />
        </Fragment>
      );
    });
  };

  if (conv.error)
    return (
      <div className="chat-conversation chat-missing">
        <LoadFailed error={conv.error} onRetry={conv.retry}>
          {onBack && (
            <button type="button" className="button" onClick={onBack}>
              {t("Zu allen Unterhaltungen", "To all conversations")}
            </button>
          )}
        </LoadFailed>
      </div>
    );
  // Read receipts of a direct conversation: who read one's own last message.
  const lastStored = [...conv.messages].reverse().find((m) => !m.pending && !m.deleted);
  const seenBy =
    channel?.kind === "direct" && lastStored?.author?.id === me && channel.receipts
      ? channel.receipts.filter((r) => r.seq >= lastStored.seq).map((r) => people.get(r.userId) ?? "")
      : [];
  return (
    <div ref={root} className={`chat-conversation${thread ? " with-thread" : ""}${pane ? " in-pane" : ""}`} data-chat-channel={channelId}>
      <section className="chat-main" aria-label={title}>
        <header className="chat-header">
          {onBack && (
            <button type="button" className="icon-button chat-back" aria-label={t("Zu allen Unterhaltungen", "To all conversations")} onClick={onBack}>
              <ArrowLeft size={18} />
            </button>
          )}
          <span className="chat-header-icon" aria-hidden="true">
            {channel?.kind === "direct" ? <UsersThree size={18} /> : channel?.icon ? <span className="chat-header-emoji">{channel.icon}</span> : channel?.private ? <Lock size={18} /> : <Hash size={18} />}
          </span>
          <div className="chat-header-title">
            <h1>
              {partner.length === 1 && <PersonDot workspaceId={ctx.workspaceId} userId={partner[0].id} />}
              {title || "…"}
            </h1>
            {channel?.topic && <p className="chat-topic">{channel.topic}</p>}
            {partner.length === 1 && <PersonPresenceLine workspaceId={ctx.workspaceId} userId={partner[0].id} className="chat-topic" />}
          </div>
          {channel?.linkedPage && (
            // The linked page (schema 185): only sent to who may read it.
            <button
              type="button"
              className="chat-bookmark"
              title={t("Verknüpfte Seite öffnen", "Open the linked page")}
              onClick={() => ctx.onOpenPage(channel.linkedPage!.id, null)}
            >
              <PageIcon name={ctx.pages.find((p) => p.id === channel.linkedPage!.id)?.icon || channel.linkedPage.icon || (channel.linkedPage.kind === "database" ? "table" : "file")} size={15} />
              <span>{ctx.pages.find((p) => p.id === channel.linkedPage!.id)?.title || channel.linkedPage.title || t("Ohne Titel", "Untitled")}</span>
            </button>
          )}
          {channel?.archived && <span className="chip">{t("Archiviert", "Archived")}</span>}
          {conv.pinned.length > 0 && (
            <button type="button" className="icon-button chat-pins-button" aria-expanded={showPins} aria-label={t(`${conv.pinned.length} angeheftet`, `${conv.pinned.length} pinned`)} title={t("Angeheftete Nachrichten", "Pinned messages")} onClick={() => setShowPins(!showPins)}>
              <PushPin size={17} />
              <span>{conv.pinned.length}</span>
            </button>
          )}
          {channel && !channel.archived && !channel.rules.voice && (channel.mayCall || call.mine) && (
            <CallStartButton
              call={call}
              open={channel.kind === "channel" ? announce : undefined}
              controls={announceId}
              onStart={() => (channel.kind === "direct" ? void startConversationCall(ctx, "direct", channelId, "") : setAnnounce((a) => !a))}
            />
          )}
          {channel && (
            <Dropdown.Root>
              <Dropdown.Trigger className="icon-button" aria-label={t(`Benachrichtigungen: ${bellText}`, `Notifications: ${bellText}`)} title={bellText}>
                {paused || channel.notify === "muted" ? <BellSlash size={18} /> : channel.notify === "all" ? <BellSimpleRinging size={18} /> : <Bell size={18} />}
              </Dropdown.Trigger>
              <Dropdown.Portal>
                <MenuContent className="dropdown chat-menu" data-chat-notify-menu="" align="end" sideOffset={4} collisionPadding={safeCollisionPadding()}>
                  <Dropdown.Label className="menu-label">{t("Benachrichtigen bei", "Notify me about")}</Dropdown.Label>
                  <Dropdown.RadioGroup value={channel.notify} onValueChange={(v) => setLevel(v as NotifyLevel)}>
                    {(["all", "mentions", "muted"] as const).map((level) => (
                      <Dropdown.RadioItem key={level} value={level} className="dropdown-item">
                        {levelLabel[level]}
                      </Dropdown.RadioItem>
                    ))}
                  </Dropdown.RadioGroup>
                  {(paused || channel.notifyOwn) && <Dropdown.Separator className="dropdown-separator" />}
                  {paused && (
                    <>
                      <Dropdown.Label className="menu-label">{bellText}</Dropdown.Label>
                      <Dropdown.Item className="dropdown-item" onSelect={unmute}>
                        {t("Stummschaltung aufheben", "Unmute")}
                      </Dropdown.Item>
                    </>
                  )}
                  {channel.notifyOwn && (
                    <Dropdown.Item className="dropdown-item" onSelect={() => setLevel(null)}>
                      {t("Auf Standard zurücksetzen", "Reset to default")}
                    </Dropdown.Item>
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
        {showPins && conv.pinned.length > 0 && <PinnedMessages key={channelId} channelId={channelId} pinned={conv.pinned} shown={conv.messages} spaceId={keyOpen ? spaceId : null} />}
        {encrypted && !keyOpen && (
          <div className="chat-locked" role="status">
            <Lock size={14} aria-hidden="true" />
            <span>{t("Die Nachrichten dieses Bereichs sind Ende-zu-Ende verschlüsselt.", "This space's messages are end-to-end encrypted.")}</span>
            <button type="button" className="button compact" onClick={() => setUnlock(true)}>
              {t("Entsperren", "Unlock")}
            </button>
          </div>
        )}
        <div
          className="chat-messages"
          ref={listRef}
          onKeyDown={keys.onKeyDown}
          role="log"
          aria-live={live}
          aria-relevant="additions"
          aria-label={t("Nachrichten", "Messages")}
          onScroll={(e) => {
            const box = e.currentTarget;
            const near = nearEnd(box);
            // Only scrolling up leaves the end. A picture further up that
            // got its height moves the end away as well, and this event can
            // come before the observer above has followed it.
            if (!near && atEnd.current && box.scrollTop >= lastTop.current) box.scrollTop = box.scrollHeight;
            else if ((near && !conv.hasNewer) !== atEnd.current) setAtEnd(near && !conv.hasNewer);
            lastTop.current = box.scrollTop;
            // Scrolled on while older messages are on their way.
            if (anchor.current) anchor.current.at = reading(box);
            if (!conv.fresh) early.current = atEnd.current ? null : reading(box);
            if (atEnd.current) markRead();
          }}
        >
          <div ref={top} className="chat-top">
            {conv.loaded && !conv.hasOlder && (
              <p className="chat-start">
                {channel?.kind === "direct"
                  ? t(`Der Anfang eurer Unterhaltung mit ${title}.`, `The beginning of your conversation with ${title}.`)
                  : t(`Der Anfang von #${title}.`, `The beginning of #${title}.`)}
              </p>
            )}
          </div>
          {!conv.loaded ? (
            <LoadState error={null} onRetry={conv.retry}>
              <ListSkeleton rows={8} avatar />
            </LoadState>
          ) : (
            renderList(conv.messages, false)
          )}
          {conv.hasNewer && (
            <div ref={bottom}>
              <p className="chat-loading muted">{t("Wird geladen …", "Loading …")}</p>
            </div>
          )}
          {!conv.hasNewer && seenBy.length > 0 && (
            <p className="chat-seen muted" data-chat-seen="">
              {(channel?.members?.length ?? 0) <= 2 ? t("Gesehen", "Seen") : t(`Gesehen von ${seenBy.join(", ")}`, `Seen by ${seenBy.join(", ")}`)}
            </p>
          )}
        </div>
        {conv.loaded && left !== null && (
          <div className="chat-latest">
            <button type="button" className="chat-latest-button" onClick={() => void toLatest()}>
              <ArrowDown size={16} aria-hidden="true" />
              {arrived === 0 ? t("Zur neuesten Nachricht", "To the latest message") : arrived === 1 ? t("1 neue Nachricht", "1 new message") : t(`${arrived} neue Nachrichten`, `${arrived} new messages`)}
            </button>
          </div>
        )}
        {scheduled.length > 0 && (
          <details className="chat-scheduled">
            <summary className="fold-summary">{scheduled.length === 1 ? t("1 Nachricht geplant", "1 message scheduled") : t(`${scheduled.length} Nachrichten geplant`, `${scheduled.length} messages scheduled`)}</summary>
            <ul>
              {scheduled.map((s) => (
                <li key={s.id}>
                  <time>{new Date(s.sendAt).toLocaleString(LOCALE_TAG, clockOptions({ dateStyle: "medium", timeStyle: "short" }))}</time>
                  <span>{s.text ?? t("Verschlüsselte Nachricht", "Encrypted message")}</span>
                  <button type="button" className="button compact" onClick={() => void dontSend(s)}>
                    {t("Nicht senden", "Don't send")}
                  </button>
                </li>
              ))}
            </ul>
          </details>
        )}
        <TypingLine channelId={channelId} threadId={null} me={me} people={people} />
        {channel && !channel.mayPost ? (
          <p className="chat-readonly muted">{channel.archived ? t("Diese Unterhaltung ist archiviert.", "This conversation is archived.") : t("Du kannst hier nur lesen.", "You can only read here.")}</p>
        ) : channel && !channel.mayPostTop ? (
          // The channel's post rule (lib/chat-rules.ts): new messages only
          // from editors or channel admins; with "threads only" one replies.
          <p className="chat-readonly chat-rule-hint" data-chat-rule="">
            {channel.rules.post === "admins"
              ? t("Neue Beiträge schreiben hier nur Kanal-Admins.", "Only channel admins write new posts here.")
              : t("Neue Beiträge schreiben hier nur Bearbeiter und Kanal-Admins.", "Only editors and channel admins write new posts here.")}{" "}
            {channel.mayReply && t("Du kannst in Threads antworten.", "You can reply in threads.")}
          </p>
        ) : (
          <>
          {channel?.rules.slowMode && !channel.mayAdmin && (
            <p className="chat-rule-note" data-chat-slow="">
              {channel.rules.slowMode === 60
                ? t("Langsamer Modus: eine Nachricht pro Minute.", "Slow mode: one message per minute.")
                : channel.rules.slowMode < 60
                ? t(`Langsamer Modus: eine Nachricht alle ${channel.rules.slowMode} Sekunden.`, `Slow mode: one message every ${channel.rules.slowMode} seconds.`)
                : t(`Langsamer Modus: eine Nachricht alle ${Math.round(channel.rules.slowMode / 60)} Minuten.`, `Slow mode: one message every ${Math.round(channel.rules.slowMode / 60)} minutes.`)}
            </p>
          )}
          <ChatComposer
            key={channelId}
            draftKey={channelId}
            deviceKey={keepsDrafts ? chatDraftKey(me, channelId) : undefined}
            label={placeholder}
            placeholder={placeholder}
            people={mentionable}
            channelMention={channel?.kind === "channel" && channel.mayMentionChannel}
            pages={composerPages}
            workspaceId={ctx.workspaceId}
            attach={!encrypted}
            upload={!encrypted ? (file, watch) => (ctx.upload ?? uploadToChat)(channelId, file, watch) : undefined}
            clips={!encrypted}
            online
            disabled={!channel || (encrypted && !keyOpen)}
            instant
            onSend={(text, files) => send(text, files)}
            schedule={(text, files, at) => send(text, files, null, false, undefined, at)}
            onTyping={sayTyping}
          />
          </>
        )}
      </section>
      {thread && (
        <aside
          className="chat-thread"
          aria-label={t("Thread", "Thread")}
          onKeyDown={(e) => {
            // What took the key itself (suggestions, an edit, a menu) keeps it.
            if (e.key !== "Escape" || e.defaultPrevented || e.nativeEvent.isComposing) return;
            // Files attached to the reply are not kept as its text is.
            if (e.currentTarget.querySelector(".chat-composer-files")) return;
            e.preventDefault();
            closeThread();
          }}
        >
          <header className="chat-header">
            <h2>{t("Thread", "Thread")}</h2>
            <button type="button" className="icon-button" aria-label={t("Thread schließen", "Close thread")} onClick={closeThread}>
              <X size={18} />
            </button>
          </header>
          <ThreadMessages
            key={thread}
            label={t("Antworten", "Replies")}
            live={threadLive}
            last={threadState.parent ? (threadState.replies.at(-1)?.id ?? threadState.parent.id) : null}
            writing={!!threadState.replies.at(-1)?.pending}
            goal={target.thread === thread && target.id !== thread ? target.id : null}
          >
            {threadState.parent ? (
              renderList([threadState.parent, ...threadState.replies], true)
            ) : (
              <LoadState size="sm" error={threadState.error} onRetry={() => void threadState.reload()}>
                <ListSkeleton rows={3} avatar />
              </LoadState>
            )}
          </ThreadMessages>
          <TypingLine channelId={channelId} threadId={thread} me={me} people={people} />
          {mayPost && channel?.mayReply !== false && (
            <ThreadComposer
              key={thread}
              ctx={ctx}
              threadId={thread}
              deviceKey={keepsDrafts ? chatDraftKey(me, channelId, thread) : undefined}
              people={mentionable}
              channelMention={channel?.kind === "channel" && channel.mayMentionChannel}
              alsoChannel={channel?.mayAlsoChannel !== false}
              disabled={encrypted && !keyOpen}
              attach={!encrypted}
              upload={!encrypted ? (file, watch) => uploadToChat(channelId, file, watch) : undefined}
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
            void loadChatList(ctx.workspaceId);
            void conv.catchUp();
          }}
          onLeft={() => {
            setSettings(false);
            void loadChatList(ctx.workspaceId);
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
  deviceKey,
  people,
  channelMention,
  alsoChannel,
  disabled,
  attach,
  upload,
  onSend,
  onTyping,
}: {
  ctx: ChatContext;
  threadId: string;
  deviceKey?: string;
  people: readonly { id: string; name: string }[];
  channelMention: boolean;
  // "Auch in den Kanal senden": not with "threads only" (lib/chat-rules.ts).
  alsoChannel: boolean;
  disabled: boolean;
  attach: boolean;
  upload?: ChatUpload;
  onSend: (text: string, files: MediaPick[], alsoChannel: boolean) => Promise<boolean>;
  onTyping: (active: boolean) => void;
}) {
  const t = useT();
  const [also, setAlso] = useState(false);
  return (
    <ChatComposer
      draftKey={`thread:${threadId}`}
      deviceKey={deviceKey}
      label={t("Antworten", "Reply")}
      placeholder={t("Antworten …", "Reply …")}
      people={people}
      channelMention={channelMention}
      pages={ctx.pages}
      workspaceId={ctx.workspaceId}
      attach={attach}
      upload={upload}
      online
      disabled={disabled}
      autoFocus
      onTyping={onTyping}
      instant
      onSend={async (text, files) => {
        setAlso(false);
        return onSend(text, files, also && alsoChannel);
      }}
      extra={
        alsoChannel && <label className="chat-also">
          <input type="checkbox" checked={also} onChange={(e) => setAlso(e.target.checked)} />
          {t("Auch in den Kanal senden", "Also send to channel")}
        </label>
      }
    />
  );
}
