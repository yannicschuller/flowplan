"use client";
// Replying to a text comment in the comments panel on the right (#450,
// modules/comments/ui/comment-hub.tsx): the replies so far on request and the reply
// field of the threads (modules/editor-kit/ui/comment-composer.tsx, as in
// modules/comments/ui/inline-comment-thread.tsx), so the conversation goes on
// without scrolling to the passage. Loaded with the first text comment the
// panel shows, not with the page.
import { errorText } from "@/modules/platform/error-message";
import { useState } from "react";
import { ArrowCircleUp } from "@phosphor-icons/react";
import { commentReady, type CommentNode } from "@/modules/document-model/comment-content";
import type { InlineMessage, InlineThread } from "@/modules/document-model/inline-comment-types";
import { CommentBody } from "@/modules/editor-kit/ui/comment-body";
import { CommentComposer } from "@/modules/editor-kit/ui/comment-composer";
import { useT } from "@/modules/i18n/ui/i18n";
import { api, Avatar } from "@/modules/ui/ui/ui";
import { threadsUrl } from "./thread-feed";

export default function CommentHubReply({
  pageId,
  thread,
  onSent,
  author,
  compact = false,
}: {
  pageId: string;
  thread: InlineThread;
  // After a reply: the list loads the threads again (count, order).
  onSent: () => void | Promise<void>;
  // The signed-in person: their avatar stands before the field.
  author?: { id: string; name: string };
  compact?: boolean;
}) {
  const t = useT();
  const [body, setBody] = useState(""),
    [content, setContent] = useState<CommentNode | null>(null),
    [messageId, setMessageId] = useState(() => crypto.randomUUID()),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [replies, setReplies] = useState<InlineMessage[] | null>(null),
    [loading, setLoading] = useState(false),
    [replying, setReplying] = useState(false);
  const ready = !busy && commentReady(body, content);
  const sendLabel = t("Antwort senden", "Send reply");
  const count = Math.max(0, thread.messageCount - 1);
  async function loadReplies() {
    setLoading(true);
    setError("");
    try {
      const all = await api<InlineThread[]>(threadsUrl(pageId, undefined, thread.id));
      setReplies(all.find((x) => x.id === thread.id)?.messages.slice(1) || []);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  }
  return (
    <div className="mt-1.5 display-grid gap-1.5">
      {count > 0 &&
        (replies ? (
          <ul className="comment-hub-replies m-0 display-grid list-none gap-1.5 border-l border-l-border py-0 pr-0 pl-2.5" aria-label={t("Antworten", "Replies")}>
            {replies.map((m) => (
              <li key={m.id} className="flex items-start gap-1.5">
                <span className="mt-0.5 flex-none [&_.avatar]:size-5 [&_.avatar]:text-[0.5rem]">
                  <Avatar name={m.name} small />
                </span>
                <div className="min-w-0 flex-1">
                  <strong className="text-sm-plus">{m.name}</strong>
                  {m.deleted ? <p>{t("Kommentar gelöscht", "Comment deleted")}</p> : <CommentBody content={m.content} body={m.body} />}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <button type="button" className="text-button [justify-self:start]" aria-expanded={false} disabled={loading} onClick={async () => { await loadReplies(); }}>
            {count === 1 ? t("1 Antwort zeigen", "Show 1 reply") : t(`${count} Antworten zeigen`, `Show ${count} replies`)}
          </button>
        ))}
      {thread.resolved ? null : !replying ? (
        <button type="button" className="text-button comment-hub-reply-open" onClick={() => setReplying(true)}>
          {t("Antworten", "Reply")}
        </button>
      ) : (
        <form
          className="flex items-start gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (busy || !commentReady(body, content)) return;
            setBusy(true);
            setError("");
            try {
              await api("/api/command", { action: "thread.reply", pageId, threadId: thread.id, messageId, body, content });
              setBody("");
              setContent(null);
              setMessageId(crypto.randomUUID());
              setReplying(false);
              await onSent();
              if (replies) await loadReplies();
            } catch (err) {
              // The text stays in the field; the same id makes a retry safe.
              setError(errorText(err));
            } finally {
              setBusy(false);
            }
          }}
        >
          {author && (
            <span className="mt-1 flex-none [&_.avatar]:size-5 [&_.avatar]:text-[0.5rem]">
              <Avatar name={author.name} userId={author.id} small />
            </span>
          )}
          <CommentComposer
            key={thread.id}
            label={t("Antwort", "Reply||noun")}
            pageId={pageId}
            body={body}
            content={content}
            disabled={busy}
            autoFocus
            compact={compact}
            placeholder={compact ? t("Antworten …", "Reply …") : undefined}
            trailing={
              compact ? (
                <button
                  className="comment-send"
                  aria-label={sendLabel}
                  title={t("Senden (Enter) · neue Zeile mit Umschalt+Enter", "Send (Enter) · new line with Shift+Enter")}
                  disabled={!ready}
                >
                  <ArrowCircleUp weight="fill" />
                </button>
              ) : undefined
            }
            onChange={(text, next) => {
              setBody(text);
              setContent(next ?? null);
            }}
          />
          {!compact && (
            <button className="button primary compact" disabled={!ready}>
              {sendLabel}
            </button>
          )}
          <button type="button" className="text-button" onClick={() => setReplying(false)}>
            {t("Abbrechen", "Cancel")}
          </button>
        </form>
      )}
      {error && (
        <p className="inline-comment-error text-comment-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
