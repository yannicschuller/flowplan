"use client";
// The page's comments above its text (#1282, "Seitenkommentare: über dem
// Text", modules/shared/page-layout-prefs.ts): below the properties, over the width of
// the text, with the same list, filters, composer, replies, reactions,
// editing and deleting as the panel on the right (modules/comments/ui/comment-hub.tsx).
// With few open comments the section starts open; with none or many it is
// one compact line ("Add a comment", "5 comments") until it is opened. A
// comment's notification and the speech bubble open it and bring it into
// view (`reveal`).
import { useId, useRef, useState } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";
import { CaretRight, ChatCircle } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { CommentHub } from "./comment-hub";
import { PageCommentField } from "./page-comment-field";
import { pageCommentsStartOpen } from "@/modules/shared/page-layout-prefs";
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
  act,
  time,
  reveal,
  revealed,
}: {
  pageId: string;
  comments: Comment[];
  // A document: its text comments are listed too.
  textComments: boolean;
  canResolve: boolean;
  userId: string;
  act: (body: Record<string, JsonValue | undefined>) => Promise<CommandAnswer>;
  time: (value: string) => string;
  // Counts up each time the section is asked into view.
  reveal: number;
  // Opened from a comment's notification: open from the start.
  revealed: boolean;
}) {
  const t = useT();
  const bodyId = useId();
  const section = useRef<HTMLElement>(null);
  const openCount = comments.filter((c) => !c.row_id && !c.resolved).length;
  // Open or closed by the count until the person (or a reveal) decides: the
  // comments can arrive after the first render (a cached copy of the page
  // first, then the server's), and the count of the first render must not
  // stick.
  const [chosen, setExpanded] = useState<boolean | null>(null);
  const expanded = chosen ?? pageCommentsStartOpen(openCount, revealed);
  // A reveal opens the section (also one from the start, `revealed`) …
  const [seen, setSeen] = useState(revealed ? -1 : reveal);
  if (reveal !== seen) {
    setSeen(reveal);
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
  const heading = t("Kommentare", "Comments");
  const label = expanded
    ? heading
    : openCount === 0
      ? t("Kommentar schreiben", "Add a comment")
      : openCount === 1
        ? t("1 Kommentar", "1 comment")
        : t(`${openCount} Kommentare`, `${openCount} comments`);
  return (
    <section ref={section} className={`page-comments-inline${expanded ? "" : " collapsed"}`} aria-label={heading}>
      <h3>
        <button
          type="button"
          className="related-pages-toggle flex items-center gap-fixed-6 max-w-full -ml-fixed-6 whitespace-nowrap"
          aria-expanded={expanded}
          aria-controls={bodyId}
          onClick={() => setExpanded(!expanded)}
        >
          <CaretRight size={13} weight="bold" className="page-properties-caret" aria-hidden />
          <ChatCircle size={15} aria-hidden />
          <span className="related-pages-label font-medium">{label}</span>
          {expanded && openCount > 0 && <span className="related-pages-count">· {openCount}</span>}
        </button>
      </h3>
      <div id={bodyId} className="mt-2.5" hidden={!expanded}>
        {/* Loaded only while open: the list asks for the text comments. */}
        {expanded && (
          <>
            <CommentHub
              pageId={pageId}
              comments={comments}
              textComments={textComments}
              canResolve={canResolve}
              userId={userId}
              act={act}
              time={time}
            />
            <PageCommentField pageId={pageId} act={act} placeholder={t("Schreibe einen Kommentar …", "Write a comment …")} />
          </>
        )}
      </div>
    </section>
  );
}
