"use client";
// One text comment thread (#314) – its messages, reactions, edits, the
// reply and "resolve" – and the form of a new comment. Shared by the panel
// below the document and the cards in the margin beside it (#387,
// modules/comments/ui/comment-margin.tsx); the state (drafts, the open edit, the
// requests) stays in modules/comments/ui/inline-comments.tsx. Loaded with the first
// thread or new comment, not with the document.
import { formatDateTime } from "@/modules/ui/clock";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { useRef, useState, type FormEvent } from "react";
import { ArrowCounterClockwise, Check, Link, PaperPlaneRight, PencilSimple, Smiley, Trash } from "@phosphor-icons/react";
import { blockColorLabels } from "@/modules/document-model/block-colors";
import { COMMENT_COLORS, commentColorOf, type CommentColor } from "@/modules/document-model/comment-colors";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { pageLocationHash } from "@/modules/ui/page-location";
import { commentReady, type CommentNode } from "@/modules/document-model/comment-content";
import type { InlineMessage, InlineThread } from "@/modules/document-model/inline-comment-types";
import { CommentBody } from "@/modules/editor-kit/ui/comment-body";
import { CommentComposer } from "@/modules/editor-kit/ui/comment-composer";
import { CommentQuote } from "./comment-quote";
import { useT } from "@/modules/i18n/ui/i18n";
import { Avatar } from "@/modules/ui/ui/ui";
import { cn } from "@/modules/ui/cn";
import { COMMENT_MAIN } from "./comment-parts";
import type { JsonValue } from "@/modules/shared/json-value";

export type ThreadEditing = { message: InlineMessage; body: string; content?: CommentNode | null };
export type ThreadReply = { id: string; body: string; content?: CommentNode | null };

type ThreadProps = {
  thread: InlineThread;
  pageId: string;
  rowId?: string;
  userId: string;
  busy: boolean;
  act: (action: string, data: Record<string, JsonValue | undefined>) => Promise<boolean>;
  editing: ThreadEditing | null;
  setEditing: (editing: ThreadEditing | null) => void;
  reply?: ThreadReply;
  onReply: (body: string, content?: CommentNode | null) => void;
  onReplySent: () => void;
  onReact: (messageId: string) => void;
  onDelete: (message: InlineMessage) => void;
  onError: (message: string) => void;
  // Whether the passage is still in the document.
  passage: boolean;
  onGoToText: () => void;
  // The panel: back to the list.
  onBack?: () => void;
  // The margin and the popover: the passage is right beside the card – no
  // quote, no "go to passage", no way back to a list; the reply in the
  // compact composer behind "Antworten" (#1332), Enter sends.
  compact?: boolean;
};

export default function InlineCommentThread({
  thread,
  pageId,
  rowId,
  userId,
  busy,
  act,
  editing,
  setEditing,
  reply,
  onReply,
  onReplySent,
  onReact,
  onDelete,
  onError,
  passage,
  onGoToText,
  onBack,
  compact = false,
}: ThreadProps) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const replyBody = reply?.body || "";
  const ready = !busy && commentReady(replyBody, reply?.content);
  const sendLabel = t("Antwort senden", "Send reply");
  // The margin and the popover (#1332): the reply field opens with
  // "Antworten", as in the comments panel – open at once only for a
  // draft that is still there. Closed, the focus goes back to the button,
  // so it stays in the card.
  const [replyingTo, setReplyingTo] = useState<string | null>(() => (replyBody ? thread.id : null));
  const replying = replyingTo === thread.id;
  const setReplying = (open: boolean) => setReplyingTo(open ? thread.id : null);
  const replyButton = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  const closeReply = () => {
    refocus.current = true;
    setReplying(false);
  };
  useLayoutSync(() => {
    if (replying || !refocus.current) return;
    refocus.current = false;
    replyButton.current?.focus();
  }, [replying]);
  return (
    <>
      {onBack && (
        <button className="text-button" onClick={onBack}>
          {t("← Alle Textkommentare", "← All text comments")}
        </button>
      )}
      {!compact && (
        <blockquote data-comment-color={commentColorOf(thread.color)}>
          <CommentQuote quote={thread.anchor.quote} />
        </blockquote>
      )}
      <div className="inline-comment-actions">
        <button
          className="text-button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(`${location.origin}/${pageLocationHash({ pageId, rowId, threadId: thread.id })}`);
              setCopied(true);
              setTimeout(() => setCopied(false), 2500);
            } catch {
              onError(t("Der Link konnte nicht kopiert werden. Bitte erlaube den Zugriff auf die Zwischenablage.", "The link could not be copied. Please allow access to the clipboard."));
            }
          }}
        >
          <Link /> {copied ? t("Link kopiert", "Link copied") : t("Kommentarlink kopieren", "Copy comment link")}
        </button>
        {!compact && (
          <button className="text-button" disabled={!passage} onClick={onGoToText}>
            {t("Zur Textstelle", "Go to passage")}
          </button>
        )}
        {!compact && !passage && <span className="muted">{t("Textstelle nicht mehr verfügbar", "Passage no longer available")}</span>}
        {thread.canResolve && (
          <button
            className={cn("button compact", compact && "text-sm-plus")}
            disabled={busy}
            onClick={async () => {
              await act("thread.resolve", {
                version: thread.version,
                resolved: !thread.resolved,
              });
            }}
          >
            {thread.resolved ? <ArrowCounterClockwise /> : <Check />}
            {thread.resolved ? t("Wieder öffnen", "Reopen") : t("Thread erledigen", "Resolve thread")}
          </button>
        )}
        {/* The highlight's colour (#450): who may resolve may recolour. */}
        {thread.canResolve && (
          <CommentColorPicker
            value={commentColorOf(thread.color)}
            disabled={busy}
            onChange={async (color) => { await act("thread.color", { color }); }}
          />
        )}
      </div>
      {thread.messages.map((m) => (
        <article className={cn("inline-comment-message flex border-t border-t-border", compact ? "gap-2 py-2.5" : "gap-2.5 py-4")} key={m.id}>
          <Avatar name={m.name} small />
          <div className={COMMENT_MAIN}>
            <strong>{m.name}</strong>
            <small>
              {formatDateTime(new Date(m.created_at.replace(" ", "T") + "Z"), LOCALE_TAG)}
              {m.edited_at && !m.deleted ? t(" · bearbeitet", " · edited") : ""}
              {m.author_id === null ? t(" · importiert", " · imported") : ""}
            </small>
            {editing?.message.id === m.id ? (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (busy || !commentReady(editing.body, editing.content)) return;
                  if (
                    await act("thread.edit", {
                      messageId: m.id,
                      version: editing.message.version,
                      body: editing.body,
                      content: editing.content,
                    })
                  )
                    setEditing(null);
                }}
              >
                <CommentComposer
                  key={m.id}
                  label={t("Kommentartext bearbeiten", "Edit comment text")}
                  pageId={pageId}
                  rowId={rowId}
                  body={editing.body}
                  content={editing.content}
                  disabled={busy}
                  autoFocus
                  onChange={(body, content) => setEditing({ ...editing, body, content })}
                />
                <button className={cn("button", compact && "mt-0.5")} disabled={busy || !commentReady(editing.body, editing.content)}>
                  {t("Änderung speichern", "Save change")}
                </button>
                <button type="button" className="text-button" onClick={() => setEditing(null)}>
                  {t("Bearbeitung abbrechen", "Cancel editing")}
                </button>
              </form>
            ) : m.deleted ? (
              <p>{t("Kommentar gelöscht", "Comment deleted")}</p>
            ) : (
              <CommentBody content={m.content} body={m.body} />
            )}
            {!m.deleted && (
              <div className="inline-comment-actions">
                {m.reactions.map((r) => (
                  <button
                    className="reaction-button"
                    aria-pressed={r.mine}
                    title={r.names.join(", ")}
                    aria-label={t(`${r.emoji} ${r.count} Reaktionen`, `${r.emoji} ${r.count} reactions`)}
                    key={r.emoji}
                    disabled={busy}
                    onClick={async () => {
                      await act("thread.react", {
                        messageId: m.id,
                        emoji: r.emoji,
                        active: !r.mine,
                      });
                    }}
                  >
                    {r.emoji} {r.count}
                  </button>
                ))}
                <button className="icon-button" aria-label={t("Emoji-Reaktion hinzufügen", "Add emoji reaction")} disabled={busy} onClick={() => onReact(m.id)}>
                  <Smiley />
                </button>
                {m.author_id === userId && (
                  <>
                    <button
                      className="icon-button"
                      aria-label={t("Kommentar bearbeiten", "Edit comment")}
                      disabled={busy}
                      onClick={() => setEditing({ message: m, body: m.body, content: m.content })}
                    >
                      <PencilSimple />
                    </button>
                    <button className="icon-button" aria-label={t("Kommentar löschen", "Delete comment")} disabled={busy} onClick={() => onDelete(m)}>
                      <Trash />
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </article>
      ))}
      {thread.resolved ? (
        <p className="muted">{t("Dieser Thread ist erledigt.", "This thread is resolved.")}</p>
      ) : compact && !replying ? (
        <button
          ref={replyButton}
          type="button"
          className="text-button mt-1"
          onClick={() => setReplying(true)}
        >
          {t("Antworten", "Reply")}
        </button>
      ) : (
        <form
          className={compact ? "compact mt-1 display-grid gap-0.5 [&_.comment-composer]:m-0 [&>.text-button]:justify-self-start" : undefined}
          // Escape closes the compact reply field (the card stays open; a
          // second Escape closes it). In the text the composer says so
          // (onEscape: ProseMirror marks every Escape as handled, and an
          // open list of people or emoji takes it first); its own inputs
          // (link, mention search) close themselves; here only the
          // buttons, such as "Abbrechen" or send.
          data-own-escape={compact ? "" : undefined}
          onKeyDown={
            compact
              ? (e) => {
                  if (e.key !== "Escape" || e.defaultPrevented || e.nativeEvent.isComposing) return;
                  if (e.target instanceof Element && e.target.closest("input, textarea, [contenteditable='true']")) return;
                  e.preventDefault();
                  e.stopPropagation();
                  closeReply();
                }
              : undefined
          }
          onSubmit={async (e) => {
            e.preventDefault();
            if (busy || !commentReady(replyBody, reply?.content)) return;
            if (
              await act("thread.reply", {
                messageId: reply?.id,
                body: replyBody,
                content: reply?.content,
              })
            ) {
              onReplySent();
              if (compact) closeReply();
            }
          }}
        >
          <CommentComposer
            key={thread.id}
            label={t("Antwort", "Reply||noun")}
            pageId={pageId}
            rowId={rowId}
            body={replyBody}
            content={reply?.content}
            disabled={busy}
            onChange={onReply}
            autoFocus={compact}
            compact={compact}
            onEscape={compact ? closeReply : undefined}
            placeholder={compact ? t("Antworten …", "Reply …") : undefined}
            trailing={
              compact ? (
                <button
                  className="comment-send"
                  aria-label={sendLabel}
                  title={t("Senden (Enter) · neue Zeile mit Umschalt+Enter", "Send (Enter) · new line with Shift+Enter")}
                  disabled={!ready}
                >
                  <PaperPlaneRight weight="fill" />
                </button>
              ) : undefined
            }
          />
          {compact ? (
            <button type="button" className="text-button" onClick={closeReply}>
              {t("Abbrechen", "Cancel")}
            </button>
          ) : (
            <button className="button primary" disabled={!ready}>
              {sendLabel}
            </button>
          )}
        </form>
      )}
    </>
  );
}

// A new comment on a passage: the quote (not in the margin, where the
// passage is beside it), the text and send / cancel.
export function InlineCommentDraft({
  quote,
  pageId,
  rowId,
  body,
  content,
  busy,
  compact = false,
  color,
  onColor,
  onChange,
  onSubmit,
  onCancel,
}: {
  quote: string;
  pageId: string;
  rowId?: string;
  body: string;
  content: CommentNode | null;
  busy: boolean;
  compact?: boolean;
  // The highlight colour the new thread gets (#450).
  color: CommentColor;
  onColor: (color: CommentColor) => void;
  onChange: (body: string, content: CommentNode | null) => void;
  onSubmit: () => void;
  onCancel: () => void;
}) {
  const t = useT();
  return (
    <form
      className={cn("inline-comment-new", compact ? "m-0 p-0" : "mb-1 border-b border-b-border pb-3")}
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      {!compact && (
        <blockquote>
          <CommentQuote quote={quote} />
        </blockquote>
      )}
      <CommentComposer
        label={t("Kommentar zur Textstelle", "Comment on the passage")}
        pageId={pageId}
        rowId={rowId}
        body={body}
        content={content}
        autoFocus
        disabled={busy}
        onChange={(text, next) => onChange(text, next ?? null)}
      />
      <div className="inline-comment-actions">
        <button className="button primary" disabled={busy || !commentReady(body, content)}>
          {t("Kommentar senden", "Send comment")}
        </button>
        <button type="button" className="button" disabled={busy} onClick={onCancel}>
          {t("Abbrechen", "Cancel")}
        </button>
        <CommentColorPicker value={color} disabled={busy} onChange={onColor} />
      </div>
      {!compact && (
        <p className="muted">
          {t("Die markierte Textstelle wird beim Speichern erneut geprüft. Bei Änderungen bleibt dein Entwurf erhalten.", "The marked passage is checked again when saving. If it changed, your draft is kept.")}
        </p>
      )}
    </form>
  );
}

// The highlight colour of a thread (#450): a swatch that opens the nine
// text background colours (modules/document-model/comment-colors.ts) as a row of choices.
function CommentColorPicker({
  value,
  disabled,
  onChange,
}: {
  value: CommentColor;
  disabled?: boolean;
  onChange: (color: CommentColor) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const labels = blockColorLabels(t);
  return (
    <span className="comment-color-picker inline-flex items-center gap-fixed-4">
      <button
        type="button"
        className="icon-button comment-color-toggle"
        aria-expanded={open}
        aria-label={t(`Farbe der Markierung: ${labels[value]}`, `Highlight colour: ${labels[value]}`)}
        title={t("Farbe der Markierung", "Highlight colour")}
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="comment-color-swatch inline-block w-fixed-14 h-fixed-14 bg-comment-swatch" data-comment-color={value} aria-hidden />
      </button>
      {open && (
        <span
          role="radiogroup"
          aria-label={t("Farbe der Markierung", "Highlight colour")}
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
              disabled={disabled}
              onClick={() => {
                setOpen(false);
                if (color !== value) onChange(color);
              }}
            >
              <span className="comment-color-swatch inline-block w-fixed-14 h-fixed-14 bg-comment-swatch" data-comment-color={color} aria-hidden />
            </button>
          ))}
        </span>
      )}
    </span>
  );
}
