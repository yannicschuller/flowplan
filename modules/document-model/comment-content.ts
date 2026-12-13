import type { CommentMark, CommentAttachment, CommentLinkPreview, CommentNode } from "@/modules/shared/comment-content-types";
export type { CommentMark, CommentAttachment, CommentLinkPreview, CommentNode } from "@/modules/shared/comment-content-types";
import { z } from "zod";
import { parsePageLocation } from "@/modules/ui/page-location";
import { mapAsync } from "@/modules/shared/each-async";
// Who and what "@" in a comment offers (GET /api/threads/mentions and
// /api/threads/pages): people who may read the page, and pages and records.
export type CommentPersonChoice = { id: string; name: string; email: string };
export type CommentPageChoice = { pageId: string; rowId?: string; title: string; icon: string; kind: string; pageTitle?: string };
// The idempotency scope of sending a page or record comment
// (modules/platform/idempotency-key.ts draftKey): a double submit posts once.
export const commentSendScope = (pageId: string, rowId?: string) => `comment:${rowId || pageId}`;
// The longest text of a comment (page, record, text and whiteboard comments).
export const MAX_COMMENT_TEXT = 5000;
export const MAX_COMMENT_ATTACHMENTS = 10;
export const MAX_COMMENT_PREVIEWS = 2;
const FILE_SRC = /^\/api\/files\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const commentString = z.preprocess((value) => value ?? undefined, z.string().optional().catch(undefined));
// The id of an attachment's file, or null for anything else.
export const attachmentFileId = (src: z.input<typeof commentString>) =>
  FILE_SRC.exec(commentString.parse(src) ?? "")?.[1]?.toLowerCase() ?? null;
export const commentAttachments = (content: CommentNode | null | undefined): CommentAttachment[] =>
  content?.attrs?.attachments || [];
// Whether a draft can be sent: text, or at least one attachment.
export const commentReady = (body: string, content?: CommentNode | null) =>
  !!body.trim() || commentAttachments(content).length > 0;
const httpUrl = z.string().refine((value) => {
  if (value.length > 2000) return false;
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password;
  } catch {
    return false;
  }
});
const clipText = (value: z.input<typeof commentString>, max: number) =>
  commentString.parse(value)?.replace(/(?=\p{ASCII})\p{Cc}/gu, " ").replace(/\s+/g, " ").trim().slice(0, max) ?? "";
const fileSize = z.int().nonnegative().catch(0);
function docAttrs(input: { attachments?: unknown; previews?: unknown } | undefined): CommentNode["attrs"] {
  const attrs: NonNullable<CommentNode["attrs"]> = {};
  const files = input?.attachments;
  if (files !== undefined && files !== null) {
    if (!Array.isArray(files) || files.length > MAX_COMMENT_ATTACHMENTS)
      throw new Error(`Höchstens ${MAX_COMMENT_ATTACHMENTS} Anhänge pro Kommentar.`);
    const seen = new Set<string>();
    attrs.attachments = files.map((f): CommentAttachment => {
      if (!z.util.isObject(f)) throw new Error("Ungültiger Anhang.");
      const id = attachmentFileId(f.src);
      if (!id || seen.has(id)) throw new Error("Ungültiger Anhang.");
      seen.add(id);
      return {
        src: `/api/files/${id}`,
        name: clipText(f.name, 255) || "Datei",
        mime: clipText(f.mime, 200),
        size: fileSize.parse(f.size),
        ...(f.missing === true && { missing: true }),
      };
    });
    if (!attrs.attachments.length) delete attrs.attachments;
  }
  const previews = input?.previews;
  if (previews !== undefined && previews !== null) {
    if (!Array.isArray(previews) || previews.length > MAX_COMMENT_PREVIEWS) throw new Error("Zu viele Linkvorschauen.");
    attrs.previews = previews.map((p): CommentLinkPreview => {
      if (!z.util.isObject(p)) throw new Error("Ungültige Linkvorschau.");
      const url = httpUrl.safeParse(p.url);
      if (!url.success) throw new Error("Ungültige Linkvorschau.");
      const image = commentString.parse(p.image);
      return {
        url: url.data,
        title: clipText(p.title, 300),
        site: clipText(p.site, 100),
        description: clipText(p.description, 300),
        image: image?.startsWith("https://") && httpUrl.safeParse(image).success ? image : "",
      };
    });
    if (!attrs.previews.length) delete attrs.previews;
  }
  return Object.keys(attrs).length ? attrs : undefined;
}
const marks = z.enum([
  "bold",
  "italic",
  "underline",
  "strike",
  "code",
  "link",
]);
const blocks = new Set([
  "paragraph",
  "blockquote",
  "bulletList",
  "orderedList",
  "codeBlock",
]);
const inline = new Set(["text", "mention", "pageMention", "hardBreak"]);
export function safeCommentLink(value: z.input<typeof commentString>): value is string {
  const text = commentString.parse(value);
  if (!text || text.length > 2000 || /(?=\p{ASCII})[\p{Cc} ]/u.test(text)) return false;
  if (text.startsWith("/#")) return !!parsePageLocation(text.slice(1));
  try {
    const url = new URL(text);
    return (
      ["http:", "https:", "mailto:"].includes(url.protocol) &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}
const commentBlock = z.transform((input) => {
  if (!z.util.isObject(input)) return null;
  return {
    type: commentString.parse(input.type),
    text: input.text,
    attrs: z.util.isObject(input.attrs) ? input.attrs : undefined,
    content: input.content,
    marks: input.marks,
  };
});
/** Rebuild a small, bounded document; unknown attributes never reach rendering. */
export function normalizeCommentContent(input: z.input<typeof commentBlock>): CommentNode {
  if (JSON.stringify(input)?.length > 40000)
    throw new Error("Der formatierte Kommentar ist zu groß.");
  let count = 0;
  function node(value: z.input<typeof commentBlock>, depth: number): CommentNode {
    if (depth > 12 || ++count > 1500) throw new Error("Ungültige Kommentarstruktur.");
    const v = commentBlock.parse(value);
    if (!v) throw new Error("Ungültige Kommentarstruktur.");
    const { type, attrs } = v;
    if (type === undefined) throw new Error("Ungültiger Kommentarblock.");
    const result: CommentNode = { type };
    if (type === "text") {
      const text = commentString.parse(v.text);
      if (!text) throw new Error("Ungültiger Kommentartext.");
      result.text = text;
    } else if (type === "mention") {
      const label = commentString.parse(attrs?.label);
      if (!attrs || !label?.trim() || label.length > 200)
        throw new Error("Ungültige Erwähnung.");
      result.attrs = {
        userId: attrs.userId === null ? null : z.uuid().parse(attrs.userId),
        label,
      };
    } else if (type === "pageMention") {
      // A page or record (#450). The label is the title when written (for
      // the plain text); answers carry the current one, or none at all.
      const pageId = z.uuid().parse(attrs?.pageId),
        rowId = attrs?.rowId == null ? undefined : z.uuid().parse(attrs.rowId),
        noAccess = attrs?.noAccess === true,
        label = commentString.parse(attrs?.label)?.slice(0, 200) ?? "";
      result.attrs = { pageId, ...(!!rowId && { rowId }), label: noAccess ? "" : label, ...(noAccess && { noAccess }) };
    } else if (type !== "hardBreak") {
      if (!["doc", "listItem", ...blocks].includes(type))
        throw new Error("Dieses Kommentarformat wird nicht unterstützt.");
      const children = v.content === undefined ? [] : v.content;
      if (!Array.isArray(children))
        throw new Error("Ungültiger Kommentarinhalt.");
      result.content = children.map((child) => node(child, depth + 1));
      if (type === "doc" && depth === 0) {
        const metadata = docAttrs(attrs);
        if (metadata) result.attrs = metadata;
      }
      if (type === "orderedList")
        result.attrs = {
          start: z
            .number()
            .int()
            .min(1)
            .max(1000000)
            .parse(attrs?.start ?? 1),
        };
      const allowed =
        type === "paragraph"
          ? inline
          : type === "codeBlock"
            ? new Set(["text"])
            : ["bulletList", "orderedList"].includes(type)
              ? new Set(["listItem"])
              : blocks;
      if (
        result.content.some((c) => !allowed.has(c.type)) ||
        (type !== "paragraph" &&
          type !== "codeBlock" &&
          !result.content.length) ||
        (type === "listItem" && result.content[0]?.type !== "paragraph")
      )
        throw new Error("Ungültige Kommentarverschachtelung.");
    }
    const formats = v.marks;
    const length = Array.isArray(formats) || z.util.isObject(formats) ? formats.length : commentString.parse(formats)?.length;
    if (length) {
      if (!inline.has(type) || !Array.isArray(formats) || formats.length > 6)
        throw new Error("Ungültige Formatierung.");
      result.marks = formats
        .map((m): CommentMark => {
          if (!z.util.isObject(m)) throw new Error("Unbekannte Formatierung.");
          const mark = marks.safeParse(m.type).data;
          if (!mark) throw new Error("Unbekannte Formatierung.");
          if (mark === "link") {
            const href = z.util.isObject(m.attrs) ? m.attrs.href : undefined;
            if (!safeCommentLink(href))
              throw new Error(
                "Bitte einen gültigen HTTP-, HTTPS- oder E-Mail-Link verwenden.",
              );
            return { type: "link", attrs: { href } };
          }
          return { type: mark };
        })
        .sort((a, b) => a.type.localeCompare(b.type));
      if (new Set(result.marks.map((m) => m.type)).size !== result.marks.length)
        throw new Error("Doppelte Formatierung.");
    }
    return result;
  }
  const result = node(input, 0);
  if (result.type !== "doc" || commentText(result).length > MAX_COMMENT_TEXT)
    throw new Error("Kommentare dürfen maximal 5.000 Zeichen enthalten.");
  return result;
}
export function commentText(node: CommentNode): string {
  if (node.type === "text") return node.text || "";
  if (node.type === "mention") return "@" + node.attrs?.label;
  if (node.type === "pageMention") return "@" + (node.attrs?.label || "…");
  if (node.type === "hardBreak") return "\n";
  return (node.content || [])
    .map(commentText)
    .join(["paragraph", "codeBlock"].includes(node.type) ? "" : "\n");
}
export const richCommentSchema = z.unknown().transform((value, ctx) => {
  try {
    return normalizeCommentContent(value);
  } catch (error) {
    ctx.addIssue({ code: "custom", message: error instanceof Error ? error.message : String(error) });
    return z.NEVER;
  }
});
export function plainCommentContent(body: string): CommentNode {
  return {
    type: "doc",
    content: body.split("\n").map((text) => ({
      type: "paragraph",
      content: text ? [{ type: "text", text }] : [],
    })),
  };
}
// The pages and records a comment names (#450), as "<page>" or "<page>:<record>".
export function commentPageMentions(content: CommentNode | null | undefined): string[] {
  const keys = new Set<string>();
  function visit(n: CommentNode) {
    if (n.type === "pageMention" && n.attrs?.pageId) keys.add(n.attrs.rowId ? `${n.attrs.pageId}:${n.attrs.rowId}` : n.attrs.pageId);
    n.content?.forEach(visit);
  }
  if (content) visit(content);
  return [...keys];
}
// Every node, rebuilt by `map` (children first); used to resolve page
// mentions for a reader and to turn them into text for an import.
export async function mapCommentNodes(
  content: CommentNode,
  map: (node: CommentNode) => CommentNode | Promise<CommentNode>,
): Promise<CommentNode> {
  const next = content.content
    ? { ...content, content: await mapAsync(content.content, async (c) => await mapCommentNodes(c, map)) }
    : content;
  return await map(next);
}
export function commentMentions(content: CommentNode | null): string[] {
  const ids = new Set<string>();
  function visit(n: CommentNode) {
    if (n.type === "mention" && n.attrs?.userId) ids.add(n.attrs.userId);
    n.content?.forEach(visit);
  }
  if (content) visit(content);
  return [...ids];
}
export async function mapCommentMentions(
  content: CommentNode,
  map: (
    id: string | null,
    label: string,
  ) => { userId: string | null; label: string } | Promise<{ userId: string | null; label: string }>,
): Promise<CommentNode> {
  return {
    ...content,
    ...(content.type === "mention" &&
        {
          attrs: await map(content.attrs?.userId || null, content.attrs?.label || ""),
        }),
    ...(!!content.content &&
        { content: await mapAsync(content.content, async (c) => await mapCommentMentions(c, map)) }),
  };
}
export async function commentContentIdentity(
  content: CommentNode | null,
): Promise<string | null> {
  return content
    ? JSON.stringify(
        await mapCommentMentions(content, (userId, label) => ({
          userId,
          label: userId ? "" : label,
        })),
      )
    : null;
}
