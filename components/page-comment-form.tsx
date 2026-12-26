"use client";
// The form for a new page or record comment (#450): the same composer as
// text comments – formatting, "@" for people and pages, attachments and
// link previews – instead of the plain text field. Loaded once the field
// (components/page-comment-field.tsx) is used, not with the page or the
// record (it brings the editor).
//
// The comment shows at once and the field empties; a refusal brings the
// draft back. A double submit of the same draft posts it once.
//
// `compact` (#1332, the page's comments above the text): the one-line
// composer with the send button at its end; Enter sends.
import { useState } from "react";
import type { Editor } from "@tiptap/react";
import { PaperPlaneRight } from "@phosphor-icons/react";
import { CommentComposer } from "./comment-composer";
import { useT } from "./i18n";
import type { Dropped } from "@/lib/dropped-files";
import { commentReady, plainCommentContent, type CommentNode } from "@/lib/comment-content";
import { draftKey, draftSent, keyed } from "@/lib/idempotency-key";

export default function PageCommentForm({
  pageId,
  rowId,
  act,
  label,
  submitLabel,
  initialText = "",
  initialFiles,
  extra,
  compact = false,
  placeholder,
  unseen = false,
  onReady,
}: {
  pageId: string;
  rowId?: string;
  act: (body: Record<string, unknown>) => Promise<unknown>;
  label?: string;
  submitLabel?: string;
  // What was typed, dropped or pasted into the field before.
  initialText?: string;
  initialFiles?: Dropped;
  // More fields of the command: "Antwort an Anfragende" (#1093) sends
  // `kind: "external_reply"`.
  extra?: Record<string, unknown>;
  compact?: boolean;
  placeholder?: string;
  // Still behind the plain field, which has the cursor, until `onReady`
  // took its text and the cursor (components/page-comment-field.tsx).
  unseen?: boolean;
  onReady?: (editor: Editor) => void;
}) {
  const t = useT();
  const [draft, setDraft] = useState<{ body: string; content: CommentNode | null }>({ body: initialText, content: null });
  const ready = commentReady(draft.body, draft.content);
  const sendLabel = submitLabel || t("Kommentieren", "Comment");
  return (
    <form
      className={`page-comment-form${compact ? " compact" : ""}${unseen ? " unseen" : ""}`}
      onSubmit={async (e) => {
        e.preventDefault();
        if (!ready) return;
        const sent = draft;
        const scope = `comment:${rowId || pageId}${extra?.kind ? `:${String(extra.kind)}` : ""}`;
        const content = sent.content || plainCommentContent(sent.body);
        setDraft({ body: "", content: null });
        const result = await act(
          keyed(
            { action: "comment.create", pageId, ...(rowId ? { rowId } : {}), ...extra, body: sent.body, content },
            draftKey(scope, JSON.stringify(content)),
          ),
        );
        if (result) draftSent(scope);
        else setDraft((now) => (commentReady(now.body, now.content) ? now : sent));
      }}
    >
      <CommentComposer
        label={label || t("Kommentar", "Comment||noun")}
        pageId={pageId}
        rowId={rowId}
        body={draft.body}
        content={draft.content}
        onChange={(body, content) => setDraft({ body, content })}
        autoFocus={!unseen}
        onReady={onReady}
        initialFiles={initialFiles}
        compact={compact}
        placeholder={placeholder}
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
      {!compact && (
        <button className="button primary compact" disabled={!ready}>
          {sendLabel}
        </button>
      )}
    </form>
  );
}
