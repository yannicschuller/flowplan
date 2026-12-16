"use client";
import { commentReady, MAX_COMMENT_TEXT, richCommentSchema, type CommentNode } from "@/modules/document-model/comment-content";
import { z } from "zod";
// The unsent text comment and replies of a document or record, per person,
// kept in this tab (sessionStorage) for a day.
const MAX_AGE_MS = 86400000;
const schema = z.object({
  time: z.number(),
  body: z.string().max(MAX_COMMENT_TEXT),
  content: richCommentSchema.nullable().optional(),
  replies: z.record(
    z.uuid(),
    z.object({
      id: z.uuid(),
      body: z.string().max(MAX_COMMENT_TEXT),
      content: richCommentSchema.nullable().optional(),
    }),
  ),
});
export const commentDraftKey = (userId: string, pageId: string, rowId?: string) =>
  `flowplan-comment-drafts:${userId}:${pageId}:${rowId || "page"}`;
export function readCommentDrafts(key: string): z.infer<typeof schema> {
  const empty = { time: Date.now(), body: "", replies: {} };
  try {
    const stored = typeof sessionStorage === "undefined" ? null : sessionStorage.getItem(key);
    if (stored === null) return empty;
    const data = schema.parse(JSON.parse(stored));
    return Date.now() - data.time < MAX_AGE_MS ? data : empty;
  } catch (error) {
    // Unreadable (storage blocked, or written by another version): no draft.
    console.warn("Comment drafts could not be read.", (error instanceof Error ? error.name : undefined));
    return empty;
  }
}
export function saveCommentDrafts(
  key: string,
  body: string,
  replies: z.infer<typeof schema>["replies"],
  content?: CommentNode | null,
) {
  try {
    const nonempty = Object.fromEntries(
      Object.entries(replies).filter(([, v]) => commentReady(v.body, v.content)),
    );
    if (!commentReady(body, content) && !Object.keys(nonempty).length)
      sessionStorage.removeItem(key);
    else
      sessionStorage.setItem(
        key,
        JSON.stringify({ time: Date.now(), body, content, replies: nonempty }),
      );
    return true;
  } catch {
    // A full or blocked storage: the caller says the draft stays only in the open editor.
    return false;
  }
}
