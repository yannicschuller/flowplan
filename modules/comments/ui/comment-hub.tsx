"use client";
import { errorText } from "@/modules/platform/error-message";
import { useT } from "@/modules/i18n/ui/i18n";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import { useCallback, useRef, useState } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { Bell, ChatCircle, Check, Funnel, LinkSimple, Quotes, X } from "@phosphor-icons/react";
import { api, Avatar } from "@/modules/ui/ui/ui";
import { Button, EmptyState } from "@/modules/ui/ui/ui-kit";
import { PageComment } from "./page-comment";
import { COMMENT_HOVER, CommentPill } from "./comment-pill";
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
import { MenuContent } from "@/modules/ui/ui/menu-sheet";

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
  onClose,
  following,
  onFollow,
  author,
  compact = true,
}: {
  pageId: string;
  // The signed-in person: their own page comments can be edited and deleted.
  userId?: string;
  comments: Comment[];
  textComments: boolean;
  canResolve: boolean;
  act: (b: Record<string, JsonValue | undefined>) => Promise<CommandAnswer>;
  time: (value: string) => string;
  // In the comments panel: its head (title, filter, bell, close) is the hub's.
  onClose?: () => void;
  // The page's bell: following it notifies about new comments.
  following?: boolean;
  onFollow?: (follow: boolean) => void;
  // The signed-in person: their avatar stands before the reply fields.
  author?: { id: string; name: string };
  // The comments above the text (#1332): replies in the compact composer.
  compact?: boolean;
}) {
  const t = useT();
  const hub = useRef<HTMLDivElement>(null);
  const [threads, setThreads] = useState<InlineThread[]>([]),
    [kinds, setKinds] = useState<ReadonlySet<"page" | "text">>(() => new Set(["page", "text"])),
    [statuses, setStatuses] = useState<ReadonlySet<"open" | "resolved">>(() => new Set(["open"])),
    // Whose comments: nobody chosen is everyone.
    [people, setPeople] = useState<ReadonlySet<string>>(() => new Set()),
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
  // "Reply" on a page comment: the panel's field for a new comment.
  const focusNewComment = () => {
    const host = hub.current?.closest(".comments-panel, .page-comments-inline");
    host?.querySelector<HTMLElement>("[data-new-comment] textarea, [data-new-comment] .comment-input")?.focus();
  };
  const copyLink = async (hash: string) => {
    const link = `${location.origin}${location.pathname}${hash}`;
    try {
      await navigator.clipboard.writeText(link);
    } catch {
      window.prompt(t("Link kopieren", "Copy link"), link);
    }
  };
  const authorOf = (item: Item) => item.kind === "page" ? item.comment : item.thread.messages[0];
  const authorKey = (item: Item) => {
    const author = authorOf(item);
    return author?.author_id || `guest:${author?.name || ""}`;
  };
  const everything: Item[] = [
    ...comments
      .filter((c) => !c.row_id)
      .map((c) => ({ kind: "page" as const, at: c.created_at, comment: c })),
    ...threads.map((t) => ({
      kind: "text" as const,
      at: t.created_at,
      thread: t,
    })),
  ];
  const items = everything
    .filter((item) => kinds.has(item.kind))
    .filter((item) => {
      const resolved = !!(item.kind === "page"
        ? item.comment.resolved
        : item.thread.resolved);
      return statuses.has(resolved ? "resolved" : "open");
    })
    .filter((item) => !people.size || people.has(authorKey(item)))
    .sort((a, b) => a.at.localeCompare(b.at));
  const authors = new Map<string, string>();
  for (const item of everything) {
    const name = authorOf(item)?.name;
    if (name) authors.set(authorKey(item), name);
  }
  const onlyOpen = statuses.size === 1 && statuses.has("open") && !people.size;
  const filtering = kinds.size !== 2 || statuses.size !== 1 || !statuses.has("open") || people.size > 0;
  const flip = <V,>(now: ReadonlySet<V>, value: V) => {
    const next = new Set(now);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    return next;
  };
  const keepOpen = (e: Event) => e.preventDefault();
  const tick = (on: boolean) => <span className="inline-flex size-3.5 flex-none">{on && <Check size={14} aria-hidden />}</span>;
  const filterMenu = (
    <Dropdown.Root modal={false}>
      <Dropdown.Trigger className="icon-button relative" aria-label={t("Kommentare filtern", "Filter comments")} title={t("Filtern", "Filter")}>
        <Funnel aria-hidden weight={filtering ? "fill" : "regular"} className={filtering ? "text-accent-strong" : undefined} />
      </Dropdown.Trigger>
      <Dropdown.Portal>
        <MenuContent className="dropdown w-68 max-h-[min(30rem,80vh)] overflow-y-auto" align="end" sideOffset={4} loop collisionPadding={safeCollisionPadding()}>
          <div role="presentation" className="px-2.5 pt-1.5 pb-1 text-xs font-semibold text-muted-foreground">{t("Art", "Type")}</div>
          {textComments && (
            <>
              <Dropdown.CheckboxItem className="dropdown-item" checked={kinds.has("page")} onCheckedChange={() => kinds.size > 1 || !kinds.has("page") ? setKinds((now) => flip(now, "page")) : undefined} onSelect={keepOpen}>
                {tick(kinds.has("page"))}
                {t("Seite", "Page")}
              </Dropdown.CheckboxItem>
              <Dropdown.CheckboxItem className="dropdown-item" checked={kinds.has("text")} onCheckedChange={() => kinds.size > 1 || !kinds.has("text") ? setKinds((now) => flip(now, "text")) : undefined} onSelect={keepOpen}>
                {tick(kinds.has("text"))}
                {t("Textstellen", "Passages")}
              </Dropdown.CheckboxItem>
            </>
          )}
          <Dropdown.Separator className="dropdown-separator" />
          <div role="presentation" className="px-2.5 pt-1.5 pb-1 text-xs font-semibold text-muted-foreground">{t("Status", "Status")}</div>
          <Dropdown.CheckboxItem className="dropdown-item" checked={statuses.has("open")} onCheckedChange={() => statuses.size > 1 || !statuses.has("open") ? setStatuses((now) => flip(now, "open")) : undefined} onSelect={keepOpen}>
            {tick(statuses.has("open"))}
            {t("Offen", "Open||status")}
          </Dropdown.CheckboxItem>
          <Dropdown.CheckboxItem className="dropdown-item" checked={statuses.has("resolved")} onCheckedChange={() => statuses.size > 1 || !statuses.has("resolved") ? setStatuses((now) => flip(now, "resolved")) : undefined} onSelect={keepOpen}>
            {tick(statuses.has("resolved"))}
            {t("Erledigt", "Resolved")}
          </Dropdown.CheckboxItem>
          <Dropdown.Separator className="dropdown-separator" />
          <div role="presentation" className="px-2.5 pt-1.5 pb-1 text-xs font-semibold text-muted-foreground">{t("Person", "Person")}</div>
          <Dropdown.CheckboxItem className="dropdown-item" checked={!people.size} onCheckedChange={() => setPeople(new Set())} onSelect={keepOpen}>
            {tick(!people.size)}
            {t("Alle", "Anyone")}
          </Dropdown.CheckboxItem>
          {[...authors].sort(([, a], [, b]) => a.localeCompare(b)).map(([key, name]) => (
            <Dropdown.CheckboxItem key={key} className="dropdown-item" checked={people.has(key)} onCheckedChange={() => setPeople((now) => flip(now, key))} onSelect={keepOpen}>
              {tick(people.has(key))}
              <span className="flex-none [&_.avatar]:size-5 [&_.avatar]:text-[0.5rem]">
                <Avatar name={name} userId={key.startsWith("guest:") ? undefined : key} small />
              </span>
              <span className="min-w-0 truncate">{name}</span>
            </Dropdown.CheckboxItem>
          ))}
        </MenuContent>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
  const bell = onFollow && following !== undefined && (
    <button
      type="button"
      className="icon-button"
      aria-pressed={following}
      aria-label={following ? t("Seite nicht mehr folgen", "Unfollow this page") : t("Seite folgen", "Follow this page")}
      title={following ? t("Seite nicht mehr folgen", "Unfollow this page") : t("Seite folgen", "Follow this page")}
      onClick={() => onFollow(!following)}
    >
      <Bell weight={following ? "fill" : "regular"} aria-hidden />
    </button>
  );
  return (
    <div className="comment-hub" ref={hub}>
      <div className="comment-hub-filters mb-2 flex items-center gap-0.5">
        <h3 className="m-0 mr-auto text-md-plus font-bold">{onClose ? t("Kommentare", "Comments") : null}</h3>
        {filterMenu}
        {bell}
        {onClose && (
          <button className="icon-button" aria-label={t("Kommentare schließen", "Close comments")} title={t("Kommentare schließen", "Close comments")} onClick={onClose}>
            <X aria-hidden />
          </button>
        )}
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
            hub={{
              onReply: focusNewComment,
              onResolve: canResolve
                ? () =>
                    act({
                      action: "comment.resolve",
                      pageId,
                      commentId: item.comment.id,
                      resolved: !item.comment.resolved,
                    })
                : undefined,
            }}
          />
        ) : (
          <div
            className={cn(COMMENT, COMMENT_HOVER, "comment-text", item.thread.resolved && "opacity-55")}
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
              </span>
              <CommentHubReply pageId={pageId} thread={item.thread} onSent={load} author={author} compact={compact} />
            </div>
            <CommentPill
              resolve={
                item.thread.canResolve
                  ? {
                      resolved: !!item.thread.resolved,
                      run: async () => {
                        await act({
                          action: "thread.resolve",
                          pageId,
                          threadId: item.thread.id,
                          version: item.thread.version,
                          resolved: !item.thread.resolved,
                        });
                        await load();
                      },
                    }
                  : undefined
              }
              more={
                <Dropdown.Item className="dropdown-item" onSelect={() => copyLink(pageLocationHash({ pageId, threadId: item.thread.id }))}>
                  <LinkSimple aria-hidden /> {t("Link kopieren", "Copy link")}
                </Dropdown.Item>
              }
            />
          </div>
        ),
      )}
      {!items.length && (
        <EmptyState
          size="sm"
          icon={<ChatCircle />}
          title={
            onlyOpen && (comments.length || threads.length)
              ? t("Keine offenen Kommentare.", "No open comments.")
              : t("Ein guter Austausch beginnt mit einem Kommentar.", "A good conversation starts with a comment.")
          }
          action={
            onlyOpen &&
            !!(comments.length || threads.length) && (
              <Button size="sm" onClick={() => setStatuses(new Set(["open", "resolved"]))}>
                {t("Alle anzeigen", "Show all")}
              </Button>
            )
          }
        />
      )}
    </div>
  );
}
