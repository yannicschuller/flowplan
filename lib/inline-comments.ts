import { commentEvent } from "./workflows/hooks";
import { slaCommented } from "./sla-server";
import { hiddenRowIds } from "./row-access";
import { commentRecipients, mayHearComment } from "./comment-recipients";
import { mentionWebhook } from "./webhooks";
import {
  richCommentSchema,
  commentText,
  commentMentions,
  mapCommentMentions,
  commentContentIdentity,
  commentAttachments,
  type CommentNode,
} from "./comment-content";
import {
  attachmentNote,
  commentContentInput,
  commentPresenter,
  trashDroppedAttachments,
  commentBodyFor,
} from "./comment-extras";
import { z } from "zod";
import * as Y from "yjs";
import { initProseMirrorDoc } from "@tiptap/y-tiptap";
import { all, one, run, id, nowText } from "./db";
import { isGuest, requireCommentRight, requirePage, pageRole } from "./permissions";
import { requireUnlocked } from "./journal-extras";
import { HttpError } from "./auth";
import { requireRow, ensureRowDocument } from "./row-documents";
import { documentSchema } from "./document-schema";
import {
  commentAnchorSchema,
  type InlineThread,
  type InlineMessage,
} from "./inline-comment-types";
import {
  commentRange,
  sameCommentQuote,
  type CommentBinding,
} from "./comment-positions";
import english from "emojibase-data/en/data.json";
import { emojiPresentation } from "./emoji-presentation";
import type { Identity, Page } from "./types";
import { mapAsync } from "./each-async";
import { COMMENT_COLORS, storedCommentColor } from "./comment-colors";
import { NOTIFICATION_FIELDS, NOTIFICATION_FIELD_VALUES, notificationFields } from "./notification-fields";
import { isEncryptedPage } from "./e2ee-server";
// A colour sent with thread.create / thread.color (#450): a palette name, or
// null/absent for the default. Anything else is refused.
const commentColorSchema = z.enum(COMMENT_COLORS).nullable().optional();
// The emojis a reaction may be (the picker's, with every skin tone).
const emojis = new Set((english as { emoji: string; skins?: { emoji: string }[] }[]).flatMap((e) => [e.emoji, ...(e.skins || []).map((s) => s.emoji)]));
const bodySchema = z.string().trim().min(1).max(5000);
const versionSchema = z.number().int().positive();
type StoredThread = Omit<InlineThread, "anchor" | "messages" | "canResolve" | "color"> & {
  anchor: string;
  color: string | null;
};
type StoredMessage = Omit<InlineMessage, "reactions" | "name"> & {
  thread_id: string;
  rich_body: string | null;
  author_name: string;
};
async function scope(user: Identity, pageId: string, rowId?: string) {
  const page = await requirePage(user, pageId);
  await requireUnlocked(user, page);
  if (rowId) await requireRow(user, pageId, rowId);
  else if (page.kind !== "document")
    throw new HttpError(400, "Bitte einen Datensatz auswählen.");
  return page;
}
export async function withCommentDocument<T>(
  pageId: string,
  rowId: string | null,
  fn: (binding: CommentBinding, generation: string) => T,
): Promise<T> {
  const stored = await one<{ state: Uint8Array; generation: string }>(
    rowId
      ? "SELECT state,generation FROM row_documents WHERE row_id=?"
      : "SELECT state,generation FROM documents WHERE page_id=?",
    rowId || pageId,
  );
  if (!stored?.state)
    throw new HttpError(409, "Das Dokument ist noch nicht gespeichert.");
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, stored.state);
    const type = doc.getXmlFragment("default"),
      result = initProseMirrorDoc(type, documentSchema());
    return fn(
      { doc, type, mapping: result.mapping, content: result.doc },
      stored.generation,
    );
  } finally {
    doc.destroy();
  }
}
function groupBy<T>(rows: T[], key: (row: T) => string) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(key(row));
    if (group) group.push(row);
    else groups.set(key(row), [row]);
  }
  return groups;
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
  const threads = await all<StoredThread>(
    "SELECT * FROM inline_threads WHERE page_id=? AND row_id IS NOT DISTINCT FROM ? ORDER BY created_at,id",
    pageId,
    rowId || null,
  );
  if (!threads.length) return [];
  // The messages and reactions of all threads in one query each. A summary
  // has its thread's first message, `total` counts them all.
  const whole = (threadId: string) => !summaries || threadId === detailId;
  const messages = groupBy(
    await all<StoredMessage & { name: string; imported_reactions: string; total: number }>(
      `SELECT m.*,COALESCE(u.name,m.author_name) name FROM (
         SELECT m.*,ROW_NUMBER() OVER (PARTITION BY m.thread_id ORDER BY m.created_at,m.seq) nr,COUNT(*) OVER (PARTITION BY m.thread_id) total
         FROM inline_messages m JOIN inline_threads t ON t.id=m.thread_id WHERE t.page_id=? AND t.row_id IS NOT DISTINCT FROM ?
       ) m LEFT JOIN users u ON u.id=m.author_id ${summaries ? "WHERE m.nr=1 OR m.thread_id=?" : ""} ORDER BY m.thread_id,m.nr`,
      pageId,
      rowId || null,
      ...(summaries ? [detailId ?? null] : []),
    ),
    (m) => m.thread_id,
  );
  const reactionsOf = groupBy(
    summaries && !detailId
      ? []
      : await all<{ message_id: string; emoji: string; user_id: string; name: string }>(
          `SELECT r.message_id,r.emoji,r.user_id,u.name FROM inline_threads t JOIN inline_messages m ON m.thread_id=t.id JOIN inline_reactions r ON r.message_id=m.id JOIN users u ON u.id=r.user_id
           WHERE t.page_id=? AND t.row_id IS NOT DISTINCT FROM ? ${summaries ? "AND t.id=?" : ""} ORDER BY r.emoji,u.name`,
          pageId,
          rowId || null,
          ...(summaries ? [detailId!] : []),
        ),
    (r) => r.message_id,
  );
  return await mapAsync(threads, async (t) => ({
    ...t,
    color: storedCommentColor(t.color),
    anchor: {
      ...JSON.parse(t.anchor),
      quote: JSON.parse(t.anchor).quote.slice(0, whole(t.id) ? 4000 : 240),
    },
    messageCount: Number(messages.get(t.id)?.[0].total || 0),
    complete: whole(t.id),
    canResolve: canEdit || t.author_id === user.id,
    messages: await mapAsync(messages.get(t.id) || [], async (m) => {
      const reactions = reactionsOf.get(m.id) || [];
      const imported: { emoji: string; names: string[] }[] = (
        whole(t.id)
          ? (JSON.parse(m.imported_reactions) as {
              emoji: string;
              names: string[];
            }[])
          : []
      ).map((r) => ({ ...r, emoji: emojiPresentation(r.emoji) }));
      // Page mentions with the titles this reader may see (#450): also the
      // plain text of a summary.
      const shown = m.deleted
        ? { content: null, body: "" }
        : await present(m.rich_body ? richCommentSchema.parse(JSON.parse(m.rich_body)) : null, m.body);
      return {
        id: m.id,
        content: summaries && t.id !== detailId ? null : shown.content,
        ...(summaries && t.id !== detailId && shown.content?.attrs?.attachments?.length
          ? { attachmentCount: shown.content.attrs.attachments.length }
          : {}),
        author_id: m.author_id,
        name: m.name,
        body: shown.body.slice(0, summaries && t.id !== detailId ? 160 : 5000),
        version: m.version,
        deleted: m.deleted,
        created_at: m.created_at,
        edited_at: m.edited_at,
        reactions: Array.from(
          new Set([
            ...reactions.map((r) => r.emoji),
            ...imported.map((r) => r.emoji),
          ]),
        ).map((emoji) => {
          const members = reactions.filter((r) => r.emoji === emoji);
          const historic = imported
            .filter((r) => r.emoji === emoji)
            .flatMap((r) => r.names);
          return {
            emoji,
            count: members.length + historic.length,
            mine: members.some((r) => r.user_id === user.id),
            names: [
              ...members.map((r) => r.name),
              ...historic.map((n) => `Import · ${n}`),
            ].slice(0, 30),
          };
        }),
      };
    }),
  }));
}
export async function inlineMentionCandidates(
  user: Identity,
  pageId: string,
  rowId?: string,
  query = "",
) {
  // Also for page comments of a database (#450): any kind of page.
  const page = await requirePage(user, pageId);
  await requireUnlocked(user, page);
  if (rowId) await requireRow(user, pageId, rowId);
  const search = z.string().max(100).parse(query).trim().toLocaleLowerCase();
  const matches: { id: string; name: string; email: string }[] = [];
  // Guests see nobody of the workspace but themselves (like bootstrap and
  // the share dialog), so they get no names or addresses here either.
  const guest = await isGuest(user, page.workspace_id);
  for (const member of await all<{ id: string; name: string; email: string }>(
    "SELECT u.id,u.name,COALESCE(u.email,'') email FROM users u JOIN members m ON m.user_id=u.id WHERE m.workspace_id=? AND u.disabled=0 ORDER BY u.name,u.id",
    page.workspace_id,
  )) {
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
// The text and formatted content of a new or edited comment – also of page
// and record comments (lib/api.ts comment.create): mentioned people must
// still read the page, attachments and page mentions are checked
// (lib/comment-extras.ts).
export async function messageInput(
  input: Record<string, unknown>,
  page: Page,
  user: Identity,
  previous: CommentNode | null = null,
) {
  let content: CommentNode | null =
    input.content == null ? null : richCommentSchema.parse(input.content);
  if (content)
    content = await mapCommentMentions(content, async (userId, label) => {
      if (!userId) return { userId: null, label };
      const member = await one<{ id: string; name: string }>(
        "SELECT u.id,u.name FROM users u JOIN members m ON m.user_id=u.id WHERE u.id=? AND m.workspace_id=? AND u.disabled=0",
        userId,
        page.workspace_id,
      );
      if (!member || !(await pageRole({ id: userId } as Identity, page)))
        throw new HttpError(
          400,
          "Eine erwähnte Person hat keinen Zugriff mehr. Bitte entferne die Erwähnung oder wähle eine berechtigte Person.",
        );
      return { userId, label: member.name.slice(0, 200) };
    });
  // Attachments, page mentions and link previews (#450, lib/comment-extras.ts).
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
  old: StoredMessage,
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
  content: CommentNode | null = null,
) {
  const target = await one<{ row_id: string | null }>(
    "SELECT row_id FROM inline_threads WHERE id=?",
    threadId,
  );
  const rowId = target?.row_id || null;
  // Guests see nobody of the workspace (inlineMentionCandidates): their
  // mentions notify nobody, like "@Name" in their page comments.
  if (await isGuest(user, page.workspace_id)) mentions = [];
  // A new thread: who the page or record concerns (lib/comment-recipients.ts),
  // never the whole workspace. A reply: the thread's participants.
  const recipients = onlyMentions
    ? []
    : first
      ? (await commentRecipients(user, page, rowId))
      : (await all<{ author_id: string }>(
          "SELECT DISTINCT author_id FROM inline_messages WHERE thread_id=? AND author_id IS NOT NULL",
          threadId,
        )).map((m) => m.author_id);
  const encrypted = await isEncryptedPage(page);
  for (const uid of new Set([...recipients, ...mentions]))
    if (uid !== user.id && await mayHearComment(uid, page, rowId)) {
      if (mentions.includes(uid)) await mentionWebhook(page.workspace_id, page.id, rowId, uid, user.name, user.id);
      await run(
        `INSERT INTO notifications(id,user_id,body,page_id,row_id,thread_id,kind,${NOTIFICATION_FIELDS}) VALUES(?,?,?,?,?,?,?,${NOTIFICATION_FIELD_VALUES})`,
        id(),
        uid,
        (mentions.includes(uid)
          ? `${user.name} hat dich in einem Kommentar in „${page.title}“ erwähnt`
          : `${user.name} ${first ? "kommentiert eine Textstelle in" : "antwortet auf einen Kommentar in"} „${page.title}“`) + note,
        page.id,
        target?.row_id || null,
        threadId,
        mentions.includes(uid) ? "mention" : "comment",
        ...notificationFields({
          actorId: user.id,
          subtype: mentions.includes(uid) ? "comment_mention" : first ? "comment_text" : "comment_reply",
          params: { actor: user.name, page: page.title },
          excerpt: encrypted ? null : await commentBodyFor(uid, page.workspace_id, content, text),
        }),
      );
    }
}
export async function inlineCommentCommand(
  user: Identity,
  input: Record<string, unknown>,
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
      { body } = messageInputValue,
      anchor = commentAnchorSchema.parse(input.anchor),
      color = storedCommentColor(commentColorSchema.parse(input.color));
    const existing = await one<StoredThread>(
      "SELECT * FROM inline_threads WHERE id=?",
      threadId,
    );
    if (existing) {
      const message = await one<StoredMessage>(
        "SELECT * FROM inline_messages WHERE id=? AND thread_id=?",
        messageId,
        threadId,
      );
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
    if (
      Number(
        (await one<{ n: number }>(
          "SELECT count(*) n FROM inline_threads WHERE page_id=? AND row_id IS NOT DISTINCT FROM ?",
          pageId,
          rowId || null,
        ))?.n,
      ) >= 500
    )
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
    await run(
      "INSERT INTO inline_threads(id,page_id,row_id,author_id,anchor,color) VALUES(?,?,?,?,?,?)",
      threadId,
      pageId,
      rowId || null,
      user.id,
      JSON.stringify(anchor),
      color,
    );
    await run(
      "INSERT INTO inline_messages(id,thread_id,author_id,author_name,body,rich_body) VALUES(?,?,?,?,?,?)",
      messageId,
      threadId,
      user.id,
      user.name,
      body,
      messageInputValue.serialized,
    );
    await notify(
      user,
      page,
      threadId,
      true,
      commentMentions(messageInputValue.content),
      false,
      attachmentNote(messageInputValue.content),
      body,
      messageInputValue.content,
    );
    await commentEvent(page.id, rowId || null, user.id, { id: messageId, text: body, inline: true, attachments: commentAttachments(messageInputValue.content).length });
    await slaCommented(page.id, rowId || null, user.id);
    return { id: threadId };
  }
  const threadId = z.uuid().parse(input.threadId),
    thread = await one<StoredThread>(
      "SELECT * FROM inline_threads WHERE id=? AND page_id=? AND row_id IS NOT DISTINCT FROM ?",
      threadId,
      pageId,
      rowId || null,
    );
  if (!thread) throw new HttpError(404, "Kommentar nicht gefunden.");
  if (action === "thread.resolve") {
    if (thread.author_id !== user.id && (await pageRole(user, page)) === "viewer")
      throw new HttpError(
        403,
        "Nur Verfasser oder Bearbeiter können diesen Thread abschließen.",
      );
    if (thread.version !== versionSchema.parse(input.version))
      throw new HttpError(
        409,
        "Der Thread wurde geändert. Bitte prüfe die neueste Antwort.",
      );
    await run(
      "UPDATE inline_threads SET resolved=?,version=version+1 WHERE id=?",
      z.boolean().parse(input.resolved) ? 1 : 0,
      thread.id,
    );
  } else if (action === "thread.color") {
    // The highlight colour (#450): who may resolve the thread – its author
    // or an editor – may recolour it. Not a change of the discussion, so
    // the version stays (an open reply or resolve is not refused for it).
    if (thread.author_id !== user.id && (await pageRole(user, page)) === "viewer")
      throw new HttpError(
        403,
        "Nur Verfasser oder Bearbeiter können die Farbe dieses Threads ändern.",
      );
    await run(
      "UPDATE inline_threads SET color=? WHERE id=?",
      storedCommentColor(commentColorSchema.parse(input.color)),
      thread.id,
    );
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
    await run(
      "UPDATE inline_threads SET anchor=? WHERE id=?",
      JSON.stringify(anchor),
      thread.id,
    );
  } else if (action === "thread.reply") {
    const messageId = z.uuid().parse(input.messageId),
      messageInputValue = await messageInput(input, page, user),
      { body } = messageInputValue;
    const old = await one<StoredMessage>(
      "SELECT * FROM inline_messages WHERE id=?",
      messageId,
    );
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
    if (
      Number(
        (await one<{ n: number }>(
          "SELECT count(*) n FROM inline_messages WHERE thread_id=?",
          thread.id,
        ))?.n,
      ) >= 500
    )
      throw new HttpError(409, "Maximal 500 Antworten pro Thread.");
    await run(
      "INSERT INTO inline_messages(id,thread_id,author_id,author_name,body,rich_body) VALUES(?,?,?,?,?,?)",
      messageId,
      thread.id,
      user.id,
      user.name,
      body,
      messageInputValue.serialized,
    );
    await run("UPDATE inline_threads SET version=version+1 WHERE id=?", thread.id);
    await notify(
      user,
      page,
      thread.id,
      false,
      commentMentions(messageInputValue.content),
      false,
      attachmentNote(messageInputValue.content),
      body,
      messageInputValue.content,
    );
    await commentEvent(page.id, thread.row_id || null, user.id, { id: messageId, text: body, inline: true, attachments: commentAttachments(messageInputValue.content).length });
    await slaCommented(page.id, thread.row_id || null, user.id);
  } else {
    const messageId = z.uuid().parse(input.messageId),
      message = await one<StoredMessage>(
        "SELECT * FROM inline_messages WHERE id=? AND thread_id=?",
        messageId,
        thread.id,
      );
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
            (await one<{ n: number }>(
              "SELECT count(DISTINCT emoji) n FROM inline_reactions WHERE message_id=?",
              messageId,
            ))?.n,
          ) >= 50 &&
          !(await one(
            "SELECT 1 FROM inline_reactions WHERE message_id=? AND emoji=?",
            messageId,
            emoji,
          ))
        )
          throw new HttpError(409, "Maximal 50 unterschiedliche Reaktionen.");
        await run(
          "INSERT INTO inline_reactions VALUES(?,?,?) ON CONFLICT DO NOTHING",
          messageId,
          user.id,
          emoji,
        );
      } else
        await run(
          "DELETE FROM inline_reactions WHERE message_id=? AND user_id=? AND emoji=?",
          messageId,
          user.id,
          emoji,
        );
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
      await run(
        "UPDATE inline_messages SET body=?,rich_body=?,deleted=?,version=version+1,edited_at=? WHERE id=?",
        edited.body,
        edited.serialized,
        action === "thread.edit" ? 0 : 1, nowText(),
        messageId,
      );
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
          edited.content,
        );
      }
      if (action === "thread.deleteMessage")
        await run("DELETE FROM inline_reactions WHERE message_id=?", messageId);
      // Files the message no longer has go to the file trash (#450).
      await trashDroppedAttachments(user, page, stored, edited.content);
      await run("UPDATE inline_threads SET version=version+1 WHERE id=?", thread.id);
    } else throw new HttpError(400, "Unbekannte Kommentaraktion.");
  }
  return { ok: true };
}
