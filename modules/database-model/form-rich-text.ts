// Formatted answers with pictures for long text questions of a form
// (#1269): the answer is a small block dialect on top of the inline
// Markdown of text properties (modules/shared/inline-markdown.ts) – paragraphs
// (separated by a blank line, "\n" inside is a line break), bullet lists
// ("- " or "* "), numbered lists ("1. "), and pictures on a line of their
// own: "![name](ref)". Inline: bold, italic, strike, code and links
// (http, https, mailto). A paragraph line that would read as one of those
// starts with a backslash ("\- not a list"). A list item continues on lines
// indented by two spaces (its line breaks).
//
// A picture's ref is `local:<id>` in the browser (the file is still there,
// modules/forms/ui/form-rich-images.ts), `upload:<n>` in the request (the n-th
// picture sent with the question) and `/api/files/<id>` once stored (or
// when a member's in-app form uploaded it right away).
//
// The browser's text is never trusted: the server reads it into blocks and
// writes it again (cleanRichAnswer) with only the allowed marks, safe links
// and pictures its resolver accepts; the record's document is HTML written
// from those blocks with everything escaped (richAnswerHtml) and then
// cleaned like every document (modules/document-model/document-server.ts cleanHtml).
import { inlineToHtml, normalizeInline, serializeInline, toPlain, escapeInline } from "@/modules/shared/inline-markdown";
import type { Field, Row } from "@/modules/shared/types";
import { isCellText } from "@/modules/database-model/empty-value";

// An answer as the form sent or stored it (text, or any other cell value).
type Answer = Row["cells"][string];

export type RichTarget = "document" | "property";
export const RICH_TARGETS: RichTarget[] = ["document", "property"];
// Pictures per question; they share the answer's 25 MB and the 10 MB per
// file with the form's file questions (modules/database-model/form-settings.ts).
export const FORM_IMAGES_PER_QUESTION = 10;
// Only pictures every browser shows; no SVG (scripts).
export const FORM_IMAGE_MIMES = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;
export const isFormImageMime = (mime: string) => FORM_IMAGE_MIMES.some((allowed) => allowed === mime);

export type RichBlock =
  | { kind: "p"; text: string }
  | { kind: "ul" | "ol"; items: string[] }
  | { kind: "img"; ref: string; alt: string };

const BULLET = /^[-*] (.*)$/;
const NUMBER = /^\d{1,9}\. (.*)$/;
const IMAGE = /^!\[([^\]\n]*)\]\(([^()\s]+)\)\s*$/;
// A paragraph line that could start like a block marker (after any
// backslashes of its own) carries one more backslash, which reading drops.
const GUARD = /^\\*(?:[-*] |\d{1,9}\. |!\[)/;
const GUARDED = /^\\+(?:[-*] |\d{1,9}\. |!\[)/;

// Whether a long text question takes formatting and pictures, and where
// the answer goes. Only "long" text questions of ordinary forms (surveys
// keep their plain long text, modules/database-model/survey.ts).
export function richTarget(
  field: Pick<Field, "id" | "type">,
  config: { questionStyles?: Record<string, string>; richText?: Record<string, RichTarget>; survey?: { enabled?: boolean } },
): RichTarget | undefined {
  if (field.type !== "text" || config.questionStyles?.[field.id] !== "long" || config.survey?.enabled) return undefined;
  const target = config.richText?.[field.id];
  return target && RICH_TARGETS.includes(target) ? target : undefined;
}

// The answer as blocks; anything unknown is a paragraph.
export function parseRichAnswer(source: Answer): RichBlock[] {
  if (!isCellText(source) || !source) return [];
  const blocks: RichBlock[] = [];
  let paragraph: string[] = [];
  let list: Extract<RichBlock, { kind: "ul" | "ol" }> | null = null;
  const endParagraph = () => {
    if (paragraph.length) blocks.push({ kind: "p", text: paragraph.join("\n") });
    paragraph = [];
  };
  // The open list goes into the blocks; the caller sets it to what this returns.
  const endList = (open: typeof list) => {
    if (open) blocks.push(open);
    return null;
  };
  for (const line of source.replace(/\r\n?/g, "\n").split("\n")) {
    if (!line.trim()) {
      endParagraph();
      list = endList(list);
      continue;
    }
    const image = IMAGE.exec(line);
    if (image) {
      endParagraph();
      list = endList(list);
      blocks.push({ kind: "img", alt: image[1], ref: image[2] });
      continue;
    }
    const bullet = BULLET.exec(line),
      number = bullet ? null : NUMBER.exec(line);
    if (bullet || number) {
      endParagraph();
      const kind = bullet ? "ul" : "ol";
      if (list && list.kind !== kind) list = endList(list);
      if (!list) list = { kind, items: [] };
      list.items.push((bullet || number)![1]);
      continue;
    }
    // Two spaces continue the last item (a line break inside it).
    if (list && line.startsWith("  ")) {
      list.items[list.items.length - 1] += `\n${line.slice(2)}`;
      continue;
    }
    list = endList(list);
    paragraph.push(GUARDED.test(line) ? line.slice(1) : line);
  }
  endParagraph();
  endList(list);
  return blocks;
}

const cleanAlt = (alt: string) => alt.replace(/[[\]()\\\n\r]/g, "").trim().slice(0, 200);
// Inline Markdown of a paragraph or item, safe and normalised; a line that
// would start a block gets its backslash.
const cleanInline = (text: string) => normalizeInline(text);
const guardLines = (text: string) =>
  text
    .split("\n")
    .map((line) => (GUARD.test(line) ? `\\${line}` : line))
    .join("\n");

// Blocks → the dialect (what the editor writes and the server stores).
export function serializeRichAnswer(blocks: RichBlock[]): string {
  const out: string[] = [];
  for (const block of blocks) {
    if (block.kind === "p") {
      // An empty line would end the block: it closes up.
      const text = block.text.replace(/\n{2,}/g, "\n").replace(/^\n+|\n+$/g, "");
      if (text.trim()) out.push(guardLines(text));
    } else if (block.kind === "img") out.push(`![${cleanAlt(block.alt)}](${block.ref})`);
    else {
      const items = block.items.map((item) => item.replace(/\n{2,}/g, "\n").replace(/^\n+|\n+$/g, "")).filter((item) => item.trim());
      if (!items.length) continue;
      out.push(items.map((item, i) => `${block.kind === "ul" ? "-" : `${i + 1}.`} ${item.split("\n").join("\n  ")}`).join("\n"));
    }
  }
  return out.join("\n\n");
}

// The answer cleaned: only the allowed marks and safe links, pictures
// only with a ref `resolve` accepts (its result is the stored ref), at
// most FORM_IMAGES_PER_QUESTION of them; empty blocks go.
export function cleanRichAnswer(source: Answer, resolve: (ref: string) => string | null): string {
  let images = 0;
  const blocks: RichBlock[] = [];
  for (const block of parseRichAnswer(source)) {
    if (block.kind === "img") {
      const ref = images < FORM_IMAGES_PER_QUESTION ? resolve(block.ref) : null;
      if (ref) {
        images++;
        blocks.push({ ...block, ref });
      }
    } else if (block.kind === "p") blocks.push({ kind: "p", text: cleanInline(block.text) });
    else blocks.push({ kind: block.kind, items: block.items.map(cleanInline) });
  }
  return serializeRichAnswer(blocks);
}

// The refs of the pictures, in order.
export const richAnswerImages = (source: Answer) =>
  parseRichAnswer(source).flatMap((b) => (b.kind === "img" ? [b.ref] : []));

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const inlineHtml = (text: string) => inlineToHtml(text);

// The answer as the HTML of a record's document: paragraphs, lists and
// picture blocks (only refs that `src` accepts). Every text is escaped by
// inlineToHtml; the caller still runs cleanHtml over the result.
export function richAnswerHtml(source: Answer, src: (ref: string) => string | null = (ref) => ref): string {
  return parseRichAnswer(source)
    .map((block) => {
      if (block.kind === "p") return `<p>${inlineHtml(block.text)}</p>`;
      if (block.kind === "img") {
        const url = src(block.ref);
        return url ? `<img src="${escapeHtml(url)}" alt="${escapeHtml(cleanAlt(block.alt))}">` : "";
      }
      return `<${block.kind}>${block.items.map((item) => `<li><p>${inlineHtml(item)}</p></li>`).join("")}</${block.kind}>`;
    })
    .join("");
}

// The answer for a text property, which holds inline Markdown only: the
// formatting stays, list items become lines ("• ", "1. "), paragraphs are
// separated by an empty line, and a picture becomes a link to its file
// (`link` gives the address; without one it is left out).
export function richAnswerInline(source: Answer, link: (ref: string) => string | null = () => null): string {
  const parts: string[] = [];
  for (const block of parseRichAnswer(source)) {
    if (block.kind === "p") parts.push(block.text);
    else if (block.kind === "img") {
      const href = link(block.ref);
      if (href) parts.push(`[${escapeInline(cleanAlt(block.alt) || "Bild")}](${href})`);
    } else parts.push(block.items.map((item, i) => `${escapeInline(block.kind === "ul" ? "• " : `${i + 1}. `)}${item}`).join("\n"));
  }
  return normalizeInline(parts.join("\n\n"));
}

// The answer as plain text (confirmation e-mails, the thank-you page's
// placeholders, a title property): no marks, no pictures.
export const richAnswerPlain = (source: Answer) => toPlain(richAnswerInline(source)).trim();

// Answers as people read them back (thank-you placeholders, e-mails):
// formatted answers as plain text, everything else as given.
export function plainRichAnswers(
  fields: Pick<Field, "id" | "type">[],
  config: Parameters<typeof richTarget>[1],
  values: Row["cells"],
): Row["cells"] {
  const rich = new Set(fields.filter((f) => richTarget(f, config)).map((f) => f.id));
  return Object.fromEntries(Object.entries(values).map(([key, value]) => [key, rich.has(key) ? richAnswerPlain(value) : value]));
}

// Whether the answer says anything (a lone picture counts).
export const richAnswerEmpty = (source: Answer) => !parseRichAnswer(source).some((b) => b.kind === "img" || (b.kind === "p" ? toPlain(b.text).trim() : b.items.some((i) => toPlain(i).trim())));

// Plain text typed before the editor loaded (or without it): each line a
// line of text, nothing read as formatting.
export function plainToRichAnswer(text: string): string {
  return serializeRichAnswer(
    text
      .replace(/\r\n?/g, "\n")
      .split(/\n{2,}/)
      .map((p) => ({ kind: "p" as const, text: serializeInline([{ text: p }]) })),
  );
}

// A stored file's address, as files and pictures of forms use it.
export const FILE_REF = /^\/api\/files\/([0-9a-f-]{36})$/i;
