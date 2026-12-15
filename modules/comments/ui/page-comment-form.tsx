"use client";
// The form for a new page or record comment (#450): the same composer as
// text comments – formatting, "@" for people and pages, attachments and
// link previews – instead of the plain text field. Loaded once the field
// (modules/comments/ui/page-comment-field.tsx) is used, not with the page or the
// record (it brings the editor).
//
// The comment shows at once and the field empties; a refusal brings the
// draft back. A double submit of the same draft posts it once.
import { useState } from "react";
import { CommentComposer } from "@/modules/editor-kit/ui/comment-composer";
import { useT } from "@/modules/i18n/ui/i18n";
import type { Dropped } from "@/modules/files/dropped-files";
import { commentReady, commentSendScope, plainCommentContent, type CommentNode } from "@/modules/document-model/comment-content";
import { draftKey, draftSent, keyed } from "@/modules/platform/idempotency-key";
import type { CommandAnswer } from "@/modules/shared/command-answer";
import type { JsonValue } from "@/modules/shared/json-value";

export default function PageCommentForm({
  pageId,
  rowId,
  act,
  submitLabel,
  initialText = "",
  initialFiles,
  extra,
}: {
  pageId: string;
  rowId?: string;
  act: (body: Record<string, JsonValue | undefined>) => Promise<CommandAnswer>;
  submitLabel?: string;
  // What was typed, dropped or pasted into the field before.
  initialText?: string;
  initialFiles?: Dropped;
  // More fields of the command: "Antwort an Anfragende" (#1093) sends
  // `kind: "external_reply"`.
  extra?: Record<string, JsonValue | undefined>;
}) {
  const t = useT();
  const [draft, setDraft] = useState<{ body: string; content: CommentNode | null }>({ body: initialText, content: null });
  const ready = commentReady(draft.body, draft.content);
  return (
    <form
      className="page-comment-form [.row-detail_.settings-section_&]:block"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!ready) return;
        const sent = draft;
        const scope = `${commentSendScope(pageId, rowId)}${extra?.kind ? `:${String(extra.kind)}` : ""}`;
        const content = sent.content || plainCommentContent(sent.body);
        setDraft({ body: "", content: null });
        const result = await act(
          keyed(
            { action: "comment.create", pageId, ...(!!rowId && { rowId }), ...extra, body: sent.body, content },
            draftKey(scope, JSON.stringify(content)),
          ),
        );
        if (result) draftSent(scope);
        else setDraft((now) => (commentReady(now.body, now.content) ? now : sent));
      }}
    >
      <CommentComposer
        label={t("Kommentar", "Comment||noun")}
        pageId={pageId}
        rowId={rowId}
        body={draft.body}
        content={draft.content}
        onChange={(body, content) => setDraft({ body, content })}
        autoFocus
        initialFiles={initialFiles}
      />
      <button className="button primary compact mt-1" disabled={!ready}>
        {submitLabel || t("Kommentieren", "Comment")}
      </button>
    </form>
  );
}
