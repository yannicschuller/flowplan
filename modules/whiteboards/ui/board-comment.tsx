"use client";
// Comment pins on the whiteboard (#455, modules/whiteboards/whiteboard-comments.ts): the
// thread of a pin with the comment content of page comments (formatting,
// "@" for people and pages, links with previews, attachments – the
// composer of modules/editor-kit/ui/comment-composer.tsx, loaded when a pin opens),
// the pin's colour, the hover preview of a pin's badge, and the clean-up of
// attachments whose comments are gone.
//
// Authors edit and delete their own messages (pencil and bin beside the
// message, the composer in place, "· bearbeitet", a confirmation before
// deleting), as page comments do (modules/comments/ui/page-comment.tsx).
//
// Guests of edit links (no account) write plain text, as before; they
// share one identity per link, so they edit and delete nothing.
import { errorText } from "@/modules/platform/error-message";
import { displayDateTime } from "@/modules/shared/display-date";
import { lazy, Suspense, useEffectEvent, useRef, useState, type RefObject } from "react";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { Check, PencilSimple, Trash, X } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Avatar, Modal } from "@/modules/ui/ui/ui";
import { CommentBody } from "@/modules/editor-kit/ui/comment-body";
import { COMMENT_COLORS, type CommentColor } from "@/modules/document-model/comment-colors";
import { commentMentions, commentReady, plainCommentContent, type CommentNode } from "@/modules/document-model/comment-content";
import { placeCommentPopover, placeFixed, shortComment, type Box } from "@/modules/document-model/comment-popover-layout";
import {
  boardCommentColor,
  boardMentionKeys,
  boardMessageContent,
  boardMessageFiles,
  boardMessageText,
  mayChangeBoardMessage,
  storedBoardCommentColor,
  storedBoardMessage,
  withMentionTitles,
} from "@/modules/whiteboards/whiteboard-comments";
import type { WhiteboardItem, WhiteboardMessage } from "@/modules/whiteboards/whiteboard-model";

const CommentComposer = lazy(() => import("@/modules/editor-kit/ui/comment-composer").then((m) => ({ default: m.CommentComposer })));

// ---- titles of mentioned pages, for this reader ----

const titles = new Map<string, string | null>();
const asked = new Set<string>();
const titleListeners = new Set<() => void>();
function requestMentionTitles(pageId: string, wanted: string) {
  const list = wanted.split(",");
  list.forEach((k) => asked.add(`${pageId}|${k}`));
  fetch(`/api/whiteboards/${pageId}/comments?mentions=${encodeURIComponent(wanted)}`, { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : { titles: {} }))
    .then((data: { titles?: Record<string, string | null> }) => {
      for (const k of list) titles.set(`${pageId}|${k}`, data.titles?.[k] ?? null);
      titleListeners.forEach((l) => l());
    })
    .catch(() => list.forEach((k) => asked.delete(`${pageId}|${k}`)));
}
// `version` is only an input: it changes when a title arrives, so the compiler
// re-reads the module-level maps instead of caching on `pageId` and `keys`.
function unaskedKeys(pageId: string, keys: string[], _version: number) {
  return keys.filter((k) => !asked.has(`${pageId}|${k}`)).join(",");
}
function knownTitles(pageId: string, keys: string[], _version: number) {
  return Object.fromEntries(keys.map((k) => [k, titles.get(`${pageId}|${k}`)]));
}
function useMentionTitles(pageId: string, keys: string[], enabled: boolean) {
  const [version, bump] = useState(0);
  const wanted = unaskedKeys(pageId, keys, version);
  useSubscription(() => {
    const listener = () => bump((n) => n + 1);
    titleListeners.add(listener);
    if (enabled && wanted) requestMentionTitles(pageId, wanted);
    return () => {
      titleListeners.delete(listener);
    };
  }, [pageId, wanted, enabled]);
  return knownTitles(pageId, keys, version);
}

const shownContent = (m: WhiteboardMessage, known: Record<string, string | null | undefined>) => {
  const content = boardMessageContent(m);
  return content ? withMentionTitles(content, known) : null;
};

// ---- the colour of a pin ----

function PinColor({ value, onChange }: { value: CommentColor; onChange: (color: CommentColor) => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const labels = {
    gray: t("Grau", "Grey"),
    brown: t("Braun", "Brown"),
    orange: t("Orange", "Orange"),
    yellow: t("Gelb", "Yellow"),
    green: t("Grün", "Green"),
    blue: t("Blau", "Blue"),
    purple: t("Lila", "Purple"),
    pink: t("Pink", "Pink"),
    red: t("Rot", "Red"),
  } satisfies Record<CommentColor, string>;
  return (
    <span className="comment-color-picker inline-flex items-center gap-fixed-4 wb-comment-color">
      <button
        type="button"
        className="icon-button comment-color-toggle"
        aria-expanded={open}
        aria-label={t(`Farbe des Kommentars: ${labels[value]}`, `Comment colour: ${labels[value]}`)}
        title={t("Farbe des Kommentars", "Comment colour")}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="comment-color-swatch inline-block w-fixed-14 h-fixed-14 [background:var(--comment-swatch,_#f8d664)]" data-comment-color={value} aria-hidden />
      </button>
      {open && (
        <span
          role="radiogroup"
          aria-label={t("Farbe des Kommentars", "Comment colour")}
          className="comment-color-choices inline-flex flex-wrap gap-fixed-2"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              setOpen(false);
            }
          }}
        >
          {COMMENT_COLORS.map((color) => (
            <button
              key={color}
              type="button"
              role="radio"
              aria-checked={color === value}
              aria-label={labels[color]}
              title={labels[color]}
              className="comment-color-choice place-items-center w-fixed-26 h-fixed-26"
              onClick={() => {
                setOpen(false);
                if (color !== value) onChange(color);
              }}
            >
              <span className="comment-color-swatch inline-block w-fixed-14 h-fixed-14 [background:var(--comment-swatch,_#f8d664)]" data-comment-color={color} aria-hidden />
            </button>
          ))}
        </span>
      )}
    </span>
  );
}

// ---- the thread ----

export type BoardCommentActions = {
  // Adds a message; its id (null when nothing was added).
  send: (text: string, content: CommentNode | null) => string | null;
  // The author's own message changed or deleted; false when it was not.
  edit: (messageId: string, text: string, content: CommentNode | null) => boolean;
  removeMessage: (messageId: string) => boolean;
  resolve: () => void;
  remove: () => void;
  setColor: (color: CommentColor | undefined) => void;
  close: () => void;
  // Until the board's changes are on the server.
  flush: () => Promise<void>;
};

export function BoardCommentPopover({
  item,
  pageId,
  userId,
  editable,
  guest,
  anchor,
  bounds,
  actions,
}: {
  item: WhiteboardItem;
  pageId: string;
  // The signed-in person: their own messages can be edited and deleted.
  userId: string;
  editable: boolean;
  guest: boolean;
  // Where the pin is, in the board's box (pixels).
  anchor: { x: number; y: number };
  bounds: { width: number; height: number };
  actions: BoardCommentActions;
}) {
  const t = useT();
  const root = useRef<HTMLDivElement>(null);
  const [body, setBody] = useState("");
  const [content, setContent] = useState<CommentNode | null>(null);
  const [plain, setPlain] = useState("");
  const [error, setError] = useState("");
  // The own message being edited (its draft) and the one to delete.
  const [editing, setEditing] = useState<{ id: string; body: string; content: CommentNode | null } | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const messages = item.messages || [];
  const keys = boardMentionKeys(messages.map(boardMessageContent));
  const known = useMentionTitles(pageId, keys, !guest);
  // Beside the pin, inside the board: moved up when it grows (replies,
  // attachments) past the board's bottom.
  useLayoutSync(() => {
    const el = root.current;
    if (!el) return;
    const place = () => {
      const width = el.offsetWidth || 340,
        height = el.offsetHeight || 0;
      el.style.setProperty("--wb-comment-left", `${Math.round(Math.max(8, Math.min(anchor.x + 8, bounds.width - width - 8)))}px`);
      el.style.setProperty("--wb-comment-top", `${Math.round(Math.max(8, Math.min(anchor.y, bounds.height - height - 8)))}px`);
    };
    place();
    if (globalThis.ResizeObserver === undefined) return;
    const observer = new ResizeObserver(place);
    observer.observe(el);
    return () => observer.disconnect();
  }, [anchor.x, anchor.y, bounds.width, bounds.height]);
  const rich = editable && !guest;
  const label = messages.length ? t("Antworten", "Reply") : t("Kommentar schreiben", "Write a comment");
  // "@Name": that person hears of it once the board has it (after an edit:
  // only who was not mentioned before).
  async function notify(messageId: string, stored: CommentNode) {
    if (!commentMentions(stored).length) return;
    await actions.flush();
    fetch(`/api/whiteboards/${pageId}/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ notify: { item: item.id, message: messageId } }),
    }).then((response) => {
      if (!response.ok) console.warn("Whiteboard mention notification failed");
    }).catch(() => console.warn("Whiteboard mention notification failed"));
  }
  async function submit() {
    setError("");
    if (!rich) {
      if (!plain.trim()) return;
      actions.send(plain, null);
      setPlain("");
      return;
    }
    if (!commentReady(body, content)) return;
    let stored: { content: CommentNode; text: string } | null = null;
    try {
      stored = content ? storedBoardMessage(content) : null;
    } catch (e) {
      setError(errorText(e));
      return;
    }
    const files = stored?.content.attrs?.attachments || [];
    const text = stored?.text || body.trim() || files.map((f) => `📎 ${f.name}`).join(" ");
    const id = actions.send(text, stored?.content ?? null);
    setBody("");
    setContent(null);
    if (id && stored) await notify(id, stored.content);
  }
  async function saveEdit() {
    if (!editing || !commentReady(editing.body, editing.content)) return;
    setError("");
    let stored: { content: CommentNode; text: string };
    try {
      stored = storedBoardMessage(editing.content || plainCommentContent(editing.body));
    } catch (e) {
      setError(errorText(e));
      return;
    }
    const files = stored.content.attrs?.attachments || [];
    const text = stored.text || editing.body.trim() || files.map((f) => `📎 ${f.name}`).join(" ");
    if (!actions.edit(editing.id, text, stored.content)) return;
    const messageId = editing.id;
    setEditing(null);
    await notify(messageId, stored.content);
  }
  return (
    <div
      ref={root}
      className="wb-comment-popover"
      role="dialog"
      aria-label={t("Kommentar", "Comment||noun")}
      data-comment-color={boardCommentColor(item.commentColor)}
      onPointerDown={(e) => e.stopPropagation()}
      // Files dropped or pasted belong to the comment, not the board.
      onDrop={(e) => e.stopPropagation()}
      onDragOver={(e) => e.stopPropagation()}
      onPaste={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape" && !e.defaultPrevented) actions.close();
      }}
    >
      <div className="wb-comment-head">
        <strong>{item.resolved ? t("Erledigter Kommentar", "Resolved comment") : t("Kommentar", "Comment||noun")}</strong>
        {editable && !!messages.length && (
          <button type="button" onClick={actions.resolve}>
            {item.resolved ? t("Wieder öffnen", "Reopen") : t("Erledigt", "Resolve")}
          </button>
        )}
        {editable && (
          <button type="button" aria-label={t("Kommentar löschen", "Delete comment")} onClick={actions.remove}>
            <Trash size={14} />
          </button>
        )}
        <button type="button" aria-label={t("Kommentar schließen", "Close comment")} onClick={actions.close}>
          <X size={14} />
        </button>
      </div>
      <div className="wb-comment-thread">
        {messages.map((m) => {
          const mine = rich && mayChangeBoardMessage(m, userId);
          return (
            <div key={m.id} className={`wb-comment-message${m.deleted ? " deleted" : ""}`}>
              <span>
                <strong>{m.name}</strong>
                <small>
                  {displayDateTime(new Date(m.at))}
                  {m.edited && !m.deleted ? t(" · bearbeitet", " · edited") : ""}
                </small>
                {mine && editing?.id !== m.id && (
                  <span className="wb-comment-message-actions">
                    <button
                      type="button"
                      aria-label={t("Kommentar bearbeiten", "Edit comment")}
                      title={t("Kommentar bearbeiten", "Edit comment")}
                      onClick={() => {
                        setError("");
                        setEditing({ id: m.id, body: m.text || "", content: shownContent(m, known) ?? (m.text ? plainCommentContent(m.text) : null) });
                      }}
                    >
                      <PencilSimple size={13} />
                    </button>
                    <button
                      type="button"
                      aria-label={t("Kommentar löschen", "Delete comment")}
                      title={t("Kommentar löschen", "Delete comment")}
                      onClick={() => setDeleting(m.id)}
                    >
                      <Trash size={13} />
                    </button>
                  </span>
                )}
              </span>
              {m.deleted ? (
                <p className="muted">{t("Kommentar gelöscht", "Comment deleted")}</p>
              ) : editing?.id === m.id ? (
                <form
                  className="wb-comment-edit"
                  onSubmit={(e) => {
                    e.preventDefault();
                    saveEdit().catch((error: Error) => setError(error.message));
                  }}
                >
                  <Suspense fallback={<div className="comment-input wb-comment-loading" aria-busy="true" />}>
                    <CommentComposer
                      label={t("Kommentartext bearbeiten", "Edit comment text")}
                      pageId={pageId}
                      body={editing.body}
                      content={editing.content}
                      autoFocus
                      onChange={(text, next) => setEditing((d) => (d ? { ...d, body: text, content: next ?? null } : d))}
                    />
                  </Suspense>
                  <div className="inline-comment-actions">
                    <button className="button compact" disabled={!commentReady(editing.body, editing.content)}>
                      {t("Änderung speichern", "Save change")}
                    </button>
                    <button type="button" className="text-button" onClick={() => setEditing(null)}>
                      {t("Bearbeitung abbrechen", "Cancel editing")}
                    </button>
                  </div>
                </form>
              ) : (
                <CommentBody content={shownContent(m, known)} body={m.text || ""} />
              )}
            </div>
          );
        })}
      </div>
      {editing && error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <Modal sheet open={!!deleting} onClose={() => setDeleting(null)} title={t("Kommentar löschen", "Delete comment")}>
        <p>
          {t(
            "Der Kommentar wird entfernt. Angehängte Dateien, die sonst nirgends verwendet werden, kommen in den Papierkorb.",
            "The comment is removed. Attached files that are not used anywhere else go to the trash.",
          )}
        </p>
        <button
          className="button danger"
          onClick={() => {
            if (deleting) actions.removeMessage(deleting);
            setDeleting(null);
          }}
        >
          {t("Kommentar endgültig löschen", "Delete comment permanently")}
        </button>
      </Modal>
      {editable && !editing && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit().catch((error: Error) => setError(error.message));
          }}
        >
          {rich ? (
            <Suspense fallback={<div className="comment-input wb-comment-loading" aria-busy="true" />}>
              <CommentComposer
                label={label}
                pageId={pageId}
                body={body}
                content={content}
                autoFocus
                onChange={(text, next) => {
                  setBody(text);
                  setContent(next ?? null);
                }}
              />
            </Suspense>
          ) : (
            <textarea
              name="message"
              aria-label={label}
              placeholder={messages.length ? t("Antworten …", "Reply …") : t("Kommentar schreiben …", "Write a comment …")}
              value={plain}
              autoFocus
              onChange={(e) => setPlain(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  e.currentTarget.form?.requestSubmit();
                }
              }}
            />
          )}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <div className="wb-comment-actions">
            <PinColor value={boardCommentColor(item.commentColor)} onChange={(c) => actions.setColor(storedBoardCommentColor(c))} />
            <button className="button primary compact" disabled={rich ? !commentReady(body, content) : !plain.trim()}>
              {t("Senden", "Send")}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

// ---- the hover preview of a pin's badge ----

function Preview({
  item,
  pageId,
  guest,
  anchor,
  onOpen,
  onEnter,
  onLeave,
}: {
  item: WhiteboardItem;
  pageId: string;
  guest: boolean;
  anchor: Box;
  onOpen: () => void;
  onEnter: () => void;
  onLeave: () => void;
}) {
  const t = useT();
  const root = useRef<HTMLButtonElement>(null);
  const messages = item.messages || [];
  const first = messages[0];
  const keys = first ? boardMentionKeys([boardMessageContent(first)]) : [];
  const known = useMentionTitles(pageId, keys, !guest);
  useLayoutSync(() => {
    const el = root.current;
    if (!el) return;
    const vv = window.visualViewport;
    const top = vv?.offsetTop ?? 0;
    const p = placeCommentPopover({
      passage: anchor,
      size: { width: el.offsetWidth, height: el.offsetHeight },
      viewport: { left: 0, top, right: vv?.width ?? window.innerWidth, bottom: top + (vv?.height ?? window.innerHeight) },
      gap: 6,
      beside: false,
    });
    el.dataset.side = p.side;
    placeFixed(el, p.left, p.top);
    el.toggleAttribute("data-placed", true);
  }, [anchor]);
  const replies = Math.max(0, messages.length - 1);
  return (
    <button
      ref={root}
      type="button"
      className="comment-preview wb-comment-preview"
      data-comment-color={boardCommentColor(item.commentColor)}
      tabIndex={-1}
      aria-label={t(`Kommentar von ${first?.name || "?"} öffnen`, `Open comment by ${first?.name || "?"}`)}
      onPointerEnter={onEnter}
      onPointerLeave={onLeave}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onOpen}
    >
      <span className="comment-preview-author flex items-center gap-fixed-6 min-w-[0]">
        <Avatar name={first?.name || "?"} small />
        <strong>{first?.name || t("Unbekannt", "Unknown")}</strong>
        {!!item.resolved && (
          <span className="comment-preview-resolved inline-flex items-center gap-fixed-3 ml-auto p-[0_theme(--spacing-fixed-6)] rounded-control [font-size:var(--text-sm)] whitespace-nowrap">
            <Check size={12} /> {t("Erledigt", "Resolved")}
          </span>
        )}
      </span>
      <span className="comment-preview-text [display:-webkit-box] [line-clamp:3]">{first?.deleted ? t("Kommentar gelöscht", "Comment deleted") : first ? shortComment(boardMessageText(first, known)) : ""}</span>
      <small className="comment-preview-replies text-muted-foreground">
        {replies === 0 ? t("Keine Antworten", "No replies") : replies === 1 ? t("1 Antwort", "1 reply") : t(`${replies} Antworten`, `${replies} replies`)}
      </small>
    </button>
  );
}

// The preview shows after a moment over a pin with a mouse (not while its
// thread is open); leaving the pin and the card, a press or the wheel hide
// it. A click on the card opens the thread.
export function BoardCommentHover({
  svg,
  byId,
  pageId,
  guest,
  openId,
  onOpen,
}: {
  svg: RefObject<SVGSVGElement | null>;
  byId: Map<string, WhiteboardItem>;
  pageId: string;
  guest: boolean;
  openId: string | null;
  onOpen: (id: string) => void;
}) {
  const [hover, setHover] = useState<{ id: string; anchor: Box } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isComment = useEffectEvent((id: string) => byId.get(id)?.type === "comment");
  const clear = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  useSubscription(() => {
    const el = svg.current;
    const over = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || e.buttons) return;
      const g = e.target instanceof Element ? e.target.closest("[data-item]") : null;
      const id = g?.getAttribute("data-item") || "";
      if (!g || !isComment(id)) return;
      clear();
      timer.current = setTimeout(() => {
        const r = g.getBoundingClientRect();
        setHover({ id, anchor: { left: r.left, top: r.top, right: r.right, bottom: r.bottom } });
      }, 350);
    };
    const out = (e: PointerEvent) => {
      const g = e.target instanceof Element ? e.target.closest("[data-item]") : null;
      if (!g || (e.relatedTarget instanceof Node && g.contains(e.relatedTarget))) return;
      clear();
      timer.current = setTimeout(() => setHover(null), 200);
    };
    const hide = () => {
      clear();
      setHover(null);
    };
    el?.addEventListener("pointerover", over);
    el?.addEventListener("pointerout", out);
    el?.addEventListener("pointerdown", hide);
    el?.addEventListener("wheel", hide, { passive: true });
    return () => {
      clear();
      el?.removeEventListener("pointerover", over);
      el?.removeEventListener("pointerout", out);
      el?.removeEventListener("pointerdown", hide);
      el?.removeEventListener("wheel", hide);
    };
  }, [svg]);
  const item = hover ? byId.get(hover.id) : undefined;
  if (!hover || !item || item.type !== "comment" || !item.messages?.length || openId === item.id) return null;
  return (
    <Preview
      item={item}
      pageId={pageId}
      guest={guest}
      anchor={hover.anchor}
      onEnter={clear}
      onLeave={() => {
        clear();
        timer.current = setTimeout(() => setHover(null), 200);
      }}
      onOpen={() => {
        setHover(null);
        onOpen(item.id);
      }}
    />
  );
}

// Attachments of comments that are gone from the board (a pin or message
// deleted – here or by someone else): once the board is saved, the server
// moves those this person uploaded to the file trash when nothing else uses
// them (modules/whiteboards/whiteboard-comments-server.ts). Only files of own messages.
export function useCommentFileCleanup({
  items,
  pageId,
  userId,
  enabled,
  flush,
}: {
  items: WhiteboardItem[];
  pageId: string;
  userId: string;
  enabled: boolean;
  flush: () => Promise<void>;
}) {
  const own = (() => {
    const files = new Set<string>();
    for (const item of items)
      if (item.type === "comment")
        for (const id of boardMessageFiles((item.messages || []).filter((m) => m.author === userId))) files.add(id);
    return files;
  })();
  const previous = useRef<Set<string> | null>(null);
  const pending = useRef(new Set<string>());
  const flushBoard = useEffectEvent(flush);
  useSubscription(() => {
    const before = previous.current;
    previous.current = own;
    if (enabled && before) {
      for (const id of before) if (!own.has(id)) pending.current.add(id);
      // Back again (undo): nothing to do.
      for (const id of own) pending.current.delete(id);
    }
    const timer = enabled && before && pending.current.size ? setTimeout(() => {
      const files = [...pending.current];
      pending.current.clear();
      if (!files.length) return;
      flushBoard().then(() => fetch(`/api/whiteboards/${pageId}/comments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ trash: files.slice(0, 100) }),
      })).then((response) => {
        if (!response.ok) console.warn("Whiteboard attachment cleanup failed");
      }).catch(() => console.warn("Whiteboard attachment cleanup failed"));
    }, 3000) : undefined;
    return () => clearTimeout(timer);
  }, [own, enabled, pageId]);
}
