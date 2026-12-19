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
import { ArrowCircleUp } from "@phosphor-icons/react";
import { Avatar } from "@/modules/ui/ui/ui";
import { CommentComposer, type FieldTakeOver } from "@/modules/editor-kit/ui/comment-composer";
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
  author,
  placeholder,
  takeOver,
}: {
  // Typed into the plain field while this loaded: the composer takes it over.
  takeOver?: FieldTakeOver;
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
  // The signed-in person: their avatar stands before the compact field.
  author?: { id: string; name: string };
  // The grey text of the empty compact field.
  placeholder?: string;
}) {
  const t = useT();
  const [draft, setDraft] = useState<{ body: string; content: CommentNode | null }>({ body: initialText, content: null });
  const ready = commentReady(draft.body, draft.content);
  // A comment of its own (not the e-mail reply to a requester): the compact
  // field with the person's avatar, files, "@" and the send button as icons.
  const compact = !extra;
  const sendLabel = submitLabel || t("Kommentieren", "Comment");
  return (
    <form
      className={`page-comment-form [.row-detail_.settings-section_&]:block${compact ? " flex items-start gap-2" : ""}`}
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
      {compact && author && (
        <span className="mt-1 flex-none [&_.avatar]:size-6 [&_.avatar]:text-[0.625rem]">
          <Avatar name={author.name} userId={author.id} small />
        </span>
      )}
      <CommentComposer
        compact={compact}
        placeholder={placeholder}
        trailing={
          compact && (
            <button type="submit" className="comment-send" aria-label={sendLabel} title={sendLabel} disabled={!ready}>
              <ArrowCircleUp weight="fill" aria-hidden />
            </button>
          )
        }
        label={t("Kommentar", "Comment||noun")}
        pageId={pageId}
        rowId={rowId}
        body={draft.body}
        content={draft.content}
        onChange={(body, content) => setDraft({ body, content })}
        autoFocus={!takeOver}
        takeOver={takeOver}
        initialFiles={initialFiles}
      />
      {!compact && (
        <button className="button primary compact mt-1" disabled={!ready}>
          {sendLabel}
        </button>
      )}
    </form>
  );
}
