"use client";
import { errorText } from "@/modules/platform/error-message";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { useCallback, useRef, useState } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { ChatCircle, Quotes } from "@phosphor-icons/react";
import { api, Avatar } from "@/modules/ui/ui/ui";
import { PageComment } from "./page-comment";
import { CommentQuote } from "./comment-quote";
import { pageLocationHash } from "@/modules/ui/page-location";
import type { Comment } from "@/modules/shared/types";
import type { InlineThread } from "@/modules/document-model/inline-comment-types";
import { threadsUrl, watchThreads } from "./thread-feed";
import { commentColorOf } from "@/modules/document-model/comment-colors";
import { cn } from "@/modules/ui/cn";
import { COMMENT, COMMENT_MAIN } from "./comment-parts";
import dynamic from "@/modules/ui/ui/lazy-view";
import { loadView } from "@/modules/ui/ui/view-fallback";
import type { CommandAnswer } from "@/modules/shared/command-answer";
import type { JsonValue } from "@/modules/shared/json-value";

// The replies and the reply field of a text comment (#450): loaded with the
// first text comment shown here.
const CommentHubReply = dynamic(() => loadView(() => import("./comment-hub-reply")), { ssr: false });

type Item =
  | { kind: "page"; at: string; comment: Comment }
  | { kind: "text"; at: string; thread: InlineThread };

// Page comments, guest comments and text comments in one list with shared
// filters. Text comments open their thread at the marked text.
export function CommentHub({
  pageId,
  comments,
  textComments,
  canResolve,
  userId,
  act,
  time,
}: {
  pageId: string;
  // The signed-in person: their own page comments can be edited and deleted.
  userId?: string;
  comments: Comment[];
  textComments: boolean;
  canResolve: boolean;
  act: (b: Record<string, JsonValue | undefined>) => Promise<CommandAnswer>;
  time: (value: string) => string;
}) {
  const t = useT();
  const [threads, setThreads] = useState<InlineThread[]>([]),
    [kind, setKind] = useState<"all" | "page" | "text">("all"),
    [status, setStatus] = useState<"open" | "resolved" | "all">("open"),
    [error, setError] = useState("");
  const [threadsFor, setThreadsFor] = useState({ pageId, textComments });
  if (threadsFor.pageId !== pageId || threadsFor.textComments !== textComments) {
    setThreadsFor({ pageId, textComments });
    if (!textComments) setThreads([]);
  }
  const threadLoads = useRef({ issued: 0, applied: 0, source: "" });
  const load = useCallback(() => {
    const source = `${pageId}:${textComments}`;
    const loads = threadLoads.current;
    if (loads.source !== source) Object.assign(loads, { source, applied: loads.issued });
    const run = ++loads.issued;
    const current = () => loads.source === source && run > loads.applied;
    if (!textComments) return Promise.resolve();
    return api<InlineThread[]>(threadsUrl(pageId))
      .then((list) => {
        if (!current()) return;
        loads.applied = run;
        setThreads(list);
        setError("");
      })
      .catch((e) => {
        if (current()) setError(errorText(e));
      });
  }, [pageId, textComments]);
  useAbortableTask(load, { onError: (e) => setError(e.message) });
  useSubscription(() => (textComments ? watchThreads(pageId, undefined, async () => { await load(); }) : () => {}), [load, pageId, textComments]);
  const items: Item[] = [
    ...comments
      .filter((c) => !c.row_id)
      .map((c) => ({ kind: "page" as const, at: c.created_at, comment: c })),
    ...threads.map((t) => ({
      kind: "text" as const,
      at: t.created_at,
      thread: t,
    })),
  ]
    .filter((item) => kind === "all" || item.kind === kind)
    .filter((item) => {
      const resolved = !!(item.kind === "page"
        ? item.comment.resolved
        : item.thread.resolved);
      return status === "all" || resolved === (status === "resolved");
    })
    .sort((a, b) => a.at.localeCompare(b.at));
  const open = {
    page: comments.filter((c) => !c.row_id && !c.resolved).length,
    text: threads.filter((t) => !t.resolved).length,
  };
  return (
    <div className="comment-hub">
      <div className="comment-hub-filters mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div role="group" aria-label={t("Art der Kommentare", "Kind of comments")} className="flex flex-wrap gap-1">
          {(
            [
              ["all", t(`Alle (${open.page + open.text})`, `All (${open.page + open.text})`)],
              ["page", t(`Seite (${open.page})`, `Page (${open.page})`)],
              ["text", t(`Textstellen (${open.text})`, `Passages (${open.text})`)],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              className={cn(
                "chip rounded-control border border-border bg-transparent px-2.5 py-0.75 text-sm text-secondary-text",
                kind === value && "border-transparent [background:var(--blue-light)] text-primary",
              )}
              aria-pressed={kind === value}
              onClick={() => setKind(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <Select
          aria-label={t("Status der Kommentare", "Status of comments")}
          value={status}
          onChange={(e) => { const value = e.target.value; if (value === "open" || value === "resolved" || value === "all") setStatus(value); }}
        >
          <option value="open">{t("Offen", "Open||status")}</option>
          <option value="resolved">{t("Erledigt", "Resolved")}</option>
          <option value="all">{t("Alle", "All")}</option>
        </Select>
      </div>
      {error && (
        <p className="inline-comment-error text-comment-error" role="alert">
          {error}
        </p>
      )}
      {items.map((item) =>
        item.kind === "page" ? (
          <PageComment
            key={item.comment.id}
            comment={item.comment}
            pageId={pageId}
            userId={userId}
            act={act}
            time={time(item.comment.created_at)}
          >
            {canResolve && (
              <button
                className="text-button"
                onClick={() =>
                  act({
                    action: "comment.resolve",
                    pageId,
                    commentId: item.comment.id,
                    resolved: !item.comment.resolved,
                  })
                }
              >
                {item.comment.resolved
                  ? t("Wieder öffnen", "Reopen")
                  : t("Als erledigt markieren", "Mark as resolved")}
              </button>
            )}
          </PageComment>
        ) : (
          <div
            className={cn(COMMENT, "comment-text", item.thread.resolved && "opacity-55")}
            key={item.thread.id}
            aria-label={t(`Textkommentar zu „${item.thread.anchor.quote.slice(0, 60)}“`, `Text comment on “${item.thread.anchor.quote.slice(0, 60)}”`)}
            role="group"
          >
            <Avatar name={item.thread.messages[0]?.name || "?"} small />
            <div className={COMMENT_MAIN}>
              <strong>{item.thread.messages[0]?.name || t("Unbekannt", "Unknown")}</strong>
              <small>{time(item.thread.created_at)}</small>
              <blockquote data-comment-color={commentColorOf(item.thread.color)} className="[&:not([data-comment-color=yellow])]:border-l-comment-line">
                <Quotes size={12} />{" "}
                <CommentQuote quote={item.thread.anchor.quote} />
              </blockquote>
              <p>
                {item.thread.messages[0]?.body}
                {!!item.thread.messages[0]?.attachmentCount && (
                  <span className="text-sm text-secondary-text"> 📎 {item.thread.messages[0].attachmentCount}</span>
                )}
              </p>
              <span className="no-select flex flex-wrap gap-x-3 gap-y-1">
                <a
                  className="text-button"
                  href={pageLocationHash({ pageId, threadId: item.thread.id })}
                >
                  {item.thread.messageCount === 2
                    ? t("1 Antwort · Zur Textstelle", "1 reply · Go to passage")
                    : item.thread.messageCount > 2
                      ? t(`${item.thread.messageCount - 1} Antworten · Zur Textstelle`, `${item.thread.messageCount - 1} replies · Go to passage`)
                      : t("Zur Textstelle", "Go to passage")}
                </a>
                {item.thread.canResolve && (
                  <button
                    className="text-button"
                    onClick={async () => {
                      await act({
                        action: "thread.resolve",
                        pageId,
                        threadId: item.thread.id,
                        version: item.thread.version,
                        resolved: !item.thread.resolved,
                      });
                      await load();
                    }}
                  >
                    {item.thread.resolved
                      ? t("Wieder öffnen", "Reopen")
                      : t("Als erledigt markieren", "Mark as resolved")}
                  </button>
                )}
              </span>
              <CommentHubReply pageId={pageId} thread={item.thread} onSent={load} />
            </div>
          </div>
        ),
      )}
      {!items.length && (
        <div className="empty-state text-center items-center small">
          <ChatCircle size={30} />
          <p>
            {status === "open" && (comments.length || threads.length)
              ? t("Keine offenen Kommentare.", "No open comments.")
              : t("Ein guter Austausch beginnt mit einem Kommentar.", "A good conversation starts with a comment.")}
          </p>
        </div>
      )}
    </div>
  );
}
