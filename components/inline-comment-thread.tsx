"use client";
// One text comment thread (#314) – its messages, reactions, edits, the
// reply and "resolve" – and the form of a new comment. Shared by the panel
// below the document and the cards in the margin beside it (#387,
// components/comment-margin.tsx); the state (drafts, the open edit, the
// requests) stays in components/inline-comments.tsx. Loaded with the first
// thread or new comment, not with the document.
import { formatDateTime } from "@/lib/clock";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowCounterClockwise, Check, Link, PaperPlaneRight, PencilSimple, Smiley, Trash } from "@phosphor-icons/react";
import { blockColorLabels } from "@/lib/block-colors";
import { COMMENT_COLORS, commentColorOf, DEFAULT_COMMENT_COLOR, type CommentColor } from "@/lib/comment-colors";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { pageLocationHash } from "@/lib/page-location";
import { commentReady, type CommentNode } from "@/lib/comment-content";
import { sqlTimestampToIso } from "@/lib/date-values";
import type { InlineMessage, InlineThread } from "@/lib/inline-comment-types";
import { CopyButton } from "./confirm-button";
import { CommentComposer, CommentBody } from "./comment-composer";
import { CommentQuote } from "./comment-quote";
import { relativeTime } from "./home/format";
import { useLocale, useT } from "./i18n";
import { focusKeys, tabStop } from "./choice-keys";
import { Avatar } from "./ui";

export type ThreadEditing = { message: InlineMessage; body: string; content?: CommentNode | null };
export type ThreadReply = { id: string; body: string; content?: CommentNode | null };

export type ThreadProps = {
  thread: InlineThread;
  pageId: string;
  rowId?: string;
  userId: string;
  busy: boolean;
  act: (action: string, data: Record<string, unknown>) => Promise<boolean>;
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

// As the page's comments write it; the whole date on pointing at it.
function SentAt({ at }: { at: string }) {
  const locale = useLocale();
  const iso = sqlTimestampToIso(at);
  return (
    <time dateTime={iso} title={formatDateTime(new Date(iso), LOCALE_TAG)}>
      {relativeTime(at, Date.now(), locale)}
    </time>
  );
}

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
  useEffect(() => {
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
        <CopyButton
          className="text-button"
          icon={<Link />}
          value={() => `${location.origin}/${pageLocationHash({ pageId, rowId, threadId: thread.id })}`}
          done={t("Link kopiert", "Link copied")}
          title={compact ? t("Kommentarlink kopieren", "Copy comment link") : undefined}
        >
          {t("Kommentarlink kopieren", "Copy comment link")}
        </CopyButton>
        {!compact && (
          <button className="text-button" disabled={!passage} onClick={onGoToText}>
            {t("Zur Textstelle", "Go to passage")}
          </button>
        )}
        {!compact && !passage && <span className="muted">{t("Textstelle nicht mehr verfügbar", "Passage no longer available")}</span>}
        {thread.canResolve && (
          <button
            className="button compact"
            disabled={busy}
            onClick={() =>
              void act("thread.resolve", {
                version: thread.version,
                resolved: !thread.resolved,
              })
            }
          >
            {thread.resolved ? <ArrowCounterClockwise /> : <Check />}
            {thread.resolved ? t("Wieder öffnen", "Reopen") : t("Als erledigt markieren", "Mark as resolved")}
          </button>
        )}
        {/* The highlight's colour (#450): who may resolve may recolour. */}
        {thread.canResolve && (
          <CommentColorPicker
            value={commentColorOf(thread.color)}
            disabled={busy}
            onChange={(color) => void act("thread.color", { color: color === DEFAULT_COMMENT_COLOR ? null : color })}
          />
        )}
      </div>
      {thread.messages.map((m) => (
        <article className="inline-comment-message" key={m.id}>
          <Avatar name={m.name} small />
          <div>
            <strong>{m.name}</strong>
            <small>
              <SentAt at={m.created_at} />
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
                <button className="button" disabled={busy || !commentReady(editing.body, editing.content)}>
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
                    aria-label={r.count === 1 ? t(`${r.emoji} 1 Reaktion`, `${r.emoji} 1 reaction`) : t(`${r.emoji} ${r.count} Reaktionen`, `${r.emoji} ${r.count} reactions`)}
                    key={r.emoji}
                    disabled={busy}
                    onClick={() =>
                      void act("thread.react", {
                        messageId: m.id,
                        emoji: r.emoji,
                        active: !r.mine,
                      })
                    }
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
          className="text-button inline-comment-reply-open"
          onClick={() => setReplying(true)}
        >
          {t("Antworten", "Reply")}
        </button>
      ) : (
        <form
          className={compact ? "inline-comment-reply compact" : undefined}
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
                  if ((e.target as Element).closest?.("input, textarea, [contenteditable='true']")) return;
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
            send={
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
  color = DEFAULT_COMMENT_COLOR,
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
  color?: CommentColor;
  onColor?: (color: CommentColor) => void;
  onChange: (body: string, content: CommentNode | null) => void;
  onSubmit: () => void;
  onCancel: () => void;
}) {
  const t = useT();
  return (
    <form
      className="inline-comment-new"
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
        <button type="button" className="button" disabled={busy} onClick={onCancel}>
          {t("Abbrechen", "Cancel")}
        </button>
        <button className="button primary" disabled={busy || !commentReady(body, content)}>
          {t("Kommentar senden", "Send comment")}
        </button>
        {onColor && <CommentColorPicker value={color} disabled={busy} onChange={onColor} />}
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
// text background colours (lib/comment-colors.ts) as a row of choices.
export function CommentColorPicker({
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
    <span className="comment-color-picker">
      <button
        type="button"
        className="icon-button comment-color-toggle"
        aria-expanded={open}
        aria-label={t(`Farbe der Markierung: ${labels[value]}`, `Highlight colour: ${labels[value]}`)}
        title={t("Farbe der Markierung", "Highlight colour")}
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="comment-color-swatch" data-comment-color={value} aria-hidden />
      </button>
      {open && (
        <span
          role="radiogroup"
          aria-label={t("Farbe der Markierung", "Highlight colour")}
          className="comment-color-choices"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              setOpen(false);
            } else focusKeys(e);
          }}
        >
          {COMMENT_COLORS.map((color, i) => (
            <button
              key={color}
              type="button"
              role="radio"
              aria-checked={color === value}
              tabIndex={tabStop(i, COMMENT_COLORS.indexOf(value))}
              aria-label={labels[color]}
              title={labels[color]}
              className="comment-color-choice"
              disabled={disabled}
              onClick={() => {
                setOpen(false);
                if (color !== value) onChange(color);
              }}
            >
              <span className="comment-color-swatch" data-comment-color={color} aria-hidden />
            </button>
          ))}
        </span>
      )}
    </span>
  );
}
