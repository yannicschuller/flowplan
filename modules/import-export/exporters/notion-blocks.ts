import { parsedJson, type JsonValue } from "@/modules/shared/json-value";
import { z } from "zod";
// Flowplan documents as Notion blocks, for the export to Notion
// (modules/import-export/exporters/notion-export.ts). The input is the
// editor's ProseMirror JSON (htmlJson of modules/document-model/document-server.ts),
// the output the block objects Notion's API takes (POST /pages children,
// PATCH /blocks/{id}/children) – the reverse of renderBlocks in
// modules/import-export/importers/notion-api.ts, so a page that goes to
// Notion comes back through the Notion import.
//
// Pure: files and links to other pages go through the context, which the
// export fills with what it already created in Notion. Children stay nested
// here; the export appends them level by level (Notion takes at most two
// levels and 100 blocks per request).
//
// What Notion has no block for becomes the closest one (columns and tabs one
// after the other, embeds a link to the page) or is left out, and goes into
// the report through `note`.

export type PmNode = {
  type: string;
  attrs?: Record<string, JsonValue | undefined>;
  content?: PmNode[];
  text?: string;
  marks?: { type: string; attrs?: Record<string, JsonValue | undefined> }[];
};

const attributes = z.record(z.string(), parsedJson.optional());
export const documentForNotion: z.ZodType<PmNode> = z.lazy(() => z.object({
  type: z.string(),
  attrs: attributes.optional(),
  content: z.array(documentForNotion).optional(),
  text: z.string().optional(),
  marks: z.array(z.object({ type: z.string(), attrs: attributes.optional() })).optional(),
}));

export type RichText = {
  type: "text" | "equation" | "mention";
  text?: { content: string; link?: { url: string } | null };
  equation?: { expression: string };
  mention?: { type: "page"; page: { id: string } };
  annotations?: Partial<Record<"bold" | "italic" | "strikethrough" | "underline" | "code", boolean>> & { color?: string };
};

export type NotionBlock = { object?: "block"; type: string; [key: string]: JsonValue | undefined };

export type NotionFile = { type: "file_upload"; file_upload: { id: string } } | { type: "external"; external: { url: string } };

export type BlockContext = {
  // A file of the page (/api/files/<id>) or a web address as Notion takes it;
  // null when it cannot go along (too large, failed upload).
  file: (src: string) => NotionFile | null;
  // The Notion page of a Flowplan page or record that the export created.
  page: (flowplanId: string) => string | null;
  note: (kind: NotionExportNote, detail: string) => void;
};

export type NotionExportNote = "block" | "file" | "link" | "property" | "value" | "other";

// Limits of Notion's API (developers.notion.com/reference/request-limits).
export const MAX_TEXT = 2000;
export const MAX_RICH_TEXT_ITEMS = 100;
export const MAX_CHILDREN = 100;

// Notion's colour names and Flowplan's palettes (modules/document-model/callout-types.ts
// CALLOUT_COLORS for text, modules/document-model/text-marks.ts highlightColors for
// highlights, in the same order).
const NOTION_COLORS = ["gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"] as const;
type NotionColor = (typeof NOTION_COLORS)[number];
const TEXT_HEX = {
  "#8b8a92": "gray",
  "#b5703c": "brown",
  "#ec6c0e": "orange",
  "#d9a400": "yellow",
  "#2f9e44": "green",
  "#1c7ed6": "blue",
  "#8f4ad9": "purple",
  "#d6336c": "pink",
  "#e03131": "red",
} satisfies Record<string, NotionColor>;
const HIGHLIGHT_HEX = {
  "#e2e1dd": "gray",
  "#efd9c7": "brown",
  "#ffd8a8": "orange",
  "#ffec99": "yellow",
  "#c3eecb": "green",
  "#c5e0fa": "blue",
  "#e3d3fa": "purple",
  "#fcc9dc": "pink",
  "#ffcaca": "red",
} satisfies Record<string, NotionColor>;
const hexColor = (palette: Record<string, NotionColor>, hex: string) => (Object.hasOwn(palette, hex) ? palette[hex] : undefined);
const isNotionColor = (value: JsonValue | undefined): value is NotionColor => typeof value === "string" && NOTION_COLORS.some((entry) => entry === value);
// A colour as Flowplan stores it (a name or a hex value) as Notion's name.
export function notionColor(value: JsonValue | undefined, background = false): string | undefined {
  const text = z.string().min(1).safeParse(value);
  if (!text.success) return undefined;
  const key = text.data.trim().toLowerCase();
  const name = isNotionColor(key) ? key : key === "teal" ? "green" : hexColor(background ? HIGHLIGHT_HEX : TEXT_HEX, key) || hexColor(background ? TEXT_HEX : HIGHLIGHT_HEX, key);
  return name ? (background ? `${name}_background` : name) : undefined;
}

// Callout kinds (GitHub's alerts) as the emoji Notion shows.
const CALLOUT_EMOJI = { note: "ℹ️", tip: "💡", important: "❗", warning: "⚠️", caution: "🛑" };
const isCalloutKind = (kind: string): kind is keyof typeof CALLOUT_EMOJI => Object.hasOwn(CALLOUT_EMOJI, kind);
const EMOJI = /\p{Extended_Pictographic}/u;

// The languages Notion's code block accepts; others are "plain text".
const CODE_LANGUAGES = new Set(
  "abap,abc,agda,arduino,ascii art,assembly,bash,basic,bnf,c,c#,c++,clojure,coffeescript,coq,css,dart,dhall,diff,docker,ebnf,elixir,elm,erlang,f#,flow,fortran,gherkin,glsl,go,graphql,groovy,haskell,hcl,html,idris,java,javascript,json,julia,kotlin,latex,less,lisp,livescript,llvm ir,lua,makefile,markdown,markup,matlab,mathematica,mermaid,nix,notion formula,objective-c,ocaml,pascal,perl,php,plain text,powershell,prolog,protobuf,purescript,python,r,racket,reason,ruby,rust,sass,scala,scheme,scss,shell,smalltalk,solidity,sql,swift,toml,typescript,vb.net,verilog,vhdl,visual basic,webassembly,xml,yaml,java/c/c++/c#".split(","),
);
const LANGUAGE_ALIASES = {
  js: "javascript",
  jsx: "javascript",
  ts: "typescript",
  tsx: "typescript",
  sh: "shell",
  zsh: "shell",
  py: "python",
  rb: "ruby",
  yml: "yaml",
  md: "markdown",
  cs: "c#",
  csharp: "c#",
  cpp: "c++",
  fsharp: "f#",
  dockerfile: "docker",
  text: "plain text",
  plaintext: "plain text",
  txt: "plain text",
  tex: "latex",
  objc: "objective-c",
  proto: "protobuf",
  wasm: "webassembly",
  vb: "visual basic",
};
const isLanguageAlias = (key: string): key is keyof typeof LANGUAGE_ALIASES => Object.hasOwn(LANGUAGE_ALIASES, key);
export function notionLanguage(value: JsonValue | undefined) {
  const key = (z.string().safeParse(value).data ?? "").trim().toLowerCase();
  const name = isLanguageAlias(key) ? LANGUAGE_ALIASES[key] : key;
  return CODE_LANGUAGES.has(name) ? name : "plain text";
}

const FILE_PATH = /^\/api\/files\/([0-9a-f-]{36})/i;
const WEB = /^https?:\/\//i;
// A page link in the editor (/p/<id>, /page/<id>, /<workspace>/<id> …): its id.
const PAGE_ID = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:[?#].*)?$/i;
export const flowplanPageId = (href: string) => (FILE_PATH.test(href) ? null : PAGE_ID.exec(href)?.[1]?.toLowerCase() || null);

// Text longer than Notion takes in one rich-text item is cut in pieces.
function pieces(text: string) {
  const out: string[] = [];
  for (let i = 0; i < text.length; i += MAX_TEXT) out.push(text.slice(i, i + MAX_TEXT));
  return out.length ? out : [""];
}

function linkOf(href: string, ctx: BlockContext): { url: string } | { page: string } | null {
  if (WEB.test(href) || /^mailto:/i.test(href)) return { url: href };
  const id = flowplanPageId(href);
  if (id) {
    const page = ctx.page(id);
    if (page) return { page };
    ctx.note("link", href.slice(0, 200));
  }
  return null;
}

// Inline content (text with marks, hard breaks, inline formulas, page
// links, mentions) as Notion's rich text.
export function richText(nodes: PmNode[] | undefined, ctx: BlockContext): RichText[] {
  const out: RichText[] = [];
  const push = (content: string, annotations: RichText["annotations"], link: { url: string } | null) => {
    for (const piece of pieces(content)) {
      if (!piece) continue;
      const item: RichText = { type: "text", text: { content: piece, link } };
      if (annotations && Object.keys(annotations).length) item.annotations = annotations;
      out.push(item);
    }
  };
  for (const node of nodes || []) {
    switch (node.type) {
      case "text": {
        const annotations: NonNullable<RichText["annotations"]> = {};
        let link: { url: string } | null = null;
        let page: string | null = null;
        for (const mark of node.marks || []) {
          if (mark.type === "bold") annotations.bold = true;
          else if (mark.type === "italic") annotations.italic = true;
          else if (mark.type === "strike") annotations.strikethrough = true;
          else if (mark.type === "underline") annotations.underline = true;
          else if (mark.type === "code") annotations.code = true;
          else if (mark.type === "textColor") annotations.color = notionColor(mark.attrs?.color) || annotations.color;
          else if (mark.type === "highlight") annotations.color = notionColor(mark.attrs?.color, true) || "yellow_background";
          else if (mark.type === "link") {
            const href = z.string().safeParse(mark.attrs?.href);
            const target = href.success ? linkOf(href.data, ctx) : null;
            if (target && "url" in target) link = target;
            else if (target) page = target.page;
          }
        }
        // A link to another page keeps its text and points at the Notion page.
        push(node.text || "", annotations, page ? { url: notionPageUrl(page) } : link);
        break;
      }
      case "hardBreak":
        push("\n", undefined, null);
        break;
      case "mathInline":
        out.push({ type: "equation", equation: { expression: String(node.attrs?.expression || "") } });
        break;
      case "pageLink": {
        const href = String(node.attrs?.href || "");
        const target = linkOf(href, ctx);
        const title = String(node.attrs?.title || href);
        if (target && "page" in target) out.push({ type: "mention", mention: { type: "page", page: { id: target.page } } });
        else push(title, undefined, target);
        break;
      }
      case "mention":
        push(`@${String(node.attrs?.label || "")}`, undefined, null);
        break;
      case "statusBadge":
        push(String(node.attrs?.text || ""), { code: true }, null);
        break;
      case "footnote":
        push(` (${String(node.attrs?.note || "")})`, { italic: true }, null);
        break;
      case "citation":
        push(String(node.attrs?.key ? `[@${String(node.attrs.key)}]` : ""), undefined, null);
        break;
      default:
        // Inline nodes of their own (cloze and the like) keep their text.
        if (node.content) out.push(...richText(node.content, ctx));
    }
  }
  // Neighbours with the same marks merge; Notion takes at most 100 items.
  const merged = mergeRuns(out);
  if (merged.length > MAX_RICH_TEXT_ITEMS) {
    const rest = merged.slice(MAX_RICH_TEXT_ITEMS - 1).map(plainOf).join("");
    return [...merged.slice(0, MAX_RICH_TEXT_ITEMS - 1), { type: "text", text: { content: rest.slice(0, MAX_TEXT), link: null } }];
  }
  return merged;
}
export const notionPageUrl = (id: string) => `https://www.notion.so/${id.replaceAll("-", "")}`;
const plainOf = (item: RichText) => item.text?.content ?? item.equation?.expression ?? "";

function mergeRuns(items: RichText[]) {
  const out: RichText[] = [];
  for (const item of items) {
    const last = out[out.length - 1];
    if (
      last &&
      last.type === "text" &&
      item.type === "text" &&
      JSON.stringify(last.annotations || {}) === JSON.stringify(item.annotations || {}) &&
      JSON.stringify(last.text?.link || null) === JSON.stringify(item.text?.link || null) &&
      (last.text!.content.length + item.text!.content.length) <= MAX_TEXT
    ) {
      out[out.length - 1] = { ...last, text: { ...last.text!, content: last.text!.content + item.text!.content } };
    } else out.push(item);
  }
  return out;
}

const block = (type: string, data: Record<string, JsonValue | undefined>, children?: NotionBlock[]) =>
  ({
    object: "block",
    type,
    [type]: children?.length ? { ...data, children } : data,
  }) satisfies NotionBlock;
const plainText = (node: PmNode): string => (node.text ?? "") + (node.content || []).map(plainText).join("");
const colorOf = (node: PmNode) => notionColor(node.attrs?.blockColor) || "default";

// The first paragraph of a list item, quote or callout is its text, the rest
// its children – as Notion has it.
function textAndChildren(node: PmNode, ctx: BlockContext) {
  const [first, ...rest] = node.content || [];
  if (first && (first.type === "paragraph" || first.type === "heading")) return { text: richText(first.content, ctx), children: blocks(rest, ctx) };
  const text: RichText[] = [];
  return { text, children: blocks(node.content, ctx) };
}

function fileBlock(src: string, caption: string, kind: "image" | "video" | "audio" | "pdf" | "file", ctx: BlockContext): NotionBlock | null {
  const file = ctx.file(src);
  if (!file) {
    ctx.note("file", src.slice(0, 200));
    return null;
  }
  return block(kind, caption ? { ...file, caption: [{ type: "text", text: { content: caption.slice(0, MAX_TEXT) } }] } : file);
}
const mediaKind = (kind: JsonValue | undefined, src: string): "image" | "video" | "audio" | "pdf" | "file" => {
  if (kind === "video" || kind === "audio" || kind === "image") return kind;
  return /\.pdf(?:$|[?#])/i.test(src) || kind === "pdf" ? "pdf" : "file";
};

function tableBlock(node: PmNode, ctx: BlockContext): NotionBlock | null {
  const rows = (node.content || []).filter((r) => r.type === "tableRow");
  if (!rows.length) return null;
  const width = Math.max(1, ...rows.map((r) => (r.content || []).reduce((n, c) => n + Math.max(1, Number(c.attrs?.colspan) || 1), 0)));
  const cellText = (cell: PmNode) => {
    const parts = (cell.content || []).map((p) => richText(p.content, ctx));
    return parts.flatMap((part, i) => (i ? [{ type: "text" as const, text: { content: "\n", link: null } }, ...part] : part));
  };
  const tableRows = rows.map((row) => {
    const cells: RichText[][] = [];
    for (const cell of row.content || []) {
      cells.push(cellText(cell));
      // Merged cells take the room of the cells they span.
      for (let i = 1; i < (Number(cell.attrs?.colspan) || 1); i++) cells.push([]);
    }
    while (cells.length < width) cells.push([]);
    return block("table_row", { cells: cells.slice(0, width) });
  });
  const header = (rows[0].content || []).length > 0 && (rows[0].content || []).every((c) => c.type === "tableHeader");
  const rowHeader = rows.length > 1 && rows.slice(1).every((r) => r.content?.[0]?.type === "tableHeader");
  if (rows.some((r) => (r.content || []).some((c) => Number(c.attrs?.rowspan) > 1))) ctx.note("block", "table: merged rows");
  return block("table", { table_width: width, has_column_header: header, has_row_header: rowHeader }, tableRows);
}

// One node of the document (a block) as Notion blocks – mostly one, none
// for what Notion cannot show, several where Flowplan nests (columns, tabs).
function nodeBlocks(node: PmNode, ctx: BlockContext): NotionBlock[] {
  const attrs = node.attrs || {};
  switch (node.type) {
    case "paragraph":
      return [block("paragraph", { rich_text: richText(node.content, ctx), color: colorOf(node) })];
    case "heading": {
      const level = Math.min(3, Math.max(1, Number(attrs.level) || 1));
      return [block(`heading_${level}`, { rich_text: richText(node.content, ctx), color: colorOf(node) })];
    }
    case "bulletList":
    case "orderedList":
      return (node.content || []).map((item) => {
        const { text, children } = textAndChildren(item, ctx);
        return block(node.type === "bulletList" ? "bulleted_list_item" : "numbered_list_item", { rich_text: text, color: colorOf(item) }, children);
      });
    case "taskList":
      return (node.content || []).map((item) => {
        const { text, children } = textAndChildren(item, ctx);
        return block("to_do", { rich_text: text, checked: !!item.attrs?.checked, color: colorOf(item) }, children);
      });
    case "blockquote": {
      const { text, children } = textAndChildren(node, ctx);
      return [block("quote", { rich_text: text, color: colorOf(node) }, children)];
    }
    case "callout": {
      const { text, children } = textAndChildren(node, ctx);
      const kind = String(attrs.type || "note");
      const emoji = z.string().regex(EMOJI).safeParse(attrs.icon);
      const icon = emoji.success ? emoji.data : isCalloutKind(kind) ? CALLOUT_EMOJI[kind] : CALLOUT_EMOJI.note;
      const color = notionColor(attrs.color, true) || "gray_background";
      return [block("callout", { rich_text: text, icon: { type: "emoji", emoji: icon }, color }, children)];
    }
    case "toggle": {
      const title = [{ type: "text" as const, text: { content: String(attrs.title || "").slice(0, MAX_TEXT), link: null } }];
      const children = blocks(node.content, ctx);
      const level = Number(attrs.heading);
      if (level >= 1 && level <= 3) return [block(`heading_${level}`, { rich_text: title, is_toggleable: true, color: colorOf(node) }, children)];
      return [block("toggle", { rich_text: title, color: colorOf(node) }, children)];
    }
    case "codeBlock":
    case "mermaidBlock": {
      const code = node.type === "mermaidBlock" ? String(attrs.source || "") : plainText(node);
      const caption = z.string().safeParse(attrs.caption).data ?? "";
      const data = {
        rich_text: pieces(code).map((content) => ({ type: "text", text: { content } })),
        language: node.type === "mermaidBlock" ? "mermaid" : notionLanguage(attrs.language),
      };
      return [block("code", caption ? { ...data, caption: [{ type: "text", text: { content: caption.slice(0, MAX_TEXT) } }] } : data)];
    }
    case "mathBlock":
      return [block("equation", { expression: String(attrs.expression || "").slice(0, 1000) })];
    case "horizontalRule":
      return [block("divider", {})];
    case "table": {
      const table = tableBlock(node, ctx);
      return table ? [table] : [];
    }
    case "image": {
      const one = fileBlock(String(attrs.src || ""), z.string().safeParse(attrs.caption).data ?? String(attrs.title || ""), "image", ctx);
      return one ? [one] : [];
    }
    case "media": {
      const src = String(attrs.src || "");
      const one = fileBlock(src, String(attrs.title || ""), mediaKind(attrs.kind, src), ctx);
      return one ? [one] : [];
    }
    case "linkCard":
      return WEB.test(String(attrs.url || "")) ? [block("bookmark", { url: String(attrs.url) })] : [];
    case "tocBlock":
      return [block("table_of_contents", {})];
    case "columns":
    case "column":
    case "doc":
      // Columns one below the other.
      if (node.type === "columns") ctx.note("block", "columns");
      return blocks(node.content, ctx);
    case "tabs":
      ctx.note("block", "tabs");
      return blocks(node.content, ctx);
    case "tab":
      return [block("heading_3", { rich_text: [{ type: "text", text: { content: String(attrs.title || "").slice(0, MAX_TEXT) } }] }), ...blocks(node.content, ctx)];
    case "pageEmbed":
    case "syncedBlock":
    case "linkedDatabase":
    case "whiteboardEmbed": {
      const source = String(attrs.pageId || attrs.source || "");
      const id = flowplanPageId(source) || (/^[0-9a-f-]{36}$/i.test(source) ? source.toLowerCase() : null);
      const target = id ? ctx.page(id) : null;
      ctx.note("block", node.type);
      return target ? [block("link_to_page", { type: "page_id", page_id: target })] : [];
    }
    case "subPages":
    case "recentPages":
    case "pageBreak":
      // Notion lists sub-pages on its own; the rest has no counterpart.
      return [];
    default: {
      // Diagrams, plugins, meetings and the like: their text, if any.
      ctx.note("block", node.type);
      const text = plainText(node).trim();
      return text ? [block("paragraph", { rich_text: pieces(text).map((content) => ({ type: "text", text: { content } })) })] : [];
    }
  }
}

export function blocks(nodes: PmNode[] | undefined, ctx: BlockContext): NotionBlock[] {
  return (nodes || []).flatMap((node) => nodeBlocks(node, ctx));
}

// A document (ProseMirror JSON) as Notion blocks.
export function documentBlocks(doc: PmNode, ctx: BlockContext): NotionBlock[] {
  return blocks(doc.content, ctx);
}

// The file sources a document uses (to upload them before converting).
export function documentFiles(doc: PmNode): string[] {
  const found = new Set<string>();
  const walk = (node: PmNode) => {
    const src = z.string().safeParse(node.attrs?.src);
    if ((node.type === "image" || node.type === "media") && src.success) found.add(src.data);
    node.content?.forEach(walk);
  };
  walk(doc);
  return [...found];
}

// A block without its children, and the children: the export sends the
// first and appends the second to the block Notion created. Tables keep
// their rows (Notion wants them with the table).
const nestedBlock = z.object({ type: z.string(), object: z.literal("block").optional() }).catchall(parsedJson.optional());
const blockBody = z.object({ children: z.array(nestedBlock).optional() }).catchall(parsedJson.optional());
export function splitChildren(one: NotionBlock) {
  const data = blockBody.safeParse(one[one.type]).data;
  if (!data) return { block: one, children: [] };
  if (one.type === "table") {
    const rows = data.children || [];
    if (rows.length <= MAX_CHILDREN) return { block: one, children: [] };
    return { block: { ...one, table: { ...data, children: rows.slice(0, MAX_CHILDREN) } }, children: rows.slice(MAX_CHILDREN) };
  }
  if (!data.children?.length) return { block: one, children: [] };
  const { children, ...rest } = data;
  return { block: { ...one, [one.type]: rest }, children };
}
