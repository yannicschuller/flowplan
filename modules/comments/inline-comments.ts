import { commentEvent } from "@/modules/workflows/hooks";
import { slaCommented } from "@/modules/sla/sla-server";
import { hiddenRowIds } from "@/modules/record-access/row-access";
import { commentRecipients, mayHear, mayHearComment } from "@/modules/document-model/comment-recipients";
import { mentionWebhook } from "@/modules/notifications/webhooks";
import {
  richCommentSchema,
  commentText,
  commentMentions,
  mapCommentMentions,
  commentContentIdentity,
  commentAttachments,
  MAX_COMMENT_TEXT,
  type CommentNode,
  type CommentPersonChoice,
} from "@/modules/document-model/comment-content";
import {
  attachmentNote,
  commentContentInput,
  commentPresenter,
  trashDroppedAttachments,
} from "@/modules/document-model/comment-extras";
import { z } from "zod";
import { and, asc, count, countDistinct, eq, getTableColumns, inArray, isNotNull, sql } from "drizzle-orm";
import { id, nowText } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { inlineThreadsTable } from "@/modules/platform/db-schema/inline-threads";
import { inlineMessagesTable } from "@/modules/platform/db-schema/inline-messages";
import { inlineReactionsTable } from "@/modules/platform/db-schema/inline-reactions";
import { membersTable } from "@/modules/platform/db-schema/members";
import { notificationsTable } from "@/modules/platform/db-schema/notifications";
import { usersTable } from "@/modules/platform/db-schema/users";
import { isGuest, requireCommentRight, requirePage, pageRole } from "@/modules/workspaces/permissions";
import { requireUnlocked } from "@/modules/page-locks/page-locks";
import { HttpError } from "@/modules/platform/http-error";
import { requireRow } from "@/modules/record-access/require-row";
import { ensureRowDocument } from "@/modules/document-model/row-document";
import {
  commentAnchorSchema,
  type InlineThread,
} from "@/modules/document-model/inline-comment-types";
import {
  commentRange,
  sameCommentQuote,
} from "@/modules/document-model/comment-positions";
import { withCommentDocument } from "@/modules/document-model/comment-document";
import { cursorSchema } from "@/modules/document-model/cursor-protocol";
import english from "emojibase-data/en/data.json";
import { emojiPresentation } from "@/modules/document-model/emoji-presentation";
import type { Identity, Page } from "@/modules/shared/types";
import { mapAsync } from "@/modules/shared/each-async";
import { COMMENT_COLORS, storedCommentColor } from "@/modules/document-model/comment-colors";
import { notificationFields } from "@/modules/platform/notification-fields";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
// A colour sent with thread.create / thread.color (#450): a palette name, or
// null/absent for the default. Anything else is refused.
const commentColorSchema = z.enum(COMMENT_COLORS).nullable().optional();
// The emojis a reaction may be (the picker's, with every skin tone).
const emojis = new Set((english).flatMap((e) => [e.emoji, ...(e.skins || []).map((s) => s.emoji)]));
const bodySchema = z.string().trim().min(1).max(MAX_COMMENT_TEXT);
const versionSchema = z.number().int().positive();
// The threads of a document, or of one record's document (row_id NULL: the
// page's own).
const threadsOf = (pageId: string, rowId: string | undefined) =>
  and(eq(inlineThreadsTable.page_id, pageId), sql`${inlineThreadsTable.row_id} is not distinct from ${rowId || null}`);
const messageCount = async (threadId: string) =>
  Number((await orm.select({ n: count() }).from(inlineMessagesTable).where(eq(inlineMessagesTable.thread_id, threadId)))[0]?.n || 0);
const bumpVersion = (threadId: string) =>
  orm.update(inlineThreadsTable).set({ version: sql`${inlineThreadsTable.version} + 1` }).where(eq(inlineThreadsTable.id, threadId));
// The page (unlocked) and, for a record, the record the person may read:
// what every comment request of a page or record checks first.
export async function commentTarget(user: Identity, pageId: string, rowId?: string) {
  const page = await requirePage(user, pageId);
  await requireUnlocked(user, page);
  if (rowId) await requireRow(user, pageId, rowId);
  return page;
}
// What someone typed after "@" in a comment.
export const mentionQuery = z.string().max(100).transform((query) => query.trim()).parse;
// Text comments: a page's own threads exist only on a document.
async function scope(user: Identity, pageId: string, rowId?: string) {
  const page = await commentTarget(user, pageId, rowId);
  if (!rowId && page.kind !== "document")
    throw new HttpError(400, "Bitte einen Datensatz auswählen.");
  return page;
}
async function requireAuthorOrEditor(user: Identity, page: Page, thread: { author_id: string | null }, refusal: string) {
  if (thread.author_id !== user.id && (await pageRole(user, page)) === "viewer") throw new HttpError(403, refusal);
}
export async function inlineThreads(
  user: Identity,
  pageId: string,
  rowId?: string,
  summaries = false,
  detailId?: string,
): Promise<InlineThread[]> {
  const page = await scope(user, pageId, rowId),
    canEdit = (await pageRole(user, page)) !== "viewer",
    present = commentPresenter(user, page.workspace_id);
  return await mapAsync(await orm
    .select()
    .from(inlineThreadsTable)
    .where(threadsOf(pageId, rowId))
    .orderBy(asc(inlineThreadsTable.created_at), asc(inlineThreadsTable.id)), async (t) => {
    // A summary: the first message, shortened, without reactions.
    const brief = summaries && t.id !== detailId;
    const anchor = JSON.parse(t.anchor);
    return {
      ...t,
      // Set by the column's default, never NULL.
      created_at: z.string().parse(t.created_at),
      color: storedCommentColor(t.color),
      anchor: { ...anchor, quote: anchor.quote.slice(0, brief ? 240 : 4000) },
      messageCount: await messageCount(t.id),
      complete: !brief,
      canResolve: canEdit || t.author_id === user.id,
      messages: await mapAsync(await threadMessages(t.id, brief), async (m) => {
        const reactions = brief
          ? []
          : await orm
              .select({ emoji: inlineReactionsTable.emoji, user_id: inlineReactionsTable.user_id, name: usersTable.name })
              .from(inlineReactionsTable)
              .innerJoin(usersTable, eq(usersTable.id, inlineReactionsTable.user_id))
              .where(eq(inlineReactionsTable.message_id, m.id))
              .orderBy(asc(inlineReactionsTable.emoji), asc(usersTable.name));
        const imported = (brief ? [] : (z.array(z.object({ emoji: z.string(), names: z.array(z.string()) })).parse(JSON.parse(m.imported_reactions)))).map((r) => ({
          ...r,
          emoji: emojiPresentation(r.emoji),
        }));
        // Page mentions with the titles this reader may see (#450): also the
        // plain text of a summary.
        const shown = m.deleted
          ? { content: null, body: "" }
          : await present(m.rich_body ? richCommentSchema.parse(JSON.parse(m.rich_body)) : null, m.body);
        return {
          id: m.id,
          content: brief ? null : shown.content,
          ...(brief && !!shown.content?.attrs?.attachments?.length && { attachmentCount: shown.content.attrs.attachments.length }),
          author_id: m.author_id,
          name: m.name,
          body: shown.body.slice(0, brief ? 160 : MAX_COMMENT_TEXT),
          version: m.version,
          deleted: m.deleted,
          created_at: z.string().parse(m.created_at),
          edited_at: m.edited_at,
          reactions: Array.from(new Set([...reactions.map((r) => r.emoji), ...imported.map((r) => r.emoji)])).map((emoji) => {
            const members = reactions.filter((r) => r.emoji === emoji);
            const historic = imported.filter((r) => r.emoji === emoji).flatMap((r) => r.names);
            return {
              emoji,
              count: members.length + historic.length,
              mine: members.some((r) => r.user_id === user.id),
              names: [...members.map((r) => r.name), ...historic.map((n) => `Import · ${n}`)].slice(0, 30),
            };
          }),
        };
      }),
    };
  });
}
// A thread's messages with the author's current name (the stored one for a
// deleted account), oldest first; only the first for a summary.
function threadMessages(threadId: string, firstOnly: boolean) {
  const query = orm
    .select({ ...getTableColumns(inlineMessagesTable), name: sql<string>`coalesce(${usersTable.name}, ${inlineMessagesTable.author_name})` })
    .from(inlineMessagesTable)
    .leftJoin(usersTable, eq(usersTable.id, inlineMessagesTable.author_id))
    .where(eq(inlineMessagesTable.thread_id, threadId))
    .orderBy(asc(inlineMessagesTable.created_at), asc(inlineMessagesTable.seq))
    .$dynamic();
  return firstOnly ? query.limit(1) : query;
}
export async function inlineMentionCandidates(
  user: Identity,
  pageId: string,
  rowId?: string,
  query = "",
) {
  // Also for page comments of a database (#450): any kind of page.
  const page = await commentTarget(user, pageId, rowId);
  const search = mentionQuery(query).toLocaleLowerCase();
  const matches: CommentPersonChoice[] = [];
  // Guests see nobody of the workspace but themselves (like bootstrap and
  // the share dialog), so they get no names or addresses here either.
  const guest = await isGuest(user, page.workspace_id);
  for (const member of await orm
    .select({ id: usersTable.id, name: usersTable.name, email: sql<string>`coalesce(${usersTable.email}, '')` })
    .from(usersTable)
    .innerJoin(membersTable, eq(membersTable.user_id, usersTable.id))
    .where(and(eq(membersTable.workspace_id, page.workspace_id), eq(usersTable.disabled, 0)))
    .orderBy(asc(usersTable.name), asc(usersTable.id))) {
    if (guest && member.id !== user.id) continue;
    if (
      (member.name.toLocaleLowerCase().includes(search) ||
        member.email.toLocaleLowerCase().includes(search)) &&
      await pageRole({ ...user, id: member.id }, page) &&
      (!rowId || !(await hiddenRowIds({ ...user, id: member.id }, page)).has(rowId))
    )
      matches.push({ ...member, name: member.name.slice(0, 200) });
    if (matches.length === 100) break;
  }
  return matches;
}
type CommentInput = { content?: unknown; body?: unknown };
type InlineCommentInput = CommentInput & {
  action?: unknown;
  pageId?: unknown;
  rowId?: unknown;
  threadId?: unknown;
  messageId?: unknown;
  anchor?: unknown;
  color?: unknown;
  version?: unknown;
  resolved?: unknown;
  emoji?: unknown;
  active?: unknown;
};
// The text and formatted content of a new or edited comment – also of page
// and record comments (modules/api/api.ts comment.create): mentioned people must
// still read the page, attachments and page mentions are checked
// (modules/document-model/comment-extras.ts).
export async function messageInput(
  input: CommentInput,
  page: Page,
  user: Identity,
  previous: CommentNode | null = null,
) {
  let content: CommentNode | null =
    input.content == null ? null : richCommentSchema.parse(input.content);
  if (content)
    content = await mapCommentMentions(content, async (userId, label) => {
      if (!userId) return { userId: null, label };
      const [member] = await orm
        .select({ id: usersTable.id, name: usersTable.name })
        .from(usersTable)
        .innerJoin(membersTable, eq(membersTable.user_id, usersTable.id))
        .where(and(eq(usersTable.id, userId), eq(membersTable.workspace_id, page.workspace_id), eq(usersTable.disabled, 0)));
      if (!member || !(await mayHear(userId, page, null)))
        throw new HttpError(
          400,
          "Eine erwähnte Person hat keinen Zugriff mehr. Bitte entferne die Erwähnung oder wähle eine berechtigte Person.",
        );
      return { userId, label: member.name.slice(0, 200) };
    });
  // Attachments, page mentions and link previews (#450, modules/document-model/comment-extras.ts).
  if (content) content = richCommentSchema.parse(await commentContentInput(user, page, content, previous));
  const body =
    content && commentAttachments(content).length && !commentText(content).trim()
      ? ""
      : bodySchema.parse(content ? commentText(content) : input.body);
  return {
    body,
    content,
    serialized: content ? JSON.stringify(content) : null,
  };
}
async function sameMessage(
  old: { rich_body: string | null; body: string },
  next: Awaited<ReturnType<typeof messageInput>>,
) {
  return old.rich_body && next.content
    ? (await commentContentIdentity(JSON.parse(old.rich_body))) ===
        (await commentContentIdentity(next.content))
    : !old.rich_body && !next.content && old.body === next.body;
}
async function notify(
  user: Identity,
  page: Page,
  threadId: string,
  first: boolean,
  mentions: string[] = [],
  onlyMentions = false,
  note = "",
  // The message's plain text: its first words go to the inbox.
  text = "",
) {
  const [target] = await orm.select({ row_id: inlineThreadsTable.row_id }).from(inlineThreadsTable).where(eq(inlineThreadsTable.id, threadId));
  const rowId = target?.row_id || null;
  // Guests see nobody of the workspace (inlineMentionCandidates): their
  // mentions notify nobody, like "@Name" in their page comments.
  if (await isGuest(user, page.workspace_id)) mentions = [];
  // A new thread: who the page or record concerns (modules/document-model/comment-recipients.ts),
  // never the whole workspace. A reply: the thread's participants.
  const recipients = onlyMentions
    ? []
    : first
      ? (await commentRecipients(user, page, rowId))
      : (await orm
          .selectDistinct({ author_id: inlineMessagesTable.author_id })
          .from(inlineMessagesTable)
          .where(and(eq(inlineMessagesTable.thread_id, threadId), isNotNull(inlineMessagesTable.author_id)))).map((m) => m.author_id!);
  const encrypted = await isEncryptedPage(page);
  for (const uid of new Set([...recipients, ...mentions]))
    if (uid !== user.id && await mayHearComment(uid, page, rowId)) {
      const mentioned = mentions.includes(uid);
      if (mentioned) await mentionWebhook(page.workspace_id, page.id, rowId, uid, user.name, user.id);
      const [actor_id, subtype, severity, params, excerpt] = notificationFields({
        actorId: user.id,
        subtype: mentioned ? "comment_mention" : first ? "comment_text" : "comment_reply",
        params: { actor: user.name, page: page.title },
        excerpt: encrypted ? null : text,
      });
      await orm.insert(notificationsTable).values({
        id: id(),
        user_id: uid,
        body:
          (mentioned
            ? `${user.name} hat dich in einem Kommentar in „${page.title}“ erwähnt`
            : `${user.name} ${first ? "kommentiert eine Textstelle in" : "antwortet auf einen Kommentar in"} „${page.title}“`) + note,
        page_id: page.id,
        row_id: rowId,
        thread_id: threadId,
        kind: mentioned ? "mention" : "comment",
        actor_id,
        subtype,
        severity,
        params,
        excerpt,
      });
    }
}
// A thread's first message or a reply: stored, then the people it concerns
// notified and the automations of the page or record told.
async function addMessage(
  user: Identity,
  page: Page,
  thread: { id: string; row_id: string | null },
  messageId: string,
  message: Awaited<ReturnType<typeof messageInput>>,
  first: boolean,
) {
  await orm.insert(inlineMessagesTable).values({
    id: messageId,
    thread_id: thread.id,
    author_id: user.id,
    author_name: user.name,
    body: message.body,
    rich_body: message.serialized,
  });
  if (!first) await bumpVersion(thread.id);
  await notify(user, page, thread.id, first, commentMentions(message.content), false, attachmentNote(message.content), message.body);
  await commentEvent(page.id, thread.row_id, user.id, { id: messageId, text: message.body, inline: true, attachments: commentAttachments(message.content).length });
  // A record's SLA (#1264): a reply by the team can meet its first response.
  await slaCommented(page.id, thread.row_id, user.id);
}
// The document write has already checked edit access and generation.
// Validate positions against the merged document under that same lock.
// A stale move, deleted thread or collaborator's edit cannot block the
// document save or move an intact passage. Quotes come only from storage.
const movedThreads = z.custom<object>((input) => z.util.isObject(input) && Object.keys(input).length > 0 && Object.keys(input).length <= 500);
export const commentMovesInput = movedThreads.pipe(z.record(z.uuid(), cursorSchema));
export async function syncCommentMoves(user: Identity, pageId: string, rowId: string | undefined, moves: z.infer<typeof commentMovesInput>) {
  const ids = Object.keys(moves);
  const page = await scope(user, pageId, rowId);
  if ((await pageRole(user, page)) === "viewer") return false;
  const threads = await orm.select({ id: inlineThreadsTable.id, anchor: inlineThreadsTable.anchor })
    .from(inlineThreadsTable).where(and(threadsOf(pageId, rowId), inArray(inlineThreadsTable.id, ids)));
  if (!threads.length) return false;
  const changes = await withCommentDocument(pageId, rowId ?? null, (binding, generation) =>
    threads.flatMap((thread) => {
      const stored = commentAnchorSchema.parse(JSON.parse(thread.anchor));
      if (stored.generation !== generation) return [];
      const before = commentRange(binding, stored, generation);
      if (before && sameCommentQuote(binding.content, before.from, before.to, stored.quote)) return [];
      const anchor = { ...stored, positions: moves[thread.id] };
      const range = commentRange(binding, anchor, generation);
      if (!range || !sameCommentQuote(binding.content, range.from, range.to, stored.quote)) return [];
      return [{ thread, anchor }];
    }),
  );
  for (const { thread, anchor } of changes)
    await orm.update(inlineThreadsTable).set({ anchor: JSON.stringify(anchor) })
      .where(and(eq(inlineThreadsTable.id, thread.id), eq(inlineThreadsTable.anchor, thread.anchor)));
  return changes.length > 0;
}
export async function inlineCommentCommand(
  user: Identity,
  input: InlineCommentInput,
) {
  const pageId = z.uuid().parse(input.pageId),
    rowId = input.rowId ? z.uuid().parse(input.rowId) : undefined;
  const page = await scope(user, pageId, rowId),
    action = input.action;
  // Taking back an own message stays possible.
  if (["thread.create", "thread.reply", "thread.edit", "thread.react"].includes(String(action))) await requireCommentRight(user, page);
  if (action === "thread.create") {
    const threadId = z.uuid().parse(input.threadId),
      messageId = z.uuid().parse(input.messageId),
      messageInputValue = await messageInput(input, page, user),
      anchor = commentAnchorSchema.parse(input.anchor),
      color = storedCommentColor(commentColorSchema.parse(input.color));
    const [existing] = await orm.select().from(inlineThreadsTable).where(eq(inlineThreadsTable.id, threadId));
    if (existing) {
      const [message] = await orm
        .select()
        .from(inlineMessagesTable)
        .where(and(eq(inlineMessagesTable.id, messageId), eq(inlineMessagesTable.thread_id, threadId)));
      if (
        existing.page_id === pageId &&
        existing.row_id === (rowId || null) &&
        existing.author_id === user.id &&
        message &&
        await sameMessage(message, messageInputValue) &&
        existing.anchor === JSON.stringify(anchor)
      )
        return { id: threadId };
      throw new HttpError(
        409,
        "Dieser Kommentar wurde bereits anders gespeichert.",
      );
    }
    if (Number((await orm.select({ n: count() }).from(inlineThreadsTable).where(threadsOf(pageId, rowId)))[0]?.n) >= 500)
      throw new HttpError(409, "Maximal 500 Textkommentare pro Dokument.");
    if (rowId) await ensureRowDocument((await requireRow(user, pageId, rowId)).row);
    await withCommentDocument(pageId, rowId || null, (binding, generation) => {
      const range = commentRange(binding, anchor, generation);
      if (
        !range ||
        !sameCommentQuote(binding.content, range.from, range.to, anchor.quote)
      )
        throw new HttpError(
          409,
          "Die ausgewählte Textstelle hat sich geändert. Bitte erneut auswählen; dein Entwurf bleibt erhalten.",
        );
    });
    await orm.insert(inlineThreadsTable).values({
      id: threadId,
      page_id: pageId,
      row_id: rowId || null,
      author_id: user.id,
      anchor: JSON.stringify(anchor),
      color,
    });
    await addMessage(user, page, { id: threadId, row_id: rowId || null }, messageId, messageInputValue, true);
    return { id: threadId };
  }
  const threadId = z.uuid().parse(input.threadId),
    [thread] = await orm
      .select()
      .from(inlineThreadsTable)
      .where(and(eq(inlineThreadsTable.id, threadId), threadsOf(pageId, rowId)));
  if (!thread) throw new HttpError(404, "Kommentar nicht gefunden.");
  if (action === "thread.resolve") {
    await requireAuthorOrEditor(user, page, thread, "Nur Verfasser oder Bearbeiter können diesen Thread abschließen.");
    if (thread.version !== versionSchema.parse(input.version))
      throw new HttpError(
        409,
        "Der Thread wurde geändert. Bitte prüfe die neueste Antwort.",
      );
    await orm
      .update(inlineThreadsTable)
      .set({ resolved: z.boolean().parse(input.resolved) ? 1 : 0, version: sql`${inlineThreadsTable.version} + 1` })
      .where(eq(inlineThreadsTable.id, thread.id));
  } else if (action === "thread.color") {
    // The highlight colour (#450): who may resolve the thread – its author
    // or an editor – may recolour it. Not a change of the discussion, so
    // the version stays (an open reply or resolve is not refused for it).
    await requireAuthorOrEditor(user, page, thread, "Nur Verfasser oder Bearbeiter können die Farbe dieses Threads ändern.");
    await orm
      .update(inlineThreadsTable)
      .set({ color: storedCommentColor(commentColorSchema.parse(input.color)) })
      .where(eq(inlineThreadsTable.id, thread.id));
  } else if (action === "thread.reanchor") {
    // A block moved up, down or by dragging (#314): Yjs inserts it anew,
    // so the editor that moved it hands over where the same passage is now.
    // Only for a thread that lost its passage, and only to the same text.
    if ((await pageRole(user, page)) === "viewer")
      throw new HttpError(403, "Nur Bearbeiter können Textstellen verschieben.");
    const anchor = commentAnchorSchema.parse(input.anchor),
      stored = commentAnchorSchema.parse(JSON.parse(thread.anchor));
    if (thread.anchor === JSON.stringify(anchor)) return { ok: true };
    await withCommentDocument(pageId, rowId || null, (binding, generation) => {
      const range = commentRange(binding, anchor, generation),
        before = commentRange(binding, stored, generation);
      if (
        !range ||
        !sameCommentQuote(binding.content, range.from, range.to, anchor.quote) ||
        !sameCommentQuote(binding.content, range.from, range.to, stored.quote)
      )
        throw new HttpError(409, "Die Textstelle des Kommentars hat sich geändert.");
      if (
        before &&
        sameCommentQuote(binding.content, before.from, before.to, stored.quote)
      )
        throw new HttpError(409, "Der Kommentar hat seine Textstelle noch.");
    });
    await orm.update(inlineThreadsTable).set({ anchor: JSON.stringify(anchor) }).where(eq(inlineThreadsTable.id, thread.id));
  } else if (action === "thread.reply") {
    const messageId = z.uuid().parse(input.messageId),
      messageInputValue = await messageInput(input, page, user);
    const [old] = await orm.select().from(inlineMessagesTable).where(eq(inlineMessagesTable.id, messageId));
    if (old) {
      if (
        old.thread_id === thread.id &&
        old.author_id === user.id &&
        await sameMessage(old, messageInputValue)
      )
        return { id: messageId };
      throw new HttpError(
        409,
        "Diese Antwort wurde bereits anders gespeichert.",
      );
    }
    if (thread.resolved)
      throw new HttpError(409, "Bitte den Thread zuerst wieder öffnen.");
    if ((await messageCount(thread.id)) >= 500)
      throw new HttpError(409, "Maximal 500 Antworten pro Thread.");
    await addMessage(user, page, thread, messageId, messageInputValue, false);
  } else {
    const messageId = z.uuid().parse(input.messageId),
      [message] = await orm
        .select()
        .from(inlineMessagesTable)
        .where(and(eq(inlineMessagesTable.id, messageId), eq(inlineMessagesTable.thread_id, thread.id)));
    if (!message || message.deleted)
      throw new HttpError(404, "Antwort nicht gefunden.");
    if (action === "thread.react") {
      const emoji = z
        .string()
        .max(64)
        .transform(emojiPresentation)
        .refine((e) => emojis.has(e), "Bitte ein Emoji auswählen.")
        .parse(input.emoji);
      if (z.boolean().parse(input.active)) {
        if (
          Number(
            (await orm.select({ n: countDistinct(inlineReactionsTable.emoji) }).from(inlineReactionsTable).where(eq(inlineReactionsTable.message_id, messageId)))[0]?.n,
          ) >= 50 &&
          !(await orm
            .select({ one: sql`1` })
            .from(inlineReactionsTable)
            .where(and(eq(inlineReactionsTable.message_id, messageId), eq(inlineReactionsTable.emoji, emoji)))
            .limit(1)).length
        )
          throw new HttpError(409, "Maximal 50 unterschiedliche Reaktionen.");
        await orm.insert(inlineReactionsTable).values({ message_id: messageId, user_id: user.id, emoji }).onConflictDoNothing();
      } else
        await orm
          .delete(inlineReactionsTable)
          .where(and(eq(inlineReactionsTable.message_id, messageId), eq(inlineReactionsTable.user_id, user.id), eq(inlineReactionsTable.emoji, emoji)));
    } else if (action === "thread.edit" || action === "thread.deleteMessage") {
      if (message.author_id !== user.id)
        throw new HttpError(
          403,
          "Nur eigene Kommentare können geändert werden.",
        );
      if (message.version !== versionSchema.parse(input.version))
        throw new HttpError(
          409,
          "Dieser Kommentar wurde inzwischen geändert. Dein Entwurf bleibt erhalten.",
        );
      const stored: CommentNode | null = message.rich_body ? JSON.parse(message.rich_body) : null;
      const edited =
        action === "thread.edit"
          ? (await messageInput(input, page, user, stored))
          : { body: "", content: null, serialized: null };
      await orm
        .update(inlineMessagesTable)
        .set({
          body: edited.body,
          rich_body: edited.serialized,
          deleted: action === "thread.edit" ? 0 : 1,
          version: sql`${inlineMessagesTable.version} + 1`,
          edited_at: nowText(),
        })
        .where(eq(inlineMessagesTable.id, messageId));
      if (action === "thread.edit") {
        const before = commentMentions(
          message.rich_body ? JSON.parse(message.rich_body) : null,
        );
        await notify(
          user,
          page,
          thread.id,
          false,
          commentMentions(edited.content).filter(
            (uid) => !before.includes(uid),
          ),
          true,
          "",
          edited.body,
        );
      }
      if (action === "thread.deleteMessage")
        await orm.delete(inlineReactionsTable).where(eq(inlineReactionsTable.message_id, messageId));
      // Files the message no longer has go to the file trash (#450).
      await trashDroppedAttachments(user, page, stored, edited.content);
      await bumpVersion(thread.id);
    } else throw new HttpError(400, "Unbekannte Kommentaraktion.");
  }
  return { ok: true };
}
