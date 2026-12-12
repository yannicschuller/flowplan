"use client";
import { useKeyboardHints } from "@/modules/ui/keyboard-hints";
import { serverMessage } from "@/modules/i18n/server-message";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { commentReady, type CommentNode } from "@/modules/document-model/comment-content";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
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

// Whether the page has room for the margin beside its text (#387): the
// page layout's width without side panels (the page comments, the AI
// summary), measured again when the window or a panel changes. Never in a
// dialog (a record opened as a dialog) – there the panel stays.
// The thread the address links to, when it is one of this page or record.
function linkedThreadId(pageId: string, rowId: string | undefined) {
  const target = parsePageLocation(location.hash);
  return target?.pageId === pageId && (target.rowId || undefined) === rowId ? target.threadId || null : null;
}

function useMarginRoom(editor: Editor | null) {
  const [room, setRoom] = useState(false);
  useLayoutEffect(() => {
    const dom = editor && !editor.isDestroyed ? editor.view.dom : null;
    const layout = dom?.closest<HTMLElement>(".page-layout");
    if (!dom || !layout || dom.closest(".modal") || typeof ResizeObserver === "undefined") {
      setRoom(false);
      return;
    }
    const measure = () => {
      let width = layout.clientWidth;
      for (const child of layout.children) if (!child.contains(dom)) width -= (child as HTMLElement).offsetWidth;
      setRoom(width >= COMMENT_MARGIN_MIN_ROOM);
    };
    measure();
    const resized = new ResizeObserver(measure);
    resized.observe(layout);
    // A side panel opening or closing beside the page.
    const panels = new MutationObserver(measure);
    panels.observe(layout, { childList: true });
    return () => {
      resized.disconnect();
      panels.disconnect();
    };
  }, [editor]);
  return room;
}

export function InlineComments({
  editor,
  pageId,
  rowId,
  generation,
  userId,
  onMove,
  onMargin,
}: {
  editor: Editor | null;
  pageId: string;
  rowId?: string;
  generation: string;
  userId: string;
  onMove: (id: string, anchor: CommentAnchor) => void;
  // Whether the margin with open text comments is shown beside the text
  // (the editor makes room for it and the table of contents gives way).
  onMargin?: (shown: boolean) => void;
}) {
  const t = useT();
  const keyHints = useKeyboardHints();
  const panel = useRef<HTMLElement | null>(null);
  const linkedThread = useRef<string | null>(null);
  const scrolledThread = useRef<string | null>(null);
  // A highlight clicked while the panel is used: the panel's thread comes
  // into view (it opens below the document, often out of sight).
  const panelReveal = useRef<string | null>(null);
  const [reveal, setReveal] = useState<{ id: string; n: number } | null>(null);
  const [loadedActive, setLoadedActive] = useState<string | null | undefined>(
    undefined,
  );
  const draftKey = commentDraftKey(userId, pageId, rowId);
  const [stored] = useState(() => readCommentDrafts(draftKey));
  const [threads, setThreads] = useState<InlineThread[]>([]),
    [active, setActive] = useState<string | null>(null),
    [open, setOpen] = useState(false),
    [filter, setFilter] = useState("open");
  const [draft, setDraft] = useState<{
      anchor: CommentAnchor;
      threadId: string;
      messageId: string;
      color?: CommentColor;
      // Started with "New" in the panel: the form stays there (no margin).
      inPanel?: boolean;
    } | null>(null),
    [body, setBody] = useState(stored.body);
  const [bodyContent, setBodyContent] = useState<CommentNode | null>(stored.content || null);
  const [replyDrafts, setReplyDrafts] = useState<Record<string, ThreadReply>>(stored.replies);
  const [draftStorageFailed, setDraftStorageFailed] = useState(false);
  useEffect(() => {
    setDraftStorageFailed(
      !saveCommentDrafts(draftKey, body, replyDrafts, bodyContent),
    );
  }, [draftKey, body, replyDrafts, bodyContent]);
  function setReply(value: string, content?: CommentNode | null) {
    if (active)
      setReplyDrafts((prev) => ({
        ...prev,
        [active]: {
          id: prev[active]?.id || crypto.randomUUID(),
          body: value,
          content,
        },
      }));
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
  const mounted = useRef(true),
    inflight = useRef<AbortController | null>(null);
  const refresh = useCallback(
    async (force = false) => {
      if (inflight.current && !force) return;
      inflight.current?.abort();
      const controller = new AbortController();
      inflight.current = controller;
      const timeout = setTimeout(() => controller.abort(), 8000);
      try {
        const response = await fetch(
          threadsUrl(pageId, rowId, active),
          { cache: "no-store", signal: controller.signal },
        );
        const data = await response.json();
        if (!response.ok)
          throw new Error(
            serverMessage(data.error) || t("Kommentare konnten nicht geladen werden.", "Comments could not be loaded."),
          );
        if (mounted.current && inflight.current === controller) {
          setThreads(data);
          setLoadedActive(active);
        }
      } catch (e) {
        if (
          mounted.current &&
          inflight.current === controller &&
          !controller.signal.aborted
        ) {
          setThreads([]);
          setError((e as Error).message);
        }
      } finally {
        clearTimeout(timeout);
        if (inflight.current === controller) inflight.current = null;
      }
    },
    [pageId, rowId, active],
  );
  useEffect(() => {
    mounted.current = true;
    void refresh(true);
    const stop = watchThreads(pageId, rowId, (signalled) => void refresh(signalled));
    return () => {
      mounted.current = false;
      inflight.current?.abort();
      stop();
    };
  }, [refresh, pageId, rowId]);
  // The passages: in the margin the active one (or the new comment's
  // passage) is highlighted more strongly while its card is open; in the
  // panel while the panel shows its thread.
  useEffect(() => {
    if (!editor) return;
    if ((marginMode || popoverMode) && draft)
      setCommentHighlights(
        editor,
        [...threads, { id: draft.threadId, anchor: draft.anchor, resolved: 0, color: draft.color || null, messageCount: 0 } as InlineThread],
        draft.threadId,
      );
    else setCommentHighlights(editor, threads, marginMode || open || (popoverMode && floating) ? active : null);
  }, [editor, threads, active, open, marginMode, popoverMode, floating, draft]);
  useEffect(() => {
    const navigate = () => {
      const threadId = linkedThreadId(pageId, rowId);
      if (threadId) {
        linkedThread.current = threadId;
        scrolledThread.current = null;
        setActive(threadId);
        setFloating(false);
        setOpen(true);
        setDraft(null);
        setEditing(null);
        setError("");
      } else if (linkedThread.current) {
        linkedThread.current = null;
        setOpen(false);
        setActive(null);
      }
    };
    navigate();
    window.addEventListener("hashchange", navigate);
    return () => window.removeEventListener("hashchange", navigate);
  }, [pageId, rowId]);
  function range(t: { anchor: CommentAnchor }) {
    const binding = editor && editorCommentBinding(editor);
    return binding ? commentRange(binding, t.anchor, generation) : null;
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
  useEffect(() => {
    if (draftInPanel) setOpen(true);
  }, [draftInPanel]);
  const marginShown = marginThreads.length > 0 || !!marginDraft;
  const onMarginRef = useRef(onMargin);
  onMarginRef.current = onMargin;
  useEffect(() => {
    onMarginRef.current?.(marginShown);
  }, [marginShown]);
  useEffect(() => () => onMarginRef.current?.(false), []);
  const marginIds = marginThreads.map((thread) => thread.id).join(",");
  // A link to a thread (notifications, "Copy comment link"): its card in
  // the margin, or the panel scrolled to it.
  useEffect(() => {
    if (
      !active ||
      linkedThread.current !== active ||
      loadedActive !== active ||
      scrolledThread.current === active
    )
      return;
    if (marginMode && marginIds.split(",").includes(active)) {
      scrolledThread.current = active;
      setOpen(false);
      revealCard(active);
    } else if (popoverMode && popoverable(active)) {
      // No room for the margin: the thread opens at its passage.
      scrolledThread.current = active;
      setOpen(false);
      setFloating(true);
      const mark = editor?.view.dom.querySelector<HTMLElement>(commentMarkSelector(active));
      mark?.scrollIntoView({ block: "center", behavior: prefersReducedMotion() ? "auto" : "smooth" });
    } else if (!open) setOpen(true);
    else if (panel.current) {
      panel.current.scrollIntoView({ block: "start" });
      scrolledThread.current = active;
    }
  }, [open, active, loadedActive, marginMode, marginIds, popoverMode, threads]);
  useEffect(() => {
    if (!open || !active || panelReveal.current !== active || !panel.current) return;
    panelReveal.current = null;
    const box = panel.current.getBoundingClientRect();
    if (box.top < 0 || box.top > window.innerHeight - 160)
      panel.current.scrollIntoView({ block: "start", behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }, [open, active]);
  // The X and the panel button close the whole panel: list, thread and
  // new comment (its text stays as a draft, modules/comments/comment-drafts.ts).
  function close() {
    setOpen(false);
    setDraft(null);
    closeFloating();
    setHint(false);
  }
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
      setError(serverMessage((e as Error).message));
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
    void flushOpenDocuments().then(() => refresh(true), () => {});
  }
  const relocateRef = useRef(relocate);
  relocateRef.current = relocate;
  const beginRef = useRef(begin);
  beginRef.current = begin;
  const showRef = useRef((id: string) => void id);
  showRef.current = (id: string) => {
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
    panelReveal.current = id;
  };
  useEffect(() => {
    if (!editor) return;
    const create = () => beginRef.current(true),
      show = (event: Event) => showRef.current((event as CustomEvent<string>).detail),
      update = ({ transaction }: { transaction: Transaction }) => {
        setRevision((n) => n + 1);
        relocateRef.current(transaction);
      };
    const dom = editor.view.dom;
    dom.addEventListener(COMMENT_CREATE_EVENT, create);
    dom.addEventListener(COMMENT_OPEN_EVENT, show);
    editor.on("transaction", update);
    return () => {
      dom.removeEventListener(COMMENT_CREATE_EVENT, create);
      dom.removeEventListener(COMMENT_OPEN_EVENT, show);
      editor.off("transaction", update);
    };
  }, [editor]);
  // The hover preview (#450): a mouse resting on a highlight for a moment
  // shows its thread's preview below it; moving on to the preview keeps it,
  // leaving both (or scrolling, typing, Escape) closes it. Not for the
  // thread that is open already, and not for touch.
  const previewState = useRef({ active, floating, marginMode, draftId: draft?.threadId });
  previewState.current = { active, floating, marginMode, draftId: draft?.threadId };
  const previewTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const previewOver = useRef(false);
  const previewRef = useRef(preview);
  previewRef.current = preview;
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
  useEffect(() => {
    if (!editor) return;
    const dom = editor.view.dom;
    const shownOpen = (id: string) => {
      const now = previewState.current;
      return id === now.draftId || (id === now.active && (now.marginMode || now.floating));
    };
    const over = (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return;
      const mark = (event.target as Element | null)?.closest?.<HTMLElement>("[data-comment-thread]");
      const id = mark?.dataset.commentThread;
      if (!mark || !id || shownOpen(id)) return;
      if (previewRef.current?.id === id) {
        clearTimeout(previewTimer.current);
        return;
      }
      clearTimeout(previewTimer.current);
      const wait = previewRef.current ? 0 : PREVIEW_DELAY;
      previewTimer.current = setTimeout(() => {
        if (!mark.isConnected || shownOpen(id)) return;
        const r = mark.getBoundingClientRect();
        setPreview({ id, box: { left: r.left, top: r.top, right: r.right, bottom: r.bottom } });
      }, wait);
    };
    const out = (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return;
      const from = (event.target as Element | null)?.closest?.<HTMLElement>("[data-comment-thread]");
      if (!from) return;
      const to = (event.relatedTarget as Element | null)?.closest?.<HTMLElement>("[data-comment-thread]");
      // Within the same passage (its lines and pieces): nothing changes.
      if (to?.dataset.commentThread === from.dataset.commentThread) return;
      hidePreview(previewRef.current ? PREVIEW_GRACE : 0);
    };
    const gone = () => hidePreview();
    const key = (event: KeyboardEvent) => {
      if (!previewRef.current) return;
      if (event.key === "Escape") event.preventDefault();
      hidePreview();
    };
    dom.addEventListener("pointerover", over);
    dom.addEventListener("pointerout", out);
    window.addEventListener("scroll", gone, true);
    window.addEventListener("blur", gone);
    document.addEventListener("keydown", key, true);
    return () => {
      clearTimeout(previewTimer.current);
      dom.removeEventListener("pointerover", over);
      dom.removeEventListener("pointerout", out);
      window.removeEventListener("scroll", gone, true);
      window.removeEventListener("blur", gone);
      document.removeEventListener("keydown", key, true);
    };
  }, [editor, hidePreview]);
  const previewThread = preview ? threads.find((t) => t.id === preview.id) : undefined;
  const thread = threads.find((t) => t.id === active);
  async function act(action: string, data: Record<string, unknown>) {
    setBusy(true);
    setError("");
    try {
      await api("/api/command", {
        action,
        pageId,
        rowId,
        threadId: active,
        ...data,
      });
      await refresh(true);
      return true;
    } catch (e) {
      setError((e as Error).message);
      void refresh(true);
      return false;
    } finally {
      setBusy(false);
    }
  }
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
        setActive(draft.threadId);
        // Written in the popover: the thread goes on there.
        setFloating(popoverDraft);
        setDraft(null);
        setBody("");
        setBodyContent(null);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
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
        onColor={(color) => setDraft((d) => (d ? { ...d, color } : d))}
        onChange={(text, content) => {
          setBody(text);
          setBodyContent(content);
        }}
        onSubmit={() => void submitDraft()}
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
        if (ok && compact && action === "thread.resolve" && data.resolved) {
          setActive(null);
          setFloating(false);
        }
        return ok;
      }}
      editing={editing}
      setEditing={setEditing}
      reply={replyDrafts[shown.id]}
      onReply={setReply}
      onReplySent={() =>
        setReplyDrafts((prev) => ({
          ...prev,
          [shown.id]: { id: crypto.randomUUID(), body: "" },
        }))
      }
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
  // revision updates the availability of anchors when remote text changes.
  void revision;
  return (
    <>
      {/* One button, one panel (#314): the threads, and "New" in the
          panel for a comment on the selection. */}
      <div className="inline-comment-tools my-4">
        <button
          className="button compact"
          aria-expanded={open}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => (open ? close() : setOpen(true))}
        >
          <ChatCircle /> {t("Textkommentare (", "Text comments (")}{threads.filter((t) => !t.resolved).length})
        </button>
      </div>
      {open && (
        <section
          ref={panel}
          className="inline-comment-panel max-w-175 scroll-mt-18 rounded-md border border-border bg-surface p-4.5 phone-sheet:p-3"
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
            <p className="inline-comment-hint mx-0 mt-0 mb-3 rounded-[0.5rem] bg-hover px-3 py-2 text-secondary-text" role="status">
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
                    className="inline-thread-link block w-full border-t border-t-border p-3 text-left"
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
            showRef.current(previewThread.id);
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
