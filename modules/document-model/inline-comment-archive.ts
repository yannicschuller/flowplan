import {
  richCommentSchema,
  commentText,
  MAX_COMMENT_TEXT,
} from "./comment-content";
import { z } from "zod";
import { asc, eq } from "drizzle-orm";
import { all, id } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { inlineMessagesTable } from "@/modules/platform/db-schema/inline-messages";
import { inlineReactionsTable } from "@/modules/platform/db-schema/inline-reactions";
import { inlineThreadsTable } from "@/modules/platform/db-schema/inline-threads";
import { usersTable } from "@/modules/platform/db-schema/users";
import { emojiPresentation } from "./emoji-presentation";
import { withCommentDocument } from "@/modules/document-model/comment-document";
import { commentAnchor, commentQuote, commentRange } from "./comment-positions";
import type { CommentAnchor } from "./inline-comment-types";
import { mapAsync } from "@/modules/shared/each-async";
import { COMMENT_COLORS, storedCommentColor } from "./comment-colors";
import { importedContent } from "./comment-extras";
export const archivedThreadsSchema = z
  .array(
    z.object({
      row_id: z.uuid().nullable(),
      quote: z.string().min(1).max(4000),
      range: z
        .object({
          from: z.number().int().nonnegative(),
          to: z.number().int().nonnegative(),
          text: z.string().max(4000),
        })
        .nullable(),
      resolved: z.number().int().min(0).max(1),
      // The highlight colour (#450); absent in archives before it: yellow.
      color: z.enum(COMMENT_COLORS).nullable().optional(),
      created_at: z.string().max(100),
      messages: z
        .array(
          z
            .object({
              name: z.string().max(500),
              body: z.string().max(MAX_COMMENT_TEXT),
              content: richCommentSchema.nullable().optional(),
              deleted: z.number().int().min(0).max(1),
              created_at: z.string().max(100),
              edited_at: z.string().max(100).nullable(),
              reactions: z
                .array(
                  z.object({
                    emoji: z.string().max(64),
                    names: z.array(z.string().max(500)).max(10000),
                  }),
                )
                .max(50),
            })
            .superRefine((message, ctx) => {
              if (
                !message.deleted &&
                message.content &&
                message.body !== commentText(message.content).trim()
              )
                ctx.addIssue({
                  code: "custom",
                  message:
                    "Kommentartext und Formatierung stimmen nicht überein.",
                });
            }),
        )
        .max(500),
    }),
  )
  .max(10000);
export type ArchivedThreads = z.infer<typeof archivedThreadsSchema>;
// Call only after the containing page's export permission has been checked.
export async function exportInlineComments(pageId: string): Promise<ArchivedThreads> {
  // Raw: whole-row reads (SELECT *, m.*) whose rows go into the archive.
  const threads = await all<{
    id: string;
    row_id: string | null;
    anchor: string;
    resolved: number;
    color: string | null;
    created_at: string;
  }>(
    "SELECT * FROM inline_threads WHERE page_id=? ORDER BY created_at,id",
    pageId,
  );
  const ranges = new Map<string, ArchivedThreads[number]["range"]>();
  // Decode each document once, even when hundreds of threads share it.
  for (const rowId of new Set(threads.map((t) => t.row_id))) {
    try {
      await withCommentDocument(pageId, rowId, (binding, generation) => {
        for (const t of threads.filter((t) => t.row_id === rowId)) {
          const r = commentRange(binding, JSON.parse(t.anchor), generation),
            text = r ? commentQuote(binding.content, r.from, r.to) : "";
          ranges.set(t.id, r && text.length <= 4000 ? { ...r, text } : null);
        }
      });
    } catch {
      /* Missing documents retain their quoted discussions as detached. */
    }
  }
  return await mapAsync(threads, async (t) => {
    const anchor: CommentAnchor = JSON.parse(t.anchor),
      color = storedCommentColor(t.color);
    return {
      row_id: t.row_id,
      quote: anchor.quote,
      range: ranges.get(t.id) || null,
      resolved: t.resolved,
      // Only a chosen colour: archives of yellow threads stay as before.
      ...(!!color && { color }),
      created_at: t.created_at,
      messages: await mapAsync(await all<{
        id: string;
        name: string;
        body: string;
        rich_body: string | null;
        deleted: number;
        created_at: string;
        edited_at: string | null;
        imported_reactions: string;
      }>(
        "SELECT m.*,COALESCE(u.name,m.author_name) name FROM inline_messages m LEFT JOIN users u ON u.id=m.author_id WHERE thread_id=? ORDER BY m.created_at,m.seq",
        t.id,
      ), async (m) => {
        const r = inlineReactionsTable,
          u = usersTable;
        const live = await orm
          .select({ emoji: r.emoji, name: u.name })
          .from(r)
          .innerJoin(u, eq(u.id, r.user_id))
          .where(eq(r.message_id, m.id))
          .orderBy(asc(r.emoji), asc(u.name));
        const imported: ArchivedThreads[number]["messages"][number]["reactions"] = JSON.parse(m.imported_reactions);
        const historical = imported.map((r) => ({ ...r, emoji: emojiPresentation(r.emoji) }));
        const reactions = Array.from(
          new Set([
            ...live.map((r) => r.emoji),
            ...historical.map((r) => r.emoji),
          ]),
        ).map((emoji) => ({
          emoji,
          names: [
            ...live.filter((r) => r.emoji === emoji).map((r) => r.name),
            ...historical
              .filter((r) => r.emoji === emoji)
              .flatMap((r) => r.names),
          ],
        }));
        return {
          name: m.name,
          body: m.deleted ? "" : m.body,
          content:
            m.deleted || !m.rich_body
              ? null
              : richCommentSchema.parse(JSON.parse(m.rich_body)),
          deleted: m.deleted,
          created_at: m.created_at,
          edited_at: m.edited_at,
          reactions: m.deleted ? [] : reactions,
        };
      }),
    };
  });
}
export async function importInlineComments(
  pageId: string,
  threads: ArchivedThreads,
  rowMap: Map<string, string>,
  ownerId: string,
  // An archive's files under their new addresses (#450); null: the same files.
  mapSrc: ((src: string) => string | null) | null = null,
) {
  for (const t of threads) {
    const rowId = t.row_id ? rowMap.get(t.row_id)! : null;
    let anchor: CommentAnchor = {
      generation: "detached-import",
      quote: t.quote,
      positions: { anchor: { tname: "default" }, head: { tname: "default" } },
    };
    if (t.range)
      try {
        anchor = await withCommentDocument(pageId, rowId, (binding, generation) => {
          const r = t.range!;
          if (
            r.from >= r.to ||
            r.to > binding.content.content.size ||
            commentQuote(binding.content, r.from, r.to) !== r.text
          )
            return anchor;
          return {
            ...commentAnchor(binding, r.from, r.to, generation),
            quote: t.quote,
          };
        });
      } catch {
        /* Never guess an anchor in changed import content. */
      }
    const tid = id();
    await orm.insert(inlineThreadsTable).values({
      id: tid,
      page_id: pageId,
      row_id: rowId ?? null,
      author_id: ownerId,
      anchor: JSON.stringify(anchor),
      resolved: t.resolved,
      color: storedCommentColor(t.color),
      created_at: t.created_at,
    });
    for (const m of t.messages)
      await orm.insert(inlineMessagesTable).values({
        id: id(),
        thread_id: tid,
        author_id: null,
        author_name: m.name,
        body: m.deleted ? "" : m.body,
        deleted: m.deleted,
        created_at: m.created_at,
        edited_at: m.edited_at,
        imported_reactions: JSON.stringify(m.deleted ? [] : m.reactions),
        rich_body: m.deleted || !m.content ? null : JSON.stringify(await importedContent(m.content, mapSrc)),
      });
  }
}
