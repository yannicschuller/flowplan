"use client";
// The page's comments above its text (#1282, "Seitenkommentare: über dem
// Text", lib/page-layout-prefs.ts): below the properties, over the width of
// the text. With few open comments the section starts open; with many it is
// one compact line ("5 comments") until it is opened. A comment's
// notification and the speech bubble open it and bring it into view
// (`reveal`).
//
// Only the page's own open comments show (#1332, commentsAboveText): a text
// comment stays beside its passage in the margin. All threads, the filters
// and resolved discussions come on request, from the toggle in the
// section's head or the page's speech bubble (the panel's list,
// components/comment-hub.tsx). Writing is
// the compact composer: one line beside the avatar, Enter sends. Without
// open comments the section shows nothing; "Kommentar hinzufügen" in the
// page's header (components/page-chrome.tsx, `compose`) opens the composer
// with the cursor in it.
import { useEffect, useId, useRef, useState } from "react";
import { CaretRight, ChatCircle, SlidersHorizontal } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { CommentHub } from "./comment-hub";
import { PageComment } from "./page-comment";
import { PageCommentField } from "./page-comment-field";
import { Avatar } from "./ui";
import { addCommentInHeader, commentsAboveText, pageCommentsStartOpen } from "@/lib/page-layout-prefs";
import { prefersReducedMotion } from "@/lib/motion";
import type { Comment } from "@/lib/types";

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
  // The signed-in person, for the avatar beside the composer.
  userName: string;
  act: (body: Record<string, unknown>) => Promise<unknown>;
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
  const seen = useRef(revealed ? -1 : reveal);
  useEffect(() => {
    if (reveal === seen.current) return;
    // The speech bubble (also the menu, the palette, the shortcut) opens
    // the overview of every discussion (#1332); a comment's notification
    // only the page's comments.
    if (seen.current !== -1) setAll(true);
    seen.current = reveal;
    setExpanded(true);
    // After the list has rendered.
    requestAnimationFrame(() =>
      section.current?.scrollIntoView({ block: "start", behavior: prefersReducedMotion() ? "auto" : "smooth" }),
    );
  }, [reveal]);
  const composed = useRef(compose);
  useEffect(() => {
    if (compose === composed.current) return;
    composed.current = compose;
    setExpanded(true);
    setWriting((n) => n + 1);
  }, [compose]);
  // Nothing to show and the header offers "Kommentar hinzufügen".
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
          className="related-pages-toggle"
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
          <span className="related-pages-label">{label}</span>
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
      <div id={bodyId} className="page-comments-inline-body" hidden={!expanded}>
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
            <div className="page-comment-compose">
              <Avatar name={userName} userId={userId} small />
              <PageCommentField
                key={writing}
                pageId={pageId}
                act={act}
                compact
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
