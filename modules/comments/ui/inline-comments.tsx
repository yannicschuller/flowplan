"use client";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { useKeyboardHints } from "@/modules/ui/keyboard-hints";
import { serverMessage } from "@/modules/i18n/server-message";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { commentReady, plainCommentContent } from "@/modules/document-model/comment-content";
import { useCallback, useEffectEvent, useRef, useState, useSyncExternalStore, type ComponentProps } from "react";
import dynamic from "@/modules/ui/ui/lazy-view";
import type { Editor } from "@tiptap/core";
import type { Transaction } from "@tiptap/pm/state";
import { ChatCircle, X, Plus } from "@phosphor-icons/react";
import { parsePageLocation, pageLocationHash } from "@/modules/ui/page-location";
import { leaveTo } from "@/modules/settings-kit/history-nav";
import { api, Modal } from "@/modules/ui/ui/ui";
import EmojiPicker from "@/modules/ui/ui/emoji-picker";
import { commentDraftKey, readCommentDrafts, saveCommentDrafts } from "@/modules/comments/comment-drafts";
import { flushOpenDocuments } from "@/modules/document-model/document-flush";
import { CommentQuote } from "./comment-quote";
import { prefersReducedMotion } from "@/modules/ui/motion";
import {
  COMMENT_CREATE_EVENT,
  COMMENT_OPEN_EVENT,
  commentMarkSelector,
  editorCommentBinding,
  relocatedCommentAnchors,
  selectedCommentAnchor,
  setCommentHighlights,
} from "@/modules/comments/inline-comment-plugin";
import { BLOCK_MOVE_META, commentRange } from "@/modules/document-model/comment-positions";
import { threadsUrl, watchThreads } from "./thread-feed";
import { textCommentsButtonShown } from "@/modules/comments/text-comments-button";
import { useCommentMargin } from "@/modules/comments/comment-margin-pref-client";
import { COMMENT_MARGIN_MIN_ROOM } from "@/modules/comments/comment-margin-pref";
import { loadView } from "@/modules/ui/ui/view-fallback";
import type { ThreadEditing, ThreadReply } from "./inline-comment-thread";
import { commentColorOf, DEFAULT_COMMENT_COLOR, type CommentColor } from "@/modules/document-model/comment-colors";
import type { Box } from "@/modules/document-model/comment-popover-layout";
import type {
  InlineThread,
  CommentAnchor,
  InlineMessage,
} from "@/modules/document-model/inline-comment-types";

// A thread, the new comment's form and the margin load with the first one
// shown, not with the document (#387).
const InlineCommentThread = dynamic(() => loadView(() => import("./inline-comment-thread")), { ssr: false });
const InlineCommentDraft = dynamic(
  () => loadView(() => import("./inline-comment-thread").then((m) => ({ default: m.InlineCommentDraft }))),
  { ssr: false },
);
const CommentMargin = dynamic(() => loadView(() => import("./comment-margin")), { ssr: false });
// Where the margin has no room, the thread opens beside its passage (#450);
// hovering a highlight shows a preview. Both load with their first use.
const CommentPopover = dynamic(() => loadView(() => import("./comment-popover")), { ssr: false });
const CommentPreview = dynamic(() => loadView(() => import("./comment-preview")), { ssr: false });
// How long the pointer rests on a highlight before its preview shows, and
// how long the preview waits for the pointer to come over to it.
const PREVIEW_DELAY = 300,
  PREVIEW_GRACE = 150;

function linkedThreadId(pageId: string, rowId: string | undefined) {
  const target = parsePageLocation(location.hash);
  return target?.pageId === pageId && (target.rowId || undefined) === rowId ? target.threadId || null : null;
}

function useMarginRoom(editor: Editor | null) {
  const dom = editor && !editor.isDestroyed ? editor.view.dom : null;
  const pageLayout = useCallback(() => {
    if (!dom || dom.closest(".modal") || !globalThis.ResizeObserver) return null;
    return dom.closest<HTMLElement>(".page-layout");
  }, [dom]);
  const subscribe = useCallback((measure: () => void) => {
    const layout = pageLayout();
    if (!layout) return () => {};
    const resized = new ResizeObserver(measure);
    resized.observe(layout);
    const panels = new MutationObserver(measure);
    panels.observe(layout, { childList: true });
    return () => {
      resized.disconnect();
      panels.disconnect();
    };
  }, [pageLayout]);
  return useSyncExternalStore(subscribe, () => {
    const layout = pageLayout();
    if (!layout || !dom) return false;
    let width = layout.clientWidth;
    for (const child of layout.children)
      if (child instanceof HTMLElement && !child.contains(dom)) width -= child.offsetWidth;
    return width >= COMMENT_MARGIN_MIN_ROOM;
  }, () => false);
}

// Where an anchor sits in the editor's text now. `revision` only keys the
// React Compiler's cache: the editor state is read behind this call.
function passageRange(editor: Editor | null, anchor: CommentAnchor, generation: string, _revision: number) {
  const binding = editor && editorCommentBinding(editor);
  return binding ? commentRange(binding, anchor, generation) : null;
}

function unchangedText(a: Pick<ThreadReply, "body" | "content">, b: Pick<ThreadReply, "body" | "content">) {
  return a.body === b.body && (a.content === b.content ||
    JSON.stringify(a.content ?? plainCommentContent(a.body)) === JSON.stringify(b.content ?? plainCommentContent(b.body)));
}

function watchActiveThread(
  pageId: string,
  rowId: string | undefined,
  active: string | null,
  loadError: string,
  receive: (threads: InlineThread[]) => void,
  fail: (message: string) => void,
) {
  let inflight: AbortController | undefined;
  async function refresh(force = true) {
    if (inflight && !force) return;
    inflight?.abort();
    const controller = new AbortController();
    inflight = controller;
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(threadsUrl(pageId, rowId, active), {
        cache: "no-store", signal: controller.signal,
      });
      const data = await response.json();
      if (!response.ok) throw new Error(serverMessage(data.error) || loadError);
      if (!controller.signal.aborted) receive(data);
    } catch (error) {
      if (!controller.signal.aborted) fail(error instanceof Error ? error.message : loadError);
    } finally {
      clearTimeout(timeout);
      if (inflight === controller) inflight = undefined;
    }
  }
  function request(force = true) {
    refresh(force).catch(() => fail(loadError));
  }
  const stop = watchThreads(pageId, rowId, request);
  request();
  return {
    active,
    refresh,
    request,
    stop() {
      stop();
      inflight?.abort();
    },
  };
}

type InlineCommentsProps = {
  editor: Editor | null;
  pageId: string;
  rowId?: string;
  generation: string;
  userId: string;
  onMove: (id: string, anchor: CommentAnchor) => void;
  onMargin?: (shown: boolean) => void;
};

export function InlineComments(props: InlineCommentsProps) {
  const draftKey = commentDraftKey(props.userId, props.pageId, props.rowId);
  return <DocumentComments key={draftKey} {...props} draftKey={draftKey} />;
}

function DocumentComments({
  editor, pageId, rowId, generation, userId, onMove, onMargin, draftKey,
}: InlineCommentsProps & { draftKey: string }) {
  const t = useT();
  const keyHints = useKeyboardHints();
  const panel = useRef<HTMLElement | null>(null);
  const linkedThread = useRef<string | null>(null);
  const [pendingLink, setPendingLink] = useState<string | null>(null);
  const [scrollTarget, setScrollTarget] = useState<
    { kind: "popover"; id: string } | { kind: "panel" | "highlight" } | null
  >(null);
  const [reveal, setReveal] = useState<{ id: string; n: number } | null>(null);
  const [loadedActive, setLoadedActive] = useState<string | null>();
  const feed = useRef<ReturnType<typeof watchActiveThread> | null>(null);
  const [drafts, setDrafts] = useState(() => readCommentDrafts(draftKey));
  const latestDrafts = useRef(drafts);
  const { body, content: bodyContent = null, replies: replyDrafts } = drafts;
  const [draftStorageFailed, setDraftStorageFailed] = useState(false);
  function saveDrafts(next: typeof drafts) {
    if (!feed.current) return;
    latestDrafts.current = next;
    setDrafts(next);
    setDraftStorageFailed(!saveCommentDrafts(draftKey, next.body, next.replies, next.content));
  }
  function saveReply(id: string, reply: ThreadReply) {
    const current = latestDrafts.current;
    saveDrafts({ ...current, replies: { ...current.replies, [id]: reply } });
  }
  const [threads, setThreads] = useState<InlineThread[]>([]),
    [active, setActive] = useState<string | null>(null),
    [open, setOpen] = useState(false),
    [filter, setFilter] = useState("open");
  const [draft, updateDraft] = useState<{
    anchor: CommentAnchor;
    threadId: string;
    messageId: string;
    color?: CommentColor;
    inPanel?: boolean;
  } | null>(null);
  const latestDraft = useRef(draft);
  function setDraft(next: typeof draft) {
    latestDraft.current = next;
    updateDraft(next);
  }
  const [editing, setEditing] = useState<ThreadEditing | null>(null),
    [reaction, setReaction] = useState<string | null>(null),
    [deleting, setDeleting] = useState<InlineMessage | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [hint, setHint] = useState(false),
    [revision, setRevision] = useState(0);
  // Text comments in the margin (#387): the person's setting and the room.
  const marginPref = useCommentMargin();
  const room = useMarginRoom(editor);
  const marginMode = marginPref && room;
  // No room for the margin (#450): the active thread or the new comment
  // opens as a popover at its passage; `floating` says the active thread
  // was opened there (a highlight, a link) and not from the panel's list.
  const popoverMode = marginPref && !room && !!editor;
  const [floating, setFloating] = useState(false);
  // The hover preview (#450): the thread and the hovered highlight's box.
  const [preview, setPreview] = useState<{ id: string; box: Box } | null>(null);
  const loadError = t("Kommentare konnten nicht geladen werden. Lade die Seite neu.", "Comments could not be loaded. Reload the page.");
  useSubscription(() => {
    const subscription = watchActiveThread(
      pageId, rowId, active, loadError,
      (data) => {
        setThreads(data);
        setLoadedActive(active);
      },
      (message) => {
        setThreads([]);
        setError(message);
      },
    );
    feed.current = subscription;
    return () => {
      feed.current = null;
      subscription.stop();
    };
  }, [pageId, rowId, active, loadError]);
  // The passages: in the margin the active one (or the new comment's
  // passage) is highlighted more strongly while its card is open; in the
  // panel while the panel shows its thread.
  useLayoutSync(() => {
    if (!editor || draft !== latestDraft.current) return;
    if ((marginMode || popoverMode) && draft) {
      const pending: InlineThread = {
        id: draft.threadId, anchor: draft.anchor, resolved: 0, color: draft.color || null,
        page_id: pageId, row_id: rowId ?? null, author_id: userId, version: 0, created_at: "",
        messages: [], messageCount: 0, complete: false, canResolve: false,
      };
      setCommentHighlights(editor, [...threads, pending], draft.threadId);
    } else setCommentHighlights(editor, threads, marginMode || open || (popoverMode && floating) ? active : null);
  }, [editor, threads, active, open, marginMode, popoverMode, floating, draft, pageId, rowId, userId]);
  // Comments hidden meanwhile (#794): the passages lose their highlights, unless the editor leaves the page.
  useSubscription(() => {
    if (!editor) return () => {};
    return () => {
      if (!editor.isDestroyed && editor.view.dom.isConnected) setCommentHighlights(editor, [], null);
    };
  }, [editor]);
  useSubscription(() => {
    const readLink = () => {
      const threadId = linkedThreadId(pageId, rowId);
      if (threadId) {
        linkedThread.current = threadId;
        setPendingLink(threadId);
        setActive(threadId);
        setFloating(false);
        setOpen(true);
        setDraft(null);
        setEditing(null);
        setError("");
      } else if (linkedThread.current) {
        linkedThread.current = null;
        setPendingLink(null);
        setOpen(false);
        setActive(null);
      }
    };
    readLink();
    window.addEventListener("hashchange", readLink);
    return () => window.removeEventListener("hashchange", readLink);
  }, [pageId, rowId]);
  // `revision` counts the editor's transactions: a passage moves or goes with
  // the text, and the compiler caches what is derived from it by this count.
  function range(t: { anchor: CommentAnchor }) {
    return passageRange(editor, t.anchor, generation, revision);
  }
  // A thread that can open at its passage: open, its passage still there.
  function popoverable(id: string) {
    const t = threads.find((thread) => thread.id === id);
    return !!t && !t.resolved && !!range(t);
  }
  // The open threads beside the text, in the order of their passages.
  const marginThreads: InlineThread[] = [];
  const positions = new Map<string, number>();
  if (marginMode)
    for (const thread of threads) {
      if (thread.resolved) continue;
      const r = range(thread);
      if (!r) continue;
      positions.set(thread.id, r.from);
      marginThreads.push(thread);
    }
  marginThreads.sort((a, b) => positions.get(a.id)! - positions.get(b.id)!);
  const inMargin = (id: string | null) => !!id && positions.has(id);
  // Scrolls the margin to a card's passage (again, for the same card too).
  const revealCard = (id: string) => setReveal((r) => ({ id, n: (r?.n || 0) + 1 }));
  const marginDraft = (() => {
    if (!marginMode || !draft) return null;
    const from = range(draft)?.from;
    // A passage that cannot be placed: the form stays in the panel.
    if (from === undefined) return null;
    return { id: draft.threadId, color: draft.color, index: marginThreads.filter((t) => positions.get(t.id)! < from).length };
  })();
  // Without the margin's room: the new comment's form at its passage.
  const popoverDraft = (() => {
    if (!popoverMode || !draft || draft.inPanel) return false;
    return !!range(draft);
  })();
  const draftInPanel = !!draft && !marginDraft && !popoverDraft;
  if (draftInPanel && !open) setOpen(true);
  const marginShown = marginThreads.length > 0 || !!marginDraft;
  const reportMargin = () => {
    onMargin?.(marginShown);
    if (marginShown) return () => onMargin?.(false);
  };

  if (pendingLink) {
    if (pendingLink !== active) setPendingLink(null);
    else if (loadedActive === active) {
      setPendingLink(null);
      if (inMargin(active)) {
        setOpen(false);
        revealCard(active);
      } else {
        const popover = popoverMode && popoverable(active);
        setOpen(!popover);
        setFloating(popover);
        setScrollTarget(popover ? { kind: "popover", id: active } : { kind: "panel" });
      }
    }
  }
  const scrollToMark = useEffectEvent((id: string) => {
    if (!editor || editor.isDestroyed) return;
    const mark = editor.view.dom.querySelector<HTMLElement>(commentMarkSelector(id));
    mark?.scrollIntoView({ block: "center", behavior: prefersReducedMotion() ? "auto" : "smooth" });
  });
  useLayoutSync(() => {
    if (!scrollTarget) return;
    if (scrollTarget.kind === "popover") {
      scrollToMark(scrollTarget.id);
    } else if (scrollTarget.kind === "panel") {
      panel.current?.scrollIntoView({ block: "start" });
    } else if (panel.current) {
      const box = panel.current.getBoundingClientRect();
      if (box.top < 0 || box.top > window.innerHeight - 160)
        panel.current.scrollIntoView({ block: "start", behavior: prefersReducedMotion() ? "auto" : "smooth" });
    }
  }, [scrollTarget]);
  // The popover's thread closes (#450): back to the text; a link to the
  // thread leaves the address as the panel's X does.
  function closeFloating() {
    setActive(null);
    setFloating(false);
    setEditing(null);
    setError("");
    if (linkedThreadId(pageId, rowId)) {
      linkedThread.current = null;
      // Back to the entry the thread was opened from, or in place (modules/settings-kit/history-nav.ts).
      leaveTo(pageLocationHash({ pageId, rowId }), "replace");
    }
  }
  // The X and the panel button close the whole panel: list, thread and
  // new comment (its text stays as a draft, modules/comments/comment-drafts.ts).
  function close() {
    setOpen(false);
    setDraft(null);
    closeFloating();
    setHint(false);
  }
  // A new comment on the selection; `blockFallback` (shortcut, toolbar and
  // text menu) takes the current block when nothing is selected, the
  // panel's "New" asks for a selection instead. With the margin the form
  // opens beside the passage.
  function begin(blockFallback = true) {
    if (!editor) return;
    setHint(false);
    if (!blockFallback && editor.state.selection.empty) {
      setDraft(null);
      setActive(null);
      setError("");
      setHint(true);
      setOpen(true);
      return;
    }
    try {
      const anchor = selectedCommentAnchor(editor, generation);
      setDraft({
        anchor,
        threadId: crypto.randomUUID(),
        messageId: crypto.randomUUID(),
        inPanel: !blockFallback,
      });
      // The form opens beside its passage, in the margin or as a popover
      // (a passage that cannot be placed: in the panel, draftInPanel).
      if (!marginMode && !popoverMode) setOpen(true);
      setActive(null);
      setFloating(false);
      setEditing(null);
      setError("");
    } catch (e) {
      // The anchor is checked in the browser, with the server's German texts.
      setError(serverMessage(e instanceof Error ? e.message : String(e)));
      setOpen(true);
    }
  }
  // Blocks moved up, down or by dragging take their comments along (#314):
  // Yjs inserts a moved block anew, so the passage gets a fresh anchor,
  // here at once and on the server in the same transaction as the text.
  function relocate(transaction: Transaction) {
    if (!editor) return;
    let moved = relocatedCommentAnchors(editor, transaction, generation);
    // The new comment's passage (highlighted in the margin) moves along
    // with its form; it has no thread on the server yet.
    const own = draft && moved.find((m) => m.id === draft.threadId);
    if (own && draft) {
      setDraft({ ...draft, anchor: { ...own.anchor, quote: draft.anchor.quote } });
      moved = moved.filter((m) => m !== own);
    }
    if (!moved.length) {
      // Highlights left by the structural change come back.
      if (transaction.docChanged && transaction.getMeta(BLOCK_MOVE_META))
        setThreads((prev) => [...prev]);
      return;
    }
    const anchors = new Map(moved.map((m) => [m.id, m.anchor]));
    setThreads((prev) =>
      prev.map((t) => {
        const anchor = anchors.get(t.id);
        // The list shows a shortened quote; the stored one stays whole.
        return anchor ? { ...t, anchor: { ...anchor, quote: t.anchor.quote } } : t;
      }),
    );
    for (const m of moved) onMove(m.id, m.anchor);
    // The editor also carries pending moves on retries and when leaving.
    flushOpenDocuments().then(() => feed.current?.refresh()).catch((error) => {
      setError(error instanceof Error ? error.message : String(error));
    });
  }
  function showThread(id: string) {
    if (draft && id === draft.threadId) return;
    setActive(id);
    setDraft(null);
    setHint(false);
    setEditing(null);
    setPreview(null);
    if (marginMode && inMargin(id)) return;
    // No room for the margin (#450): beside the passage, not below the
    // document.
    if (popoverMode && popoverable(id)) {
      setFloating(true);
      // A selection left on the passage (the new comment's) would bring
      // up the text menu over the popover: it collapses to its end.
      if (editor && !editor.isDestroyed && !editor.state.selection.empty)
        editor.commands.setTextSelection(editor.state.selection.to);
      return;
    }
    setFloating(false);
    setOpen(true);
    setScrollTarget({ kind: "highlight" });
  }
  const create = useEffectEvent(() => begin(true));
  const show = useEffectEvent((event: Event) => {
    if (event instanceof CustomEvent && event.detail) showThread(event.detail);
  });
  const update = useEffectEvent(({ transaction }: { transaction: Transaction }) => {
    setRevision((n) => n + 1);
    relocate(transaction);
  });
  const shownOpen = useEffectEvent((id: string) =>
    id === draft?.threadId || (id === active && (marginMode || floating)));
  const previewId = useEffectEvent(() => preview?.id);
  const previewTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const previewOver = useRef(false);
  const hidePreview = useCallback((delay = 0) => {
    clearTimeout(previewTimer.current);
    if (!delay) {
      previewOver.current = false;
      return setPreview(null);
    }
    previewTimer.current = setTimeout(() => {
      if (!previewOver.current) setPreview(null);
    }, delay);
  }, []);
  useSubscription(() => {
    if (!editor || editor.isDestroyed) return () => {};
    const dom = editor.view.dom;
    const commentMark = (target: EventTarget | null) =>
      target instanceof Element ? target.closest<HTMLElement>("[data-comment-thread]") : null;
    const over = (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return;
      const mark = commentMark(event.target);
      const id = mark?.dataset.commentThread;
      if (!mark || !id || shownOpen(id)) return;
      if (previewId() === id) {
        clearTimeout(previewTimer.current);
        return;
      }
      clearTimeout(previewTimer.current);
      const wait = previewId() ? 0 : PREVIEW_DELAY;
      previewTimer.current = setTimeout(() => {
        if (!mark.isConnected || shownOpen(id)) return;
        const r = mark.getBoundingClientRect();
        setPreview({ id, box: { left: r.left, top: r.top, right: r.right, bottom: r.bottom } });
      }, wait);
    };
    const out = (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return;
      const from = commentMark(event.target);
      if (!from) return;
      const to = commentMark(event.relatedTarget);
      // Within the same passage (its lines and pieces): nothing changes.
      if (to?.dataset.commentThread === from.dataset.commentThread) return;
      hidePreview(previewId() ? PREVIEW_GRACE : 0);
    };
    const gone = () => hidePreview();
    const key = (event: KeyboardEvent) => {
      if (!previewId()) return;
      if (event.key === "Escape") event.preventDefault();
      hidePreview();
    };
    dom.addEventListener(COMMENT_CREATE_EVENT, create);
    dom.addEventListener(COMMENT_OPEN_EVENT, show);
    editor.on("transaction", update);
    dom.addEventListener("pointerover", over);
    dom.addEventListener("pointerout", out);
    window.addEventListener("scroll", gone, true);
    window.addEventListener("blur", gone);
    document.addEventListener("keydown", key, true);
    return () => {
      clearTimeout(previewTimer.current);
      dom.removeEventListener(COMMENT_CREATE_EVENT, create);
      dom.removeEventListener(COMMENT_OPEN_EVENT, show);
      editor.off("transaction", update);
      dom.removeEventListener("pointerover", over);
      dom.removeEventListener("pointerout", out);
      window.removeEventListener("scroll", gone, true);
      window.removeEventListener("blur", gone);
      document.removeEventListener("keydown", key, true);
    };
  }, [editor, hidePreview]);
  const previewThread = preview ? threads.find((t) => t.id === preview.id) : undefined;
  const thread = threads.find((t) => t.id === active);
  const act: ComponentProps<typeof InlineCommentThread>["act"] = async (action, data) => {
    setBusy(true);
    setError("");
    const work = async () => {
      try {
        await api("/api/command", {
          action,
          pageId,
          rowId,
          threadId: active,
          ...data,
        });
        await feed.current?.refresh();
        return true;
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        feed.current?.request();
        return false;
      }
    };
    return await work().finally(() => {
      setBusy(false);
    });
  };
  // From the panel's list: a thread with a card in the margin opens there.
  function navigate(id: string) {
    setActive(id);
    setFloating(false);
    setDraft(null);
    setEditing(null);
    setError("");
    if (inMargin(id)) revealCard(id);
  }
  function goToText(t: InlineThread) {
    const r = range(t);
    if (r && editor) {
      const node = editor.state.doc.nodeAt(r.from),
        chain = editor.chain().focus();
      if (node?.isBlock && r.to === r.from + node.nodeSize)
        chain.setNodeSelection(r.from);
      else chain.setTextSelection(r);
      chain.scrollIntoView().run();
    }
  }
  async function submitDraft() {
    if (!draft || busy || !commentReady(body, bodyContent)) return;
    setBusy(true);
    setError("");
    const work = async () => {
      try {
        await flushOpenDocuments();
        if (
          await act("thread.create", {
            ...draft,
            color: draft.color ?? null,
            body,
            content: bodyContent,
          })
        ) {
          if (!feed.current) return;
          const current = latestDrafts.current;
          const selected = latestDraft.current;
          // Passages share the unsent text, but only the submitted passage should open.
          const unchanged = unchangedText(current, drafts);
          if (unchanged) saveDrafts({ ...current, body: "", content: null });
          if (selected?.threadId !== draft.threadId) return;
          if (!unchanged) {
            setDraft({ ...selected, threadId: crypto.randomUUID(), messageId: crypto.randomUUID() });
            return;
          }
          setActive(draft.threadId);
          setFloating(popoverDraft);
          setDraft(null);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    };
    await work().finally(() => {
      setBusy(false);
    });
  }
  const loadingThread = <p role="status">{t("Thread wird geladen …", "Loading thread …")}</p>;
  const errorLine = error && (
    <p className="inline-comment-error text-comment-error" role="alert">
      {error}
    </p>
  );
  const renderDraft = (compact: boolean) =>
    draft && (
      <InlineCommentDraft
        quote={draft.anchor.quote}
        pageId={pageId}
        rowId={rowId}
        body={body}
        content={bodyContent}
        busy={busy}
        compact={compact}
        color={draft.color || DEFAULT_COMMENT_COLOR}
        onColor={(color) => setDraft({ ...draft, color })}
        onChange={(text, content) => {
          if (latestDraft.current?.threadId === draft.threadId)
            saveDrafts({ ...latestDrafts.current, body: text, content });
        }}
        onSubmit={submitDraft}
        onCancel={() => setDraft(null)}
      />
    );
  const renderThread = (shown: InlineThread, compact: boolean) => (
    <InlineCommentThread
      thread={shown}
      pageId={pageId}
      rowId={rowId}
      userId={userId}
      busy={busy}
      act={async (action, data) => {
        const ok = await act(action, data);
        // A resolved thread leaves the margin and the popover; its card
        // closes.
        if (ok && compact && action === "thread.resolve" && data.resolved && feed.current?.active === shown.id) {
          setActive(null);
          setFloating(false);
        }
        return ok;
      }}
      editing={editing}
      setEditing={setEditing}
      reply={replyDrafts[shown.id]}
      onReply={(value, content) => {
        const id = latestDrafts.current.replies[shown.id]?.id || crypto.randomUUID();
        saveReply(shown.id, { id, body: value, content });
      }}
      onReplySent={() => {
        const current = latestDrafts.current.replies[shown.id];
        if (!current || current.id !== replyDrafts[shown.id]?.id) return;
        const next = unchangedText(current, replyDrafts[shown.id]) ? { body: "" } : current;
        saveReply(shown.id, { ...next, id: crypto.randomUUID() });
      }}
      onReact={setReaction}
      onDelete={setDeleting}
      onError={setError}
      passage={!!range(shown)}
      onGoToText={() => goToText(shown)}
      onBack={
        compact
          ? undefined
          : () => {
              setActive(null);
              setEditing(null);
            }
      }
      compact={compact}
    />
  );
  // The panel shows the threads without a card: resolved ones, those whose
  // passage is gone, all of them below the document.
  const popoverThread = popoverMode && floating && thread && popoverable(thread.id) ? thread : undefined;
  const panelThread = thread && !inMargin(thread.id) && !popoverThread ? thread : undefined;
  const marginActive = inMargin(active);
  return (
    <>
      {/* One button, one panel (#314): the threads, and "New" in the
          panel for a comment on the selection. */}
      {/* Only while there is something to open (#1284, modules/comments/text-comments-button.ts).
          The element stays (hidden) for the margin report of its ref. */}
      {textCommentsButtonShown({ open, threads, overview: !rowId, margin: marginMode, draft: body.trim() !== "" }) ? (
        <div ref={reportMargin} className="inline-comment-tools my-4">
          <button
            className="button compact"
            aria-expanded={open}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => (open ? close() : setOpen(true))}
          >
            <ChatCircle /> {t("Textkommentare (", "Text comments (")}{threads.filter((t) => !t.resolved).length})
          </button>
        </div>
      ) : (
        <div ref={reportMargin} hidden />
      )}
      {open && (
        <section
          ref={panel}
          className="inline-comment-panel max-w-175 scroll-mt-18 rounded-md border
            border-border bg-surface p-4.5 phone-sheet:p-3"
          aria-label={t("Textkommentare", "Text comments")}
        >
          <header className="flex items-center justify-between">
            <h3 className="mx-0 mt-0 mb-3">{t("Textkommentare", "Text comments")}</h3>
            <span className="no-select mb-3 flex items-center gap-2">
              <button
                className="button compact"
                aria-label={t("Neuer Textkommentar", "New text comment")}
                aria-expanded={!!draft}
                title={t("Markierte Textstelle oder markierten Block kommentieren", "Comment on the selected passage or block") + keyHints.suffix("Mod+Alt+M")}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => begin(false)}
              >
                <Plus /> {t("Neu", "New")}
              </button>
              <button
                className="icon-button"
                aria-label={t("Textkommentare schließen", "Close text comments")}
                onClick={close}
              >
                <X />
              </button>
            </span>
          </header>
          {hint && (
            <p
              className="inline-comment-hint mx-0 mt-0 mb-3 rounded-[0.5rem]
                bg-hover px-3 py-2 text-secondary-text"
              role="status"
            >
              {t("Markiere zuerst im Text die Stelle oder den Block, den du kommentieren willst, und klicke dann auf „Neu“.", "First select the passage or block you want to comment on, then click “New”.")}
            </p>
          )}
          {draftStorageFailed && (
            <p role="status">
              {t("Dein Entwurf bleibt im geöffneten Editor. Der Browser konnte ihn für einen Seitenwechsel nicht sichern.", "Your draft stays in the open editor. The browser could not keep it for a page change.")}
            </p>
          )}
          {/* With the margin or the popover, the open card shows its own errors. */}
          {!(marginMode && (marginDraft || marginActive)) && !popoverThread && !popoverDraft && errorLine}
          {draftInPanel && renderDraft(false)}
          {active && !thread ? (
            <p role="status">
              {loadedActive === active
                ? t("Dieser Kommentar ist nicht mehr verfügbar oder gehört zu einer anderen Seite.", "This comment is no longer available or belongs to another page.")
                : t("Thread wird geladen …", "Loading thread …")}
            </p>
          ) : panelThread && !panelThread.complete ? (
            loadingThread
          ) : panelThread ? (
            renderThread(panelThread, false)
          ) : (
            <>
              <label>
                {t("Anzeigen", "Show")}
                <Select
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                >
                  <option value="open">{t("Offene Threads", "Open threads")}</option>
                  <option value="resolved">{t("Erledigte Threads", "Resolved threads")}</option>
                  <option value="all">{t("Alle Threads", "All threads")}</option>
                </Select>
              </label>
              {threads
                .filter(
                  (thread) =>
                    filter === "all" ||
                    (filter === "resolved" ? thread.resolved : !thread.resolved),
                )
                .map((thread) => (
                  <button
                    className="inline-thread-link block w-full border-t border-t-border p-3 text-start"
                    key={thread.id}
                    aria-current={thread.id === active ? "true" : undefined}
                    onClick={() => navigate(thread.id)}
                  >
                    <blockquote data-comment-color={commentColorOf(thread.color)}>
                      <CommentQuote quote={thread.anchor.quote} />
                    </blockquote>
                    <span className="block truncate">
                      {thread.messages.find((m) => !m.deleted)?.body ||
                        t("Kommentar gelöscht", "Comment deleted")}
                    </span>
                    <small>
                      {thread.messageCount === 1 ? t("1 Beitrag", "1 post") : t(`${thread.messageCount} Beiträge`, `${thread.messageCount} posts`)}
                      {!range(thread) ? t(" · Textstelle nicht mehr verfügbar", " · passage no longer available") : ""}
                    </small>
                  </button>
                ))}
              {!threads.length && !draft && !hint && (
                <p className="muted">
                  {t("Noch keine Textkommentare. Markiere Text oder einen Block und klicke auf „Neu“.", "No text comments yet. Select text or a block and click “New”.")}
                </p>
              )}
            </>
          )}
        </section>
      )}
      {editor && marginShown && (
        <CommentMargin
          editor={editor}
          threads={marginThreads}
          active={marginActive ? active : null}
          draft={marginDraft}
          reveal={reveal}
          onActivate={(id) => {
            setActive(id);
            setEditing(null);
            setError("");
            if (id) setDraft(null);
          }}
          renderDraft={() => (
            <>
              {errorLine}
              {renderDraft(true)}
            </>
          )}
          renderThread={(shown) =>
            shown.complete ? (
              <>
                {errorLine}
                {renderThread(shown, true)}
              </>
            ) : (
              loadingThread
            )
          }
        />
      )}
      {editor && popoverThread && (
        <CommentPopover
          key={popoverThread.id}
          editor={editor}
          id={popoverThread.id}
          color={commentColorOf(popoverThread.color)}
          label={t(`Textkommentar von ${popoverThread.messages[0]?.name || "?"}`, `Text comment by ${popoverThread.messages[0]?.name || "?"}`)}
          onClose={closeFloating}
        >
          {popoverThread.complete ? (
            <>
              {errorLine}
              {renderThread(popoverThread, true)}
            </>
          ) : (
            loadingThread
          )}
        </CommentPopover>
      )}
      {editor && popoverDraft && draft && (
        <CommentPopover
          key={draft.threadId}
          editor={editor}
          id={draft.threadId}
          color={draft.color || DEFAULT_COMMENT_COLOR}
          label={t("Neuer Textkommentar", "New text comment")}
          // A click into the text keeps the form (as in the margin).
          dismissOnOutside={false}
          onClose={() => setDraft(null)}
        >
          {errorLine}
          {renderDraft(true)}
        </CommentPopover>
      )}
      {preview && previewThread && (
        <CommentPreview
          thread={previewThread}
          anchor={preview.box}
          onEnter={() => {
            previewOver.current = true;
            clearTimeout(previewTimer.current);
          }}
          onLeave={() => {
            previewOver.current = false;
            hidePreview(PREVIEW_GRACE);
          }}
          onOpen={() => {
            previewOver.current = false;
            showThread(previewThread.id);
          }}
        />
      )}
      <Modal sheet
        open={!!reaction}
        onClose={() => setReaction(null)}
        title={t("Emoji-Reaktion", "Emoji reaction")}
      >
        <EmojiPicker
          onSelect={async (emoji) => {
            if (
              await act("thread.react", {
                messageId: reaction,
                emoji,
                active: true,
              })
            )
              setReaction(null);
          }}
        />
        {error && <p role="alert">{error}</p>}
      </Modal>
      <Modal sheet
        open={!!deleting}
        onClose={() => setDeleting(null)}
        title={t("Kommentar löschen", "Delete comment")}
      >
        <p>
          {t("Der Kommentar wird entfernt. Antworten bleiben im Thread erhalten.", "The comment is removed. Replies stay in the thread.")}
        </p>
        <button
          className="button danger"
          disabled={busy}
          onClick={async () => {
            if (
              deleting &&
              (await act("thread.deleteMessage", {
                messageId: deleting.id,
                version: deleting.version,
              }))
            )
              setDeleting(null);
          }}
        >
          {t("Kommentar endgültig löschen", "Delete comment permanently")}
        </button>
      </Modal>
    </>
  );
}
