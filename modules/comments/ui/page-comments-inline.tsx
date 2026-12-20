"use client";
// The page's comments above its text (#1282, "Seitenkommentare: über dem
// Text", modules/shared/page-layout-prefs.ts): below the properties, over the width of
// the text. With few open comments the section starts open; with many it is
// one compact line ("5 comments") until it is opened. A comment's
// notification and the speech bubble open it and bring it into view
// (`reveal`).
//
// Only the page's own open comments show (#1332, commentsAboveText): a text
// comment stays beside its passage in the margin. All threads, the filters
// and resolved discussions come on request, from the toggle in the
// section's head or the page's speech bubble (the panel's list,
// modules/comments/ui/comment-hub.tsx). Writing is
// the compact composer: one line beside the avatar, Enter sends. Without
// open comments the section shows nothing; "Kommentar hinzufügen" in the
// page's header (modules/documents/ui/page-chrome.tsx, `compose`) opens the composer
// with the cursor in it.
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { useId, useRef, useState } from "react";
import { CaretRight, ChatCircle, SlidersHorizontal } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { CommentHub } from "./comment-hub";
import { PageComment } from "./page-comment";
import { PageCommentField } from "./page-comment-field";
import { addCommentInHeader, commentsAboveText, pageCommentsStartOpen } from "@/modules/shared/page-layout-prefs";
import { prefersReducedMotion } from "@/modules/ui/motion";
import type { Comment } from "@/modules/shared/types";
import type { CommandAnswer } from "@/modules/shared/command-answer";
import type { JsonValue } from "@/modules/shared/json-value";

export function PageCommentsInline({
  pageId,
  comments,
  textComments,
  canResolve,
  userId,
  userName,
  act,
  time,
  reveal,
  revealed,
  compose,
  headerAction,
}: {
  pageId: string;
  comments: Comment[];
  // A document: "Alle Kommentare" lists its text comments too.
  textComments: boolean;
  canResolve: boolean;
  userId: string;
  userName: string;
  act: (body: Record<string, JsonValue | undefined>) => Promise<CommandAnswer>;
  time: (value: string) => string;
  // Counts up each time the section is asked into view.
  reveal: number;
  // Opened from a comment's notification: open from the start.
  revealed: boolean;
  // Counts up each time "Kommentar hinzufügen" in the header is used.
  compose: number;
  // The page's header shows "Kommentar hinzufügen" (not in the compact
  // header, #1078): then the section is empty until it is used.
  headerAction: boolean;
}) {
  const t = useT();
  const bodyId = useId();
  const section = useRef<HTMLElement>(null);
  const shown = commentsAboveText(comments);
  const openCount = shown.length;
  // Open or closed by the count until the person (or a reveal) decides: the
  // comments can arrive after the first render (a cached copy of the page
  // first, then the server's), and the count of the first render must not
  // stick.
  const [chosen, setExpanded] = useState<boolean | null>(null);
  const expanded = chosen ?? pageCommentsStartOpen(openCount, revealed);
  // "Alle Kommentare": the panel's list with filters, text comments and
  // resolved ones.
  const [all, setAll] = useState(false);
  // The composer opened right away (a number, so each use focuses it anew).
  const [writing, setWriting] = useState(0);
  const composer = useRef<HTMLDivElement>(null);
  useLayoutSync(() => {
    if (writing) composer.current?.querySelector<HTMLElement>("textarea, [contenteditable='true']")?.focus();
  }, [writing]);
  // A reveal opens the section (also one from the start, `revealed`) …
  const [seen, setSeen] = useState(revealed ? -1 : reveal);
  if (reveal !== seen) {
    setSeen(reveal);
    if (seen !== -1) setAll(true);
    setExpanded(true);
  }
  // … and brings it into view after the list has rendered.
  const [mounted] = useState(() => ({ reveal, revealed }));
  useSubscription(() => {
    if (reveal === mounted.reveal && !mounted.revealed) return () => {};
    const frame = requestAnimationFrame(() =>
      section.current?.scrollIntoView({ block: "start", behavior: prefersReducedMotion() ? "auto" : "smooth" }),
    );
    return () => cancelAnimationFrame(frame);
  }, [reveal, mounted]);
  const [composed, setComposed] = useState(compose);
  if (compose !== composed) {
    setComposed(compose);
    setExpanded(true);
    setWriting((n) => n + 1);
  }
  if (!expanded && addCommentInHeader(openCount, headerAction)) return null;
  const heading = t("Kommentare", "Comments");
  const label = expanded
    ? heading
    : openCount === 0
      ? t("Kommentar schreiben", "Add a comment")
      : openCount === 1
        ? t("1 Kommentar", "1 comment")
        : t(`${openCount} Kommentare`, `${openCount} comments`);
  const allLabel = t("Alle Kommentare und Filter", "All comments and filters");
  return (
    <section ref={section} className={`page-comments-inline${expanded ? "" : " collapsed"}`} aria-label={heading}>
      <h3>
        <button
          type="button"
          className="related-pages-toggle flex items-center gap-fixed-6 max-w-full -ml-fixed-6 whitespace-nowrap"
          aria-expanded={expanded}
          aria-controls={bodyId}
          onClick={() => {
            // "Add a comment": one click, and the cursor is in the field.
            if (!expanded && openCount === 0) setWriting((n) => n + 1);
            setExpanded(!expanded);
          }}
        >
          <CaretRight size={13} weight="bold" className="page-properties-caret" aria-hidden />
          <ChatCircle size={15} aria-hidden />
          <span className="related-pages-label font-medium">{label}</span>
          {expanded && openCount > 0 && <span className="related-pages-count">· {openCount}</span>}
        </button>
        {expanded && (
          <button
            type="button"
            className={`icon-button page-comments-all${all ? " active" : ""}`}
            aria-pressed={all}
            aria-label={allLabel}
            title={allLabel}
            onClick={() => setAll(!all)}
          >
            <SlidersHorizontal size={15} aria-hidden />
          </button>
        )}
      </h3>
      <div id={bodyId} className="mt-2.5" hidden={!expanded}>
        {/* Loaded only while open: "all" asks for the text comments. */}
        {expanded && (
          <>
            {all ? (
              <CommentHub
                pageId={pageId}
                comments={comments}
                textComments={textComments}
                canResolve={canResolve}
                userId={userId}
                act={act}
                time={time}
                compact
              />
            ) : (
              shown.map((comment) => (
                <PageComment key={comment.id} comment={comment} pageId={pageId} userId={userId} act={act} time={time(comment.created_at)}>
                  {canResolve && (
                    <button
                      className="text-button"
                      onClick={() => act({ action: "comment.resolve", pageId, commentId: comment.id, resolved: true })}
                    >
                      {t("Als erledigt markieren", "Mark as resolved")}
                    </button>
                  )}
                </PageComment>
              ))
            )}
            <div ref={composer} className="mt-1 min-w-0">
              <PageCommentField
                pageId={pageId}
                act={act}
                author={{ id: userId, name: userName }}
                autoStart={writing > 0}
                placeholder={t("Kommentar hinzufügen …", "Add a comment …")}
              />
            </div>
          </>
        )}
      </div>
    </section>
  );
}
